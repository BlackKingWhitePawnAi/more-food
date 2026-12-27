import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import type { Ingredient, Photo, Product } from '../../domain/catalogue/types'
import { validateIngredient, validateProduct } from '../../domain/catalogue/validation'
import Dexie, { type Table } from 'dexie'
import { starterIngredients } from '../catalogue/seed'
import { BackupError, base64ToBlob, deserializeBackup, serializeBackup, readBackupFile } from './format'
import { catalogueBackupCodec, exportCatalogueBackup, restoreCatalogueBackup, type CatalogueBackupData, type CatalogueBackupDatabase } from './catalogueBackup'

const now = '2026-12-27T09:00:00.000Z'
const ingredient = validateIngredient({ id: 'i1', name: 'Гречневая крупа', aliases: ['гречка'],
  baseUnit: 'g', source: 'manual', defaultNutrition: { basis: 'per100g', kcal: 340, proteinG: null, fatG: 3, carbsG: 60 } })
const photo: Photo = { id: 'photo1', blob: new Blob([new Uint8Array([0, 1, 200, 255])], { type: 'image/png' }),
  mimeType: 'image/png', source: 'label', attribution: 'этикетка' }
const product = validateProduct({ id: 'p1', ingredientId: ingredient.id, name: 'Моя крупа', brand: 'Тест',
  packageUnit: 'g', packageQty: 800_000, purchaseMode: 'packaged', gtin: '4006381333931', source: 'manual', photoId: photo.id,
}, ingredient, now)
function fixture(): CatalogueBackupData {
  return { ingredients: [{ ...ingredient, preferredProductId: product.id }],
    products: [{ ...product }], photos: [{ ...photo }],
    catalogueMeta: [{ key: 'seed:v1', value: 'complete' }] }
}

type MutableEnvelope = { format: string; schemaVersion: number; exportedAt: string; tables: {
  ingredients: Array<Ingredient & Record<string, unknown>>
  products: Array<Product & Record<string, unknown>>
  photos: Array<Record<string, unknown>>
  catalogueMeta: Array<{ key: string, value: string }>
  extra?: unknown
} }

async function corrupted(modify: (data: MutableEnvelope) => void): Promise<string> {
  const data = JSON.parse(await serializeBackup(catalogueBackupCodec, fixture(), now)) as MutableEnvelope
  modify(data)
  return JSON.stringify(data)
}

class LegacyV1Database extends Dexie implements CatalogueBackupDatabase {
  declare ingredients: Table<Ingredient, string>
  declare products: Table<Product, string>
  declare photos: Table<Photo, string>
  declare catalogueMeta: Table<{ key: string; value: string }, string>
  constructor(name: string) {
    super(name)
    this.version(1).stores({
      ingredients: 'id,nameNormalized,*aliases', products: 'id,ingredientId,&gtin14,photoId',
      photos: 'id', catalogueMeta: 'key',
    })
  }
}

// Original v1 initialization semantics, intentionally independent from the current v3 repository.
async function initializeLegacy(db: LegacyV1Database): Promise<void> {
  await db.transaction('rw', [db.ingredients, db.catalogueMeta], async () => {
    if (await db.catalogueMeta.get('seed:v1')) return
    for (const ingredient of starterIngredients()) {
      if (!(await db.ingredients.get(ingredient.id))) await db.ingredients.add(ingredient)
    }
    await db.catalogueMeta.add({ key: 'seed:v1', value: 'complete' })
  })
}
const databases: LegacyV1Database[] = []
function database(): LegacyV1Database {
  const db = new LegacyV1Database('backup-test-' + crypto.randomUUID())
  databases.push(db)
  return db
}
afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close()
    await db.delete()
  }
})

