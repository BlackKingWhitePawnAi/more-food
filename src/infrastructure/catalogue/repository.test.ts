import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CatalogueRepository, MoreFoodDatabase } from './repository'
import type { Photo, ProductDraft } from '../../domain/catalogue/types'

let db: MoreFoodDatabase
let repo: CatalogueRepository
const now = '2026-12-27T00:00:00.000Z'
const ingredientDraft = {id:'i',name:'Ингредиент',aliases:[],baseUnit:'g' as const,source:'manual' as const}
const photo = (id: string, byte: number): Photo => ({
  id, blob: new Blob([Uint8Array.of(byte)], { type: 'image/png' }), mimeType: 'image/png', source: 'manual',
})
const draft: ProductDraft = {id:'p',ingredientId:'i',name:'Тестовая упаковка',purchaseMode:'packaged',packageQty:500000,packageUnit:'g',source:'manual'}

beforeEach(() => {
  db = new MoreFoodDatabase('test-catalogue-' + crypto.randomUUID())
  repo = new CatalogueRepository(db,()=>now)
})
afterEach(async () => { await db.delete() })

describe('catalogue IndexedDB', () => {
  it('seeds once; survives reload; never overwrites edits or restores deleted rows', async () => {
    await repo.initialize()
    const original = await repo.ingredients()
    expect(original.length).toBeGreaterThan(50)
    await repo.saveIngredient({...original[0]!,name:'Своё название'})
    await repo.deleteIngredient(original[1]!.id)
    const name = db.name
    db.close()
    db = new MoreFoodDatabase(name)
    repo = new CatalogueRepository(db,()=>now)
    await repo.initialize()
    expect((await repo.ingredients()).length).toBe(original.length-1)
    expect((await db.ingredients.get(original[0]!.id))?.name).toBe('Своё название')
    expect(await db.ingredients.get(original[1]!.id)).toBeUndefined()
  })
  it('creates, edits, persists and deletes records and maintains preferred product', async () => {
    await repo.saveIngredient(ingredientDraft)
    const p = await repo.saveProduct({...draft,gtin:'4006381333931'})
    expect(p.updatedAt).toBe(now)
    expect(await repo.findByBarcode('04006381333931')).toEqual(p)
    await repo.saveProduct({...draft,id:'p2', packageQty:800000})
    await repo.setPreferredProduct('i','p')
    expect((await db.ingredients.get('i'))?.preferredProductId).toBe('p')
    await expect(repo.deleteIngredient('i')).rejects.toThrow()
    await repo.saveProduct({...draft,name:'Изменено'})
    expect(await repo.findByBarcode('4006381333931')).toBeUndefined()
    expect((await db.products.get('p'))?.name).toBe('Изменено')
    await repo.deleteProduct('p')
    expect((await db.ingredients.get('i'))?.preferredProductId).toBeUndefined()
    await repo.deleteProduct('p2')
    await repo.deleteIngredient('i')
    expect(await db.ingredients.get('i')).toBeUndefined()
  })

  it('persists edited per-field origins and retains the OFF attribution after a local correction', async () => {
    await repo.saveIngredient(ingredientDraft)
    const off:ProductDraft={...draft,gtin:'4006381333931',source:'off',sourceId:'4006381333931',
      sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:now,license:'ODbL-1.0',
      nutrition:{basis:'per100g',kcal:350,proteinG:null,fatG:0,carbsG:null},fieldSources:{name:'off',package:'off',basis:'label',kcal:'off',fatG:'off'}}
    const saved=await repo.saveProduct(off)
    expect(saved.fieldSources).toEqual(off.fieldSources)
    const edited=await repo.saveProduct({...off,name:'Исправлено по этикетке',nutrition:{basis:'per100g',kcal:null,proteinG:null,fatG:0,carbsG:null},
      fieldSources:{name:'label',package:'off',basis:'label',fatG:'off'}})
    expect(edited).toMatchObject({source:'off',sourceId:off.sourceId,sourceUrl:off.sourceUrl,retrievedAt:now,license:'ODbL-1.0',
      fieldSources:{name:'label',package:'off',basis:'label',fatG:'off'}})
    expect(edited.fieldSources?.kcal).toBeUndefined()
    const name=db.name
    db.close();db=new MoreFoodDatabase(name);repo=new CatalogueRepository(db,()=>now)
    expect(await repo.findByBarcode('4006381333931')).toEqual(edited)
    const rejected=photo('invalid-origin-photo',9)
    await expect(repo.saveProduct({...off,photoId:rejected.id,fieldSources:{name:'wrong'} as unknown as NonNullable<ProductDraft['fieldSources']>},rejected)).rejects.toThrow()
    expect(await repo.getPhoto(rejected.id)).toBeUndefined()
    expect(await db.products.get('p')).toEqual(edited)
  })
  it('enforces unique equivalent GTIN while allowing absent GTINs', async () => {
    await repo.saveIngredient(ingredientDraft)
    await repo.saveProduct({...draft,gtin:'4006381333931'})
    await expect(repo.saveProduct({...draft,id:'p2',gtin:'04006381333931'})).rejects.toThrow('GTIN')
    await repo.saveProduct({...draft,id:'p2'})
    await repo.saveProduct({...draft,id:'p3'})
    expect(await db.products.count()).toBe(3)
  })
  it('refuses orphan references, invalid changes and inconsistent favorites', async () => {
    await expect(repo.saveProduct(draft)).rejects.toThrow()
    await repo.saveIngredient(ingredientDraft)
    await repo.saveIngredient({...ingredientDraft,id:'i2'})
    await repo.saveProduct(draft)
    await expect(repo.saveProduct({...draft,ingredientId:'i2'})).rejects.toThrow()
    await expect(repo.setPreferredProduct('i2','p')).rejects.toThrow()
    await expect(repo.saveIngredient({...ingredientDraft,baseUnit:'ml'})).rejects.toThrow()
    await expect(repo.saveProduct({...draft,photoId:'not-there'})).rejects.toThrow()
  })

  it('saves a local OFF image atomically with attribution, rejects invalid replacement and preserves exact bytes after reopen',async()=>{
    await repo.saveIngredient(ingredientDraft)
    const first:Photo={...photo('off-image',42),source:'off',sourceId:'4607047610733',
      sourceUrl:'https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.png',
      productSourceUrl:'https://world.openfoodfacts.org/product/4607047610733',
      retrievedAt:now,license:'CC BY-SA 3.0',attribution:'Open Food Facts contributors'}
    await repo.saveProduct({...draft,photoId:first.id},first)
    const dbName=db.name
    db.close();db=new MoreFoodDatabase(dbName);repo=new CatalogueRepository(db,()=>now)
    const loaded=await repo.getPhoto(first.id)
    expect(loaded).toMatchObject({source:'off',sourceId:first.sourceId,sourceUrl:first.sourceUrl,productSourceUrl:first.productSourceUrl,
      retrievedAt:now,license:first.license,attribution:first.attribution})
    expect(new Uint8Array(await loaded!.blob.arrayBuffer())).toEqual(Uint8Array.of(42))
    for(const patch of [{sourceUrl:'https://evil.test/img.png'},{productSourceUrl:undefined},{license:'ODbL-1.0'},{attribution:''}]){
      const bad={...first,...patch,id:'bad-off-image'}
      await expect(repo.saveProduct({...draft,photoId:bad.id},bad)).rejects.toThrow()
      expect(await repo.getPhoto(bad.id)).toBeUndefined()
      expect((await db.products.get(draft.id))?.photoId).toBe(first.id)
      expect(await repo.getPhoto(first.id)).toBeDefined()
    }
    const own=photo('replacement-local',3)
    await repo.saveProduct({...draft,photoId:own.id},own)
    expect(await repo.getPhoto(first.id)).toBeUndefined()
    expect((await repo.getPhoto(own.id))?.source).toBe('manual')
  })
  it('atomically stores local photo blobs, replaces them, removes them and deletes them', async () => {
    await repo.saveIngredient(ingredientDraft)
    const first = photo('pic1', 1)
    await repo.saveProduct({...draft, photoId: first.id}, first)
    expect(await (await repo.getPhoto(first.id))?.blob.arrayBuffer()).toEqual(await first.blob.arrayBuffer())
    await expect(repo.deletePhoto(first.id)).rejects.toThrow()
    const second = photo('pic2', 2)
    await repo.saveProduct({...draft, photoId: second.id}, second)
    expect(await repo.getPhoto(first.id)).toBeUndefined()
    expect(await repo.getPhoto(second.id)).toBeDefined()
    // Explicit removal: no photoId in the draft; unreferenced blob is gone.
    await repo.saveProduct(draft)
    expect(await repo.getPhoto(second.id)).toBeUndefined()
    expect((await db.products.get('p'))?.photoId).toBeUndefined()
    const third = photo('pic3', 3)
    await repo.saveProduct({...draft, photoId: third.id}, third)
    await repo.deleteProduct('p')
    expect(await repo.getPhoto(third.id)).toBeUndefined()
  })

  it('preserves blobs until the last product reference is gone', async () => {
    await repo.saveIngredient(ingredientDraft)
    const shared = photo('shared', 42)
    await repo.saveProduct({...draft, photoId: shared.id}, shared)
    await repo.saveProduct({...draft, id: 'p2', photoId: shared.id})
    const replacement = photo('replacement', 43)
    await repo.saveProduct({...draft, photoId: replacement.id}, replacement)
    expect(await repo.getPhoto(shared.id)).toBeDefined()
    await repo.deleteProduct('p2')
    expect(await repo.getPhoto(shared.id)).toBeUndefined()
    expect(await repo.getPhoto(replacement.id)).toBeDefined()
    await repo.saveProduct({...draft,id:'p3',photoId:replacement.id})
    await repo.saveProduct(draft)
    expect(await repo.getPhoto(replacement.id)).toBeDefined()
    await repo.deleteProduct('p3')
    expect(await repo.getPhoto(replacement.id)).toBeUndefined()
  })

  it('rolls back new blob writes and preserves existing card/photo after invalid GTIN or duplicate', async () => {
    await repo.saveIngredient(ingredientDraft)
    const old = photo('old', 1)
    await repo.saveProduct({...draft,photoId:old.id},old)
    const invalid = photo('invalid', 2)
    await expect(repo.saveProduct({...draft,photoId:invalid.id,gtin:'4006381333932'},invalid)).rejects.toThrow('GTIN')
    expect(await repo.getPhoto(invalid.id)).toBeUndefined()
    expect(await repo.getPhoto(old.id)).toBeDefined()
    expect((await db.products.get('p'))?.photoId).toBe(old.id)
    await repo.saveProduct({...draft,id:'p2',gtin:'4006381333931'})
    const duplicate = photo('duplicate', 3)
    await expect(repo.saveProduct({...draft,id:'p3',photoId:duplicate.id,gtin:'04006381333931'},duplicate)).rejects.toThrow('GTIN')
    expect(await db.products.get('p3')).toBeUndefined()
    expect(await repo.getPhoto(duplicate.id)).toBeUndefined()
    await expect(repo.saveProduct({...draft,photoId:old.id},photo(old.id,99))).rejects.toThrow('ID')
    expect(await (await repo.getPhoto(old.id))?.blob.arrayBuffer()).toEqual(await old.blob.arrayBuffer())
  })
})
