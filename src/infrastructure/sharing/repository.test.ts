import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { MoreFoodDatabase, CatalogueRepository } from '../catalogue/repository'
import { RecipeRepository } from '../recipes/repository'
import { PlanningRepository } from '../planning/repository'
import { exportPlanningBackup, restorePlanningBackup, inspectPlanningBackup } from '../backup/planningBackup'
import { ShareRepository } from './repository'
import type { ShareEnvelopeV1 } from '../../domain/sharing/schema'

const now = '2026-12-28T10:00:00.000Z', date = '2026-12-28'
const dbs: MoreFoodDatabase[] = []
function client() {
  const db = new MoreFoodDatabase('share-' + crypto.randomUUID()); dbs.push(db)
  return { db, catalogue: new CatalogueRepository(db, () => now), recipes: new RecipeRepository(db, () => now), planning: new PlanningRepository(db, () => now, () => date), sharing: new ShareRepository(db, () => now, () => date) }
}
afterEach(async () => { for (const db of dbs.splice(0)) await db.delete() })
async function sender() {
  const a = client()
  await a.catalogue.saveIngredient({ id: 'ingredient-A', name: 'Йогурт', aliases: [], source: 'manual', baseUnit: 'g', defaultNutrition: { basis: 'per100g', kcal: 80, proteinG: null, fatG: 2, carbsG: 10 } })
  await a.catalogue.saveProduct({ id: 'product-A', name: 'Йогурт', ingredientId: 'ingredient-A', source: 'manual', gtin: '4006381333931', packageQty: 150000, packageUnit: 'g', purchaseMode: 'packaged' })
  const recipe = await a.recipes.save({ id: 'recipe-A', title: 'Завтрак', servings: 1, instructions: 'Открыть', items: [{ id: 'row-A', ingredientId: 'ingredient-A', productId: 'product-A', inputAmount: '1/2', inputUnit: 'package' }, { id: 'row-generic', ingredientId: 'ingredient-A', inputAmount: 50, inputUnit: 'g' }] })
  const lotId = await a.planning.purchase({ key: 'initial', productId: 'product-A', quantity: 750000, unit: 'g', purchasedOn: date, expiresOn: '2027-01-05' })
  return { ...a, recipe, lotId }
}
const snapshot = (db: MoreFoodDatabase) => exportPlanningBackup(db, now)
describe('offline transfer registry and atomic local effects', () => {
  it('A keeps five packages until commit; B imports two, no purchase or meal, repeat in both clients exact, self blocked and backup replay guard', async () => {
    const a = await sender(), b = client(), id = crypto.randomUUID()
    const selection = { kind: 'product_stock' as const, productId: 'product-A', lots: [{ lotId: a.lotId, units: 2 }] }
    const [prepared, repeated] = await Promise.all([a.sharing.prepare(selection, id), a.sharing.prepare(selection, id)])
    expect(prepared).toEqual(repeated)
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(750000)
    await expect(a.sharing.import(prepared.envelope)).rejects.toThrow(/собственный/)
    const [first, retry] = await Promise.all([b.sharing.import(prepared.envelope), b.sharing.import(prepared.envelope)])
    expect([first.alreadyImported, retry.alreadyImported].sort()).toEqual([false, true])
    expect(await b.db.stockLots.count()).toBe(1)
    expect((await b.db.stockLots.toArray())[0]).toMatchObject({ initialQty: 300000, remainingQty: 300000, expiresOn: '2027-01-05' })
    expect((await b.planning.operations()).map(row => row.kind)).toEqual(['share_in'])
    expect(await b.planning.meals()).toEqual([])
    await Promise.all([a.sharing.commitOutgoing(id), a.sharing.commitOutgoing(id)])
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(450000)
    expect((await a.planning.operations()).map(row => row.kind).sort()).toEqual(['purchase', 'share_out'])
    expect(await a.planning.meals()).toEqual([])
    const restored = client()
    await restorePlanningBackup(restored.db, await snapshot(b.db))
    expect((await restored.sharing.import(prepared.envelope)).alreadyImported).toBe(true)
    expect(await snapshot(restored.db)).toBe(await snapshot(b.db))
    const tampered = { ...prepared.envelope, createdAt: '2026-12-28T11:00:00.000Z' }
    await expect(b.sharing.import(tampered)).rejects.toThrow(/другими/)
    const bad = JSON.parse(await snapshot(a.db)); bad.tables.shareTransfers = []
    await expect(restorePlanningBackup(a.db, JSON.stringify(bad))).rejects.toThrow(/передачи/i)
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(450000)
    const senderCopy = client(); await restorePlanningBackup(senderCopy.db, await snapshot(a.db))
    expect(await snapshot(senderCopy.db)).toBe(await snapshot(a.db))
  })
  it('stale source and actual transaction fault roll back; cancel leaves prepared code and stock untouched', async () => {
    const a = await sender(), b = client()
    const record = await a.sharing.prepare({ kind: 'product_stock', productId: 'product-A', lots: [{ lotId: a.lotId, units: 2 }] })
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(750000)
    await a.planning.adjust({ key: 'reduce', lotId: a.lotId, remainingQty: 100000 })
    await expect(a.sharing.commitOutgoing(record.id)).rejects.toThrow()
    expect((await a.sharing.get(record.id))?.direction).toBe('outgoing')
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(100000)
    const original = await snapshot(b.db), fail = () => { throw Error('synthetic transfer failure') }
    b.db.shareTransfers.hook('creating', fail)
    try { await expect(b.sharing.import(record.envelope)).rejects.toThrow('synthetic transfer failure') } finally { b.db.shareTransfers.hook('creating').unsubscribe(fail) }
    expect(await snapshot(b.db)).toBe(original)
  })
  it('recipe copy retains pinned package, generic ingredient, instructions and fresh recipient IDs without stock', async () => {
    const a = await sender(), b = client()
    const record = await a.sharing.prepare({ kind: 'recipe', recipeId: a.recipe.id })
    const [result, retry] = await Promise.all([b.sharing.import(record.envelope), b.sharing.import(record.envelope)])
    expect([result.alreadyImported, retry.alreadyImported].sort()).toEqual([false, true])
    const recipe = (await b.recipes.list())[0]!
    expect(recipe.id).not.toBe(a.recipe.id)
    expect(recipe.title).toBe(a.recipe.title); expect(recipe.instructions).toBe('Открыть')
    expect(recipe.items[0]?.normalizedQty.milli).toBe(75000)
    expect(recipe.items[0]?.packageBasis?.quantity.milli).toBe(150000)
    expect(recipe.items[1]?.productId).toBeUndefined()
    expect(await b.planning.stock()).toEqual([])
    expect(await b.planning.operations()).toEqual([])
    expect(await b.planning.meals()).toEqual([])
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(750000)
    const restored = client(); await restorePlanningBackup(restored.db, await snapshot(b.db))
    expect((await restored.sharing.import(record.envelope)).alreadyImported).toBe(true)
  })
  it('prepared cooked transfer retains frozen partial snapshot, B native batch can eat and transfer without fake cooking, balances validate', async () => {
    const a = await sender(), b = client()
    // Existing v3 home cooking needs explicit SKU; use a separate pinned recipe.
    const r = await a.recipes.save({ id: 'cookable', title: 'Готовое', servings: 1, items: [{ id: 'cookable-row', ingredientId: 'ingredient-A', productId: 'product-A', inputAmount: 100, inputUnit: 'g' }] })
    const [meal] = await a.planning.scheduleCooking({ id: 'cook-A', recipe: r, date, cookServings: 6, eatServings: 0 })
    await a.planning.markCooked(meal!.id, date, '2027-01-01')
    const before = await a.planning.meals(), frozen = (await a.db.cookedBatches.get(meal!.id))!.snapshot
    const record = await a.sharing.prepare({ kind: 'cooked_batch', lots: [{ batchId: meal!.id, portions: 2 }] })
    expect((await a.db.cookedBatches.get(meal!.id))?.remainingServings).toBe(6)
    const incoming = await b.sharing.import(record.envelope), batchId = incoming.record.resultIds[0]!
    expect(await b.db.cookedBatches.get(batchId)).toMatchObject({ remainingServings: 2, producedServings: 2, sharedFrom: record.id, expiresOn: '2027-01-01' })
    expect((await b.db.cookedBatches.get(batchId))?.snapshot.perServing).toEqual(frozen.perServing)
    expect(await b.planning.meals()).toEqual([]); expect(await b.planning.stock()).toEqual([]); expect(await b.planning.operations()).toEqual([])
    await a.sharing.commitOutgoing(record.id)
    expect(await a.planning.meals()).toEqual(before)
    expect((await a.db.cookedBatches.get(meal!.id))?.remainingServings).toBe(4)
    await b.planning.scheduleEating({ id: 'eat-B', date, servings: 1, batchId })
    await b.planning.markCooked('eat-B', date)
    expect((await b.db.cookedBatches.get(batchId))?.remainingServings).toBe(1)
    expect((await b.planning.meals())[0]?.snapshot.perServing).toEqual(frozen.perServing)
    const outgoing = await b.sharing.prepare({ kind: 'cooked_batch', lots: [{ batchId, portions: 1 }] })
    await b.sharing.commitOutgoing(outgoing.id)
    const restored = client(); await restorePlanningBackup(restored.db, await snapshot(b.db))
    expect(await snapshot(restored.db)).toBe(await snapshot(b.db))
    const sourceCopy = client(); await restorePlanningBackup(sourceCopy.db, await snapshot(a.db))
    expect(await snapshot(sourceCopy.db)).toBe(await snapshot(a.db))
  })
  it('opens v3 backup with no sharing table and rejects altered physical receipt', async () => {
    const a = await sender(), b = client()
    const old = JSON.parse(await snapshot(a.db)); delete old.tables.shareTransfers; delete old.tables.receiptImports; delete old.tables.receiptAliases;delete old.tables.venues;delete old.tables.menuImports;delete old.tables.cookingSeries; old.schemaVersion=3;delete old.localePreference;delete old.tables.notifications;delete old.tables.notificationSettings
    await restorePlanningBackup(b.db, JSON.stringify(old))
    expect(await b.db.stockLots.count()).toBe(1); expect(await b.db.shareTransfers.count()).toBe(0)
    expect(inspectPlanningBackup(await snapshot(b.db)).sourceVersion).toBe(18)
    const record = await a.sharing.prepare({ kind: 'product_stock', productId:'product-A', lots: [{ lotId: a.lotId, units: 1 }] })
    const c = client(); await c.sharing.import(record.envelope)
    const text = await snapshot(c.db), damaged = JSON.parse(text)
    const envelope = damaged.tables.shareTransfers[0].envelope as ShareEnvelopeV1
    if (envelope.kind !== 'product_stock') throw Error()
    envelope.payload.lots[0]!.units = 2; envelope.payload.lots[0]!.quantity = 300000
    await expect(restorePlanningBackup(c.db, JSON.stringify(damaged))).rejects.toThrow()
    expect(await snapshot(c.db)).toBe(text)
  })
})
it('never spends outstanding direct or cooked-batch reservations; rechecks a late reservation atomically',async()=>{
  const a=await sender()
  const prepared=await a.sharing.prepare({kind:'product_stock',productId:'product-A',lots:[{lotId:a.lotId,units:2}]})
  await a.planning.scheduleDirectEating({id:'reserved',lotId:a.lotId,date,quantity:600000,unit:'g'})
  await expect(a.sharing.commitOutgoing(prepared.id)).rejects.toThrow()
  expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(750000)
  expect((await a.planning.operations()).map(row=>row.kind)).toEqual(['purchase'])
  // Incoming native batch exercises the same planned-use reservation logic.
  const source=await sender()
  const recipe=await source.recipes.save({id:'r2',title:'Порции',servings:1,items:[{id:'r2i',ingredientId:'ingredient-A',productId:'product-A',inputAmount:100,inputUnit:'g'}]})
  const [meal]=await source.planning.scheduleCooking({id:'cook-2',recipe,date,cookServings:6,eatServings:0})
  await source.planning.markCooked(meal!.id,date)
  const transfer=await source.sharing.prepare({kind:'cooked_batch',lots:[{batchId:meal!.id,portions:4}]})
  await source.planning.scheduleEating({id:'reserved-eat',batchId:meal!.id,date,servings:3})
  await expect(source.sharing.commitOutgoing(transfer.id)).rejects.toThrow()
  expect((await source.db.cookedBatches.get(meal!.id))?.remainingServings).toBe(6)
  await expect(source.sharing.prepare({kind:'cooked_batch',lots:[{batchId:meal!.id,portions:4}]})).rejects.toThrow()
})
it('previews conflicts with no writes, explicit separate card keeps incoming nutrition and original GTIN in receipt',async()=>{
 const a=await sender(),b=client()
 const record=await a.sharing.prepare({kind:'product_stock',productId:'product-A',lots:[{lotId:a.lotId,units:2}]})
 await b.catalogue.saveIngredient({id:'ingredient-B',name:'Йогурт',aliases:[],source:'manual',baseUnit:'g',defaultNutrition:{basis:'per100g',kcal:80,proteinG:null,fatG:2,carbsG:10}})
 await b.catalogue.saveProduct({id:'product-B',name:'Йогурт',ingredientId:'ingredient-B',source:'manual',gtin:'4006381333931',packageQty:200000,packageUnit:'g',purchaseMode:'packaged'})
 const before=await snapshot(b.db)
 const preview=await b.sharing.previewIncoming(record.envelope)
 expect(preview.status).toBe('catalogConflict')
 expect(await snapshot(b.db)).toBe(before)
 await expect(b.sharing.import(record.envelope)).rejects.toThrow(/конфликт/)
 expect(await snapshot(b.db)).toBe(before)
 const choices={products:{p1:{createSeparate:true as const}}}
 expect((await b.sharing.previewIncoming(record.envelope,choices)).status).toBe('ready')
 expect(await snapshot(b.db)).toBe(before)
 const imported=await b.sharing.import(record.envelope,choices),newLot=(await b.db.stockLots.toArray())[0]!
 expect((await b.db.products.get('product-B'))?.packageQty).toBe(200000)
 expect((await b.db.products.get(newLot.productId))?.packageQty).toBe(150000)
 expect((await b.db.products.get(newLot.productId))?.gtin14).toBeUndefined()
 expect(imported.record.envelope.payload.products[0]?.gtin14).toBe('04006381333931')
 expect((await b.sharing.previewIncoming(record.envelope)).status).toBe('alreadyImported')
 expect((await a.sharing.previewIncoming(record.envelope)).status).toBe('own')
 const restore=client();await restorePlanningBackup(restore.db,await snapshot(b.db));expect(await snapshot(restore.db)).toBe(await snapshot(b.db))
})