describe('versioned catalogue backup', () => {
  it('round-trips metadata, nullable nutrition, preferred product, and exact photo bytes', async () => {
    const text = await serializeBackup(catalogueBackupCodec, fixture(), now)
    expect(text).toContain('"schemaVersion":1')
    expect(text).toContain('"dataBase64":"AAHI/w=="')
    const decoded = await readBackupFile(catalogueBackupCodec, new Blob([text]))
    expect(decoded.ingredients).toEqual(fixture().ingredients)
    expect(decoded.products).toEqual(fixture().products)
    expect(decoded.catalogueMeta).toEqual(fixture().catalogueMeta)
    expect(decoded.photos[0]?.mimeType).toBe('image/png')
    expect(new Uint8Array(await decoded.photos[0]!.blob.arrayBuffer())).toEqual(new Uint8Array([0, 1, 200, 255]))
  })

  it('round-trips optional field provenance, without adding it to a legacy record', async () => {
    const data=fixture()
    expect(Object.hasOwn(deserializeBackup(catalogueBackupCodec,await serializeBackup(catalogueBackupCodec,data,now)).products[0]!,'fieldSources')).toBe(false)
    data.products[0]={...data.products[0]!,source:'off',sourceId:'4006381333931',sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',
      retrievedAt:now,license:'ODbL-1.0',fieldSources:{name:'label',brand:'off',package:'manual'}}
    const text=await serializeBackup(catalogueBackupCodec,data,now)
    const decoded=deserializeBackup(catalogueBackupCodec,text)
    expect(decoded.products).toEqual(data.products)
    expect(await serializeBackup(catalogueBackupCodec,decoded,now)).toBe(text)
  })
  it('rejects unknown field origins, null, arrays and unsafe keys before restoring', async () => {
    const db=database()
    await restoreCatalogueBackup(db,await serializeBackup(catalogueBackupCodec,fixture(),now))
    const before=await exportCatalogueBackup(db,now)
    for(const value of [null,[],{name:'seed'},{unsupported:'off'},{name:2},JSON.parse('{"__proto__":"off"}')]){
      const bad=await corrupted(x=>{(x.tables.products[0] as Record<string,unknown>).fieldSources=value})
      await expect(restoreCatalogueBackup(db,bad)).rejects.toThrow(BackupError)
      expect(await exportCatalogueBackup(db,now)).toBe(before)
    }
    let executed=false
    const data=fixture()
    data.products[0]!.fieldSources=Object.defineProperty({},'name',{enumerable:true,get(){executed=true;return 'off'}})
    await expect(serializeBackup(catalogueBackupCodec,data,now)).rejects.toThrow(BackupError)
    expect(executed).toBe(false)
  })

  it('rejects fabricated OFF attribution or origins of missing fields without replacing existing data',async()=>{
    const db=database()
    const data=fixture()
    data.products[0]={...data.products[0]!,source:'off',sourceId:'4006381333931',
      sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:now,license:'ODbL 1.0 / DbCL 1.0',
      nutrition:{basis:'per100g',kcal:0,proteinG:null,fatG:0,carbsG:null},fieldSources:{name:'off',basis:'label',kcal:'off',fatG:'manual'}}
    const before=await serializeBackup(catalogueBackupCodec,data,now)
    await restoreCatalogueBackup(db,before)
    expect(await exportCatalogueBackup(db,now)).toBe(before)
    const invalid:Array<(row:Record<string,unknown>)=>void>=[
      r=>{r.source='manual'},r=>{r.sourceId='4006381333932'},r=>{r.sourceUrl='https://other.example/product/4006381333931'},
      r=>{r.retrievedAt='2026-12-27'},r=>{r.license='MIT'},
      r=>{r.fieldSources={composition:'label'}},r=>{r.fieldSources={proteinG:'off'}},
      r=>{r.brand=' ';r.fieldSources={brand:'manual'}},
      r=>{delete r.nutrition;r.fieldSources={basis:'label'}},
      r=>{r.purchaseMode='loose';delete r.packageQty;r.fieldSources={package:'manual'}},
    ]
    for(const mutate of invalid){
      const parsed=JSON.parse(before) as MutableEnvelope
      mutate(parsed.tables.products[0]!)
      await expect(restoreCatalogueBackup(db,JSON.stringify(parsed))).rejects.toThrow(BackupError)
      expect(await exportCatalogueBackup(db,now)).toBe(before)
    }
  })

  it('round-trips local OFF photo attribution and rejects corrupted metadata transactionally',async()=>{
    const data=fixture()
    data.photos[0]={...data.photos[0]!,source:'off',sourceId:'4607047610733',
      sourceUrl:'https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.png',
      productSourceUrl:'https://world.openfoodfacts.org/product/4607047610733',
      retrievedAt:now,license:'CC BY-SA 3.0',attribution:'Open Food Facts contributors'}
    const text=await serializeBackup(catalogueBackupCodec,data,now)
    const db=database()
    await restoreCatalogueBackup(db,text)
    expect(await exportCatalogueBackup(db,now)).toBe(text)
    const restored=await db.photos.get(photo.id)
    expect(restored?.productSourceUrl).toBe(data.photos[0]!.productSourceUrl)
    expect(restored?.sourceUrl).toBe(data.photos[0]!.sourceUrl)
    expect(new Uint8Array(await restored!.blob.arrayBuffer())).toEqual(new Uint8Array([0,1,200,255]))
    const mutations:Array<(row:Record<string,unknown>)=>void>=[
      r=>{delete r.productSourceUrl},r=>{r.sourceId='96385074'},
      r=>{r.sourceUrl='https://images.openfoodfacts.org/images/products/301/762/042/2003/front_fr.415.400.jpg'},
      r=>{r.sourceUrl=String(r.sourceUrl)+'?x=1'},r=>{r.sourceUrl='https://evil.test/img.png'},
      r=>{r.license='ODbL-1.0'},r=>{r.attribution='Unknown'},r=>{r.retrievedAt='2026-12-27'},
      r=>{r.source='manual'},
    ]
    for(const mutate of mutations){
      const envelope=JSON.parse(text) as MutableEnvelope
      mutate(envelope.tables.photos[0]!)
      await expect(restoreCatalogueBackup(db,JSON.stringify(envelope))).rejects.toThrow(BackupError)
      expect(await exportCatalogueBackup(db,now)).toBe(text)
    }
    const malformed=fixture()
    malformed.photos[0]={...data.photos[0]!,productSourceUrl:undefined}
    await expect(serializeBackup(catalogueBackupCodec,malformed,now)).rejects.toThrow(BackupError)
    // Old local photographs carry no newly fabricated link.
    await restoreCatalogueBackup(db,await serializeBackup(catalogueBackupCodec,fixture(),now))
    expect(Object.hasOwn((await db.photos.get(photo.id))!,'productSourceUrl')).toBe(false)
  })
  it('allows empty tables', async () => {
    const data: CatalogueBackupData = { ingredients: [], products: [], photos: [], catalogueMeta: [] }
    expect(deserializeBackup(catalogueBackupCodec, await serializeBackup(catalogueBackupCodec, data, now))).toEqual(data)
  })
  it('rejects invalid JSON and foreign/unknown versions', async () => {
    expect(() => deserializeBackup(catalogueBackupCodec, '{')).toThrow(BackupError)
    expect(() => deserializeBackup(catalogueBackupCodec, '[]')).toThrow(BackupError)
    for (const mutate of [
      (x: MutableEnvelope) => { x.schemaVersion = 2 },
      (x: MutableEnvelope) => { x.format = 'other.app' },
      (x: MutableEnvelope) => { x.exportedAt = 'invalid' },
      (x: MutableEnvelope) => { x.tables.extra = [] },
    ]) {
      const bad = await corrupted(mutate)
      expect(() => deserializeBackup(catalogueBackupCodec, bad)).toThrow(BackupError)
    }
  })
  it('rejects duplicate primary keys, duplicate normalized GTIN and duplicate seed metadata', async () => {
    const mutations: Array<(x: MutableEnvelope) => void> = [
      x => { x.tables.ingredients.push({ ...x.tables.ingredients[0]! }) },
      x => { x.tables.products.push({ ...x.tables.products[0]! }) },
      x => { x.tables.products.push({ ...x.tables.products[0]!, id: 'p2' }) },
      x => { x.tables.photos.push({ ...x.tables.photos[0]! }) },
      x => { x.tables.catalogueMeta.push({ ...x.tables.catalogueMeta[0]! }) },
    ]
    for (const mutate of mutations) {
      expect(() => deserializeBackup(catalogueBackupCodec, 'invalid')).toThrow()
      const bad = await corrupted(mutate)
      expect(() => deserializeBackup(catalogueBackupCodec, bad)).toThrow(/повторяющийся ключ/)
    }
  })
  it('rejects missing FK references and cross-ingredient preferred product', async () => {
    for (const mutate of [
      (x: MutableEnvelope) => { x.tables.products[0]!.ingredientId = 'missing' },
      (x: MutableEnvelope) => { x.tables.products[0]!.photoId = 'missing' },
      (x: MutableEnvelope) => { x.tables.ingredients[0]!.preferredProductId = 'missing' },
      (x: MutableEnvelope) => {
        x.tables.ingredients.push({ ...x.tables.ingredients[0]!, id: 'i2' })
      },
    ]) {
      const bad = await corrupted(mutate)
      expect(() => deserializeBackup(catalogueBackupCodec, bad)).toThrow(BackupError)
    }
  })
  it('rejects wrong field types, extra keys, invalid quantities and noncanonical barcode', async () => {
    for (const mutate of [
      (x: MutableEnvelope) => { x.tables.ingredients[0]!.nameNormalized = 'wrong' },
      (x: MutableEnvelope) => { x.tables.ingredients[0]!.aliases = ['гречка', 'гречка'] },
      (x: MutableEnvelope) => { x.tables.products[0]!.packageQty = -1 },
      (x: MutableEnvelope) => { x.tables.products[0]!.gtin14 = '4006381333931' },
      (x: MutableEnvelope) => { x.tables.products[0]!.source = 'off' },
      (x: MutableEnvelope) => { x.tables.products[0]!.unexpected = 'missing shape' },
    ]) {
      const bad = await corrupted(mutate)
      expect(() => deserializeBackup(catalogueBackupCodec, bad)).toThrow(BackupError)
    }
  })
  it('rejects invalid, noncanonical or oversized base64 and unsupported MIME', async () => {
    expect(() => base64ToBlob('!', 'image/png', 8, 'photo')).toThrow(BackupError)
    expect(() => base64ToBlob('AB==', 'image/png', 8, 'photo')).toThrow(BackupError)
    expect(() => base64ToBlob('AAAA', 'image/png', 2, 'photo')).toThrow(BackupError)
    const bad = await corrupted(x => { x.tables.photos[0]!.mimeType = 'image/svg+xml' })
    expect(() => deserializeBackup(catalogueBackupCodec, bad)).toThrow(BackupError)
  })
  it('detects invalid outbound non-finite nutrient rather than silently serializing it as null', async () => {
    const data = fixture()
    data.ingredients[0]!.defaultNutrition!.proteinG = NaN
    try {
      await expect(serializeBackup(catalogueBackupCodec, data, now)).rejects.toThrow(BackupError)
    } finally { data.ingredients[0]!.defaultNutrition!.proteinG = null }
  })
})

describe('transactional catalogue restore', () => {
  it('replaces all tables and preserves seed deletion semantics', async () => {
    const source = database(), target = database()
    await restoreCatalogueBackup(source, await serializeBackup(catalogueBackupCodec, fixture(), now))
    await initializeLegacy(target)
    expect(await target.ingredients.count()).toBeGreaterThan(1)
    await restoreCatalogueBackup(target, await exportCatalogueBackup(source, now))
    await initializeLegacy(target)
    expect(await target.ingredients.toArray()).toEqual(fixture().ingredients)
    expect(await target.products.toArray()).toEqual(fixture().products)
    expect(await target.catalogueMeta.toArray()).toEqual(fixture().catalogueMeta)
    const bytes = await (await target.photos.get('photo1'))!.blob.arrayBuffer()
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([0, 1, 200, 255]))
  })
  it('does not alter existing records when validation fails', async () => {
    const db = database()
    await initializeLegacy(db)
    const before = await exportCatalogueBackup(db, now)
    const bad = await corrupted(x => { x.tables.products[0]!.ingredientId = 'not-found' })
    await expect(restoreCatalogueBackup(db, bad)).rejects.toThrow(BackupError)
    expect(await exportCatalogueBackup(db, now)).toEqual(before)
  })
  it('rolls back earlier table clears and additions when a later database write fails', async () => {
    const db = database()
    await restoreCatalogueBackup(db, await serializeBackup(catalogueBackupCodec, fixture(), now))
    const before = await exportCatalogueBackup(db, now)
    const next = fixture()
    next.ingredients[0] = { ...next.ingredients[0]!, preferredProductId: 'p2' }
    next.products[0] = { ...next.products[0]!, id: 'p2' }
    const text = await serializeBackup(catalogueBackupCodec, next, now)
    const reject = () => { throw new Error('forced storage error') }
    db.products.hook('creating', reject)
    try { await expect(restoreCatalogueBackup(db, text)).rejects.toThrow('forced storage error') }
    finally { db.products.hook('creating').unsubscribe(reject) }
    expect(await exportCatalogueBackup(db, now)).toEqual(before)
  })
  it('fails closed rather than partially restoring a database with additional tables', async () => {
    class ExpandedDatabase extends LegacyV1Database {
      constructor() {
        super('expanded-test-' + crypto.randomUUID())
        this.version(2).stores({ recipes: 'id' })
      }
    }
    const db = new ExpandedDatabase()
    databases.push(db)
    const text = await serializeBackup(catalogueBackupCodec, fixture(), now)
    await expect(restoreCatalogueBackup(db, text)).rejects.toThrow(/Структура базы изменилась/)
    await expect(exportCatalogueBackup(db, now)).rejects.toThrow(/Структура базы изменилась/)
  })
})