describe('measured stock sharing',()=>{
  for(const unit of ['g','ml','pcs'] as const)it('shares measured '+unit+' with exact debit, recipient quantity and backup',async()=>{
    const a=client(),b=client(),productId='measured-product'
    await a.catalogue.saveIngredient({id:'loose-ingredient',name:'Loose '+unit,aliases:[],source:'manual',baseUnit:unit})
    await a.catalogue.saveProduct({id:productId,ingredientId:'loose-ingredient',name:'Loose '+unit,source:'manual',purchaseMode:'loose',packageUnit:unit})
    const lotId=await a.planning.purchase({key:'initial',productId,quantity:300000,unit,purchasedOn:date})
    const quantity=unit==='pcs'?1000:12500
    const transfer=await a.sharing.prepare({kind:'product_stock',productId,lots:[{lotId,quantity}]})
    if(transfer.envelope.kind!=='product_stock')throw Error()
    expect(transfer.envelope.payload.lots[0]).toEqual({quantity,purchasedOn:date})
    expect((await a.db.stockLots.get(lotId))?.remainingQty).toBe(300000)
    await Promise.all([a.sharing.commitOutgoing(transfer.id),a.sharing.commitOutgoing(transfer.id)])
    expect((await a.db.stockLots.get(lotId))?.remainingQty).toBe(300000-quantity)
    const results=await Promise.all([b.sharing.import(transfer.envelope),b.sharing.import(transfer.envelope)])
    expect(results.map(r=>r.alreadyImported).sort()).toEqual([false,true])
    expect((await b.db.stockLots.toArray())[0]).toMatchObject({remainingQty:quantity,unit})
    const a2=client(),b2=client()
    await restorePlanningBackup(a2.db,await snapshot(a.db));await restorePlanningBackup(b2.db,await snapshot(b.db))
    expect(await snapshot(a2.db)).toBe(await snapshot(a.db));expect(await snapshot(b2.db)).toBe(await snapshot(b.db))
  })
  it('accepts exact milli precision and preserves dates, rejecting expired, future and discarded lots',async()=>{
    const a=await sender(),b=client()
    const choice={kind:'product_stock' as const,productId:'product-A',lots:[{lotId:a.lotId,quantity:1}]}
    await a.db.stockLots.update(a.lotId,{purchasedOn:'2026-12-29'})
    await expect(a.sharing.prepare(choice)).rejects.toThrow()
    await a.db.stockLots.update(a.lotId,{purchasedOn:'2026-12-25',expiresOn:'2026-12-27'})
    await expect(a.sharing.prepare(choice)).rejects.toThrow()
    await a.db.stockLots.update(a.lotId,{expiresOn:'2027-01-05',openedOn:'2026-12-29'})
    await expect(a.sharing.prepare(choice)).rejects.toThrow()
    await a.db.stockLots.update(a.lotId,{openedOn:'2026-12-27',state:'discarded'})
    await expect(a.sharing.prepare(choice)).rejects.toThrow()
    await a.db.stockLots.update(a.lotId,{state:'active'})
    const prepared=await a.sharing.prepare(choice)
    if(prepared.envelope.kind!=='product_stock')throw Error()
    expect(prepared.envelope.payload.lots[0]).toEqual({quantity:1,purchasedOn:'2026-12-25',openedOn:'2026-12-27',expiresOn:'2027-01-05'})
    await a.sharing.commitOutgoing(prepared.id)
    await b.sharing.import(prepared.envelope)
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(749999)
    expect((await b.db.stockLots.toArray())[0]).toMatchObject({remainingQty:1,purchasedOn:'2026-12-25',openedOn:'2026-12-27',expiresOn:'2027-01-05'})
  })
  it('rejects quantities reserved for a meal and stale prepared measured transfer',async()=>{
    const a=await sender()
    await a.planning.scheduleDirectEating({id:'reserved-measured',lotId:a.lotId,date,quantity:600000,unit:'g'})
    await expect(a.sharing.prepare({kind:'product_stock',productId:'product-A',lots:[{lotId:a.lotId,quantity:150001}]})).rejects.toThrow()
    const prepared=await a.sharing.prepare({kind:'product_stock',productId:'product-A',lots:[{lotId:a.lotId,quantity:12500}]})
    await a.planning.adjust({key:'reduce-measured',lotId:a.lotId,remainingQty:600000})
    await expect(a.sharing.commitOutgoing(prepared.id)).rejects.toThrow()
    expect((await a.db.stockLots.get(a.lotId))?.remainingQty).toBe(600000)
  })
})
