import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it } from 'vitest'
import { validateIngredient, validateProduct } from '../../domain/catalogue/validation'
import { fiscalReceiptId, parseFiscalQr } from '../../domain/receipt/fiscal'
import { createReceiptAlias } from '../../domain/receipt/matcher'
import { receiptFingerprint } from '../../domain/receipt/parser'
import type { NormalizedReceipt, ReceiptItem } from '../../domain/receipt/types'
import { exportPlanningBackup, inspectPlanningBackup, restorePlanningBackup } from '../backup/planningBackup'
import { MoreFoodDatabase } from '../catalogue/repository'
import { PlanningRepository } from './repository'
import { ReceiptRepository } from './receiptRepository'
import {RECEIPT_SCHEMA} from './receiptRecords'
import { PLANNING_SCHEMA, type PlanningSettingsRecord } from './types'
import type {NutritionProfile} from '../../domain/nutrition/targets'
import {RecipeRepository} from '../recipes/repository'
import {type RecipeOrigin,STARTER_RECIPE_REVISION,STARTER_RECIPE_SOURCE_URL,STARTER_RECIPE_LICENSE,STARTER_RECIPE_ATTRIBUTION} from '../../domain/recipes'

const timestamp = '2026-12-28T13:00:00.000Z'
const date = '2026-12-28'
const profile:NutritionProfile={sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true}
const manualTargets={kcal:2000,proteinG:100,fatG:50,carbsG:250}
const historicalSettings:PlanningSettingsRecord={id:'planning',shoppingWeekdays:[1,3],horizonDays:14,nutritionGoals:{mode:'manual',targets:manualTargets}}
const origin:RecipeOrigin={kind:'starter',sourceId:'unitools:spaghetti-carbonara',revision:STARTER_RECIPE_REVISION,sourceUrl:STARTER_RECIPE_SOURCE_URL,
  license:STARTER_RECIPE_LICENSE,attribution:STARTER_RECIPE_ATTRIBUTION,originNutrition:{kcal:500,proteinG:null,fatG:0,carbsG:10,estimated:true}}
async function saveAttributedRecipe(db:MoreFoodDatabase,pinned=true){
  return new RecipeRepository(db,()=>timestamp).save({id:'origin-recipe',title:'Адаптированное блюдо',servings:2,recipeOrigin:origin,
    items:[{id:'origin-row',ingredientId:'fruit',...(pinned?{productId:'apple'}:{}),inputAmount:'100',inputUnit:'g'}]})
}
const databases: Dexie[] = []

function database(name = 'receipt-test-' + crypto.randomUUID()) {
  const db = new MoreFoodDatabase(name)
  databases.push(db)
  return db
}

afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close()
    await db.delete()
  }
})

function receipt(kind = 1): NormalizedReceipt {
  const fiscal = parseFiscalQr(`t=20261228T1205&s=1249.90&fn=9999078900001234&i=0015482&fp=1234567890&n=${kind}`)!
  const item = (id:string,rawName:string,quantity:number,unit:ReceiptItem['unit']): ReceiptItem => ({
    id,rawName,rawText:`${rawName} ${quantity} ${unit}`,gtin14:null,quantity,unit,
    priceMinor:100_000,lineTotalMinor:20_000,kind:'item',provenance:'ocr',
  })
  return {id:fiscalReceiptId(fiscal),fiscal,operation:fiscal.operation,merchant:'Учебный магазин',inn:null,
    date:fiscal.date,totalMinor:fiscal.totalMinor,items:[item('line-1','Учебное яблоко',.2,'kg'),item('line-2','Учебная груша',.3,'kg')],
    warnings:[],provenance:'ocr'}
}

const firstLine = {itemId:'line-1',productId:'apple',quantity:200_000,unit:'g'} as const
const secondLine = {itemId:'line-2',productId:'pear',quantity:300_000,unit:'g'} as const

async function setup(db = database()) {
  const ingredient = validateIngredient({id:'fruit',name:'Фрукт',aliases:[],baseUnit:'g',source:'manual'})
  const apple = validateProduct({id:'apple',ingredientId:ingredient.id,name:'Учебное яблоко',packageUnit:'g',purchaseMode:'loose',source:'manual'},ingredient,timestamp)
  const pear = validateProduct({id:'pear',ingredientId:ingredient.id,name:'Учебная груша',packageUnit:'g',purchaseMode:'loose',source:'manual'},ingredient,timestamp)
  await db.ingredients.add(ingredient)
  await db.products.bulkAdd([apple,pear])
  const planning = new PlanningRepository(db,() => timestamp,() => date)
  return {db,apple,planning,repository:new ReceiptRepository(planning)}
}

describe('local receipt purchase import', () => {
  it('commits selected lines, deduplicates racing partial retries and refuses to substitute a previous row', async () => {
    const {db,apple,repository} = await setup()
    const draft = receipt()
    const alias = createReceiptAlias(draft.items[0]!,draft,apple)!
    expect(await repository.import({receipt:draft,purchasedOn:date,lines:[{...firstLine,alias}]})).toEqual({added:['line-1'],alreadyImported:[]})
    const partial = {receipt:draft,purchasedOn:date,lines:[firstLine,secondLine]}
    const results = await Promise.all([repository.import(partial),repository.import(partial)])
    expect(results.map(result => result.added.length).sort()).toEqual([0,1])
    expect(results.map(result => result.alreadyImported.length).sort()).toEqual([1,2])
    const journal = await repository.importedLines(draft.id)
    expect(journal.map(row => row.itemId)).toEqual(['line-1','line-2'])
    expect(await repository.aliases()).toEqual([alias])
    expect(await db.stockLots.orderBy('productId').toArray()).toEqual([
      expect.objectContaining({productId:'apple',initialQty:200_000,remainingQty:200_000,purchasedOn:date}),
      expect.objectContaining({productId:'pear',initialQty:300_000,remainingQty:300_000,purchasedOn:date}),
    ])
    expect((await db.stockOperations.toArray()).map(operation => operation.kind)).toEqual(['purchase','purchase'])
    const different = {...draft,items:draft.items.map(item => item.id === 'line-1' ? {...item,rawName:'Переставленная строка'} : item)}
    await expect(repository.import({receipt:different,purchasedOn:date,lines:[firstLine]})).rejects.toThrow(/изменился исходный текст/)
    expect(await db.stockOperations.count()).toBe(2)
    expect(await db.mealPlans.count()).toBe(0)
  })

  it('cannot attach more positions to a prior fiscal receipt with changed date or sum',async()=>{
    const {db,repository}=await setup()
    const draft=receipt()
    await repository.import({receipt:draft,purchasedOn:date,lines:[firstLine]})
    const altered={...draft,fiscal:{...draft.fiscal!,totalMinor:1},totalMinor:1}
    await expect(repository.import({receipt:altered,purchasedOn:date,lines:[secondLine]})).rejects.toThrow(/Фискальные реквизиты/)
    expect(await db.receiptImports.count()).toBe(1);expect(await db.stockLots.count()).toBe(1)
    expect((await repository.importedLines(draft.id))[0]?.fiscal).toEqual(draft.fiscal)
  })
  it('rolls back purchases, stock, aliases and journal when a subsequent line is invalid', async () => {
    const {db,apple,repository} = await setup()
    const draft = receipt()
    const alias = createReceiptAlias(draft.items[0]!,draft,apple)!
    await expect(repository.import({receipt:draft,purchasedOn:date,lines:[{...firstLine,alias},{...secondLine,productId:'missing'}]})).rejects.toThrow(/Товар или единица/)
    for (const table of [db.stockOperations,db.stockLots,db.receiptAliases,db.receiptImports]) expect(await table.count()).toBe(0)
  })

  it('imports manually reviewed OCR without a fiscal QR and deduplicates the same local fingerprint', async () => {
    const {db,repository} = await setup()
    const id = receiptFingerprint('Учебное яблоко  0,2 кг\nУчебная груша 0,3 кг')
    const draft: NormalizedReceipt = {...receipt(),id,fiscal:null,operation:'unknown'}
    const input = {receipt:draft,purchasedOn:date,lines:[firstLine],acceptUnknownSale:true}
    expect(await repository.import(input)).toEqual({added:['line-1'],alreadyImported:[]})
    const sameId = receiptFingerprint('учебное яблоко 0,2 кг Учебная груша 0,3 кг')
    expect(await repository.import({...input,receipt:{...draft,id:sameId}})).toEqual({added:[],alreadyImported:['line-1']})
    expect(await db.stockLots.count()).toBe(1)
  })

  it('tracks original line identity separately from its manual review', async () => {
    const {db,repository} = await setup()
    const draft = receipt()
    const original = draft.items[0]!
    const reviewed = {...draft,items:[{...original,rawName:'Уточнённое название',priceMinor:900}]}
    await repository.import({receipt:reviewed,purchasedOn:date,lines:[{...firstLine,sourceItem:original}]})
    expect((await repository.importedLines(draft.id))[0]?.priceMinor).toBe(900)
    expect(await repository.import({receipt:draft,purchasedOn:date,lines:[firstLine]})).toEqual({added:[],alreadyImported:['line-1']})
    const reordered = {...draft,items:[{...original,quantity:.99}]}
    await expect(repository.import({receipt:reordered,purchasedOn:date,lines:[firstLine]})).rejects.toThrow(/изменился исходный текст/)
    expect(await db.stockLots.count()).toBe(1)
  })

  it('detects reordering even when the changed ordinal is absent from the selected rows', async () => {
    const {db,repository} = await setup()
    const draft = receipt()
    await repository.import({receipt:draft,purchasedOn:date,lines:[firstLine]})
    const [apple,pear] = draft.items
    const reordered = [{...pear!,id:apple!.id},{...apple!,id:pear!.id}]
    await expect(repository.import({receipt:{...draft,items:reordered},purchasedOn:date,
      lines:[{...firstLine,itemId:'line-2'}],sourceItems:reordered})).rejects.toThrow(/изменился исходный текст или порядок строк/)
    expect(await db.stockLots.count()).toBe(1)
    expect(await db.receiptImports.count()).toBe(1)
  })

  it('requires the earlier originals for a manual partial import, even when reviewed fields changed', async () => {
    const {db,repository} = await setup()
    const draft: NormalizedReceipt = {...receipt(),id:receiptFingerprint('Две ручные позиции'),fiscal:null,operation:'unknown',provenance:'manual'}
    const [apple,pear] = draft.items
    const reviewed = {...draft,items:[{...apple!,rawName:'Исправленное яблоко',priceMinor:1200},pear!]}
    await repository.import({receipt:reviewed,purchasedOn:date,lines:[firstLine],sourceItems:draft.items,acceptUnknownSale:true})
    const partial = {receipt:{...reviewed,items:[pear!]},purchasedOn:date,lines:[secondLine],acceptUnknownSale:true}
    await expect(repository.import(partial)).rejects.toThrow(/Проверьте полный чек/)
    expect(await db.stockLots.count()).toBe(1)
    expect(await repository.import({...partial,sourceItems:draft.items})).toEqual({added:['line-2'],alreadyImported:[]})
    expect(await db.stockLots.count()).toBe(2)
  })

  it('requires explicit confirmation for unknown operation and another source receipt on same date',async()=>{
    const {db,repository}=await setup()
    const first=receipt()
    await repository.import({receipt:first,purchasedOn:date,lines:[firstLine]})
    const other:NormalizedReceipt={...first,id:receiptFingerprint('another source'),fiscal:null,operation:'unknown'}
    await expect(repository.import({receipt:other,purchasedOn:date,lines:[firstLine]})).rejects.toThrow(/чек продажи/)
    await expect(repository.import({receipt:other,purchasedOn:date,lines:[firstLine],acceptUnknownSale:true})).rejects.toThrow(/покупка/)
    expect(await db.stockLots.count()).toBe(1)
    await repository.import({receipt:other,purchasedOn:date,lines:[firstLine],acceptUnknownSale:true,acceptPossibleOverlap:true})
    expect(await db.stockLots.count()).toBe(2)
    expect((await repository.importedLines(other.id))[0]?.provenance).toBe('ocr')
  })
  it('blocks returns and excluded rows and requires confirmation for a manual purchase on the same day', async () => {
    const {db,planning,repository} = await setup()
    const draft = receipt()
    await expect(repository.import({receipt:receipt(2),purchasedOn:date,lines:[firstLine]})).rejects.toThrow(/чек продажи/)
    const excluded = {...draft,items:[{...draft.items[0]!,kind:'excluded' as const}]}
    await expect(repository.import({receipt:excluded,purchasedOn:date,lines:[firstLine]})).rejects.toThrow(/нельзя добавить/)
    await planning.addExistingStock({key:'existing',productId:'pear',quantity:100_000,unit:'g',purchasedOn:date})
    await planning.purchase({key:'manual',productId:'apple',quantity:200_000,unit:'g',purchasedOn:date})
    expect(await repository.possibleOverlaps(date,['apple','pear'])).toEqual(['apple'])
    const input = {receipt:draft,purchasedOn:date,lines:[firstLine,secondLine]}
    await expect(repository.import(input)).rejects.toThrow(/уже есть ручная покупка/)
    expect(await db.receiptImports.count()).toBe(0)
    expect(await repository.import({...input,acceptPossibleOverlap:true})).toMatchObject({added:['line-1','line-2']})
    expect(await db.stockLots.count()).toBe(4)
  })

  it('round-trips receipt journal, aliases, norms and recipe origin and rolls back invalid restores', async () => {
    const {db,apple,planning,repository} = await setup()
    const draft = receipt()
    const alias = createReceiptAlias(draft.items[0]!,draft,apple)!
    const input = {receipt:draft,purchasedOn:date,lines:[{...firstLine,alias}]}
    await repository.import(input)
    await planning.applyNutritionProfile(profile)
    await Promise.all([planning.saveManualNutritionTargets(manualTargets),planning.saveSettings([2,4],21)])
    const settings=await planning.settings()
    expect(settings).toMatchObject({shoppingWeekdays:[2,4],horizonDays:21,nutritionGoals:{mode:'manual',profile,targets:manualTargets}})
    const adapted=await saveAttributedRecipe(db,false)
    await planning.scheduleCooking({id:'optional-adapted-cook',recipe:adapted,date,cookServings:2,eatServings:1})
    await planning.markCooked('optional-adapted-cook',date)
    expect(await db.stockOperations.count()).toBe(1)
    expect((await db.stockLots.toArray())[0]?.remainingQty).toBe(firstLine.quantity)
    const text = await exportPlanningBackup(db,timestamp)
    const preview = inspectPlanningBackup(text)
    expect(preview.sourceVersion).toBe(18)
    expect(preview.data.settings).toEqual([settings])
    expect(preview.data.recipes.find(r=>r.sourceKind!=='restaurant')?.recipeOrigin).toEqual(origin)
    expect(preview.data.mealPlans).toMatchObject([{id:'optional-adapted-cook',status:'cooked'}])
    expect(preview.data.mealPlans[0]?.snapshot.items[0]).not.toHaveProperty('productId')
    expect(preview.data.cookedBatches).toMatchObject([{id:'optional-adapted-cook',producedServings:2,remainingServings:1}])
    expect(preview.data.stockOperations).toHaveLength(1)
    const storedLine = preview.data.receiptImports[0]!
    expect(storedLine).toMatchObject({receiptId:draft.id,itemId:'line-1',priceMinor:100_000,lineTotalMinor:20_000})
    expect(preview.data.stockOperations.some(operation => operation.id === storedLine.lotId)).toBe(true)
    const oldName='actual-v4-'+crypto.randomUUID(),older=new Dexie(oldName)
    older.version(4).stores({ingredients:'id,nameNormalized,*aliases',products:'id,ingredientId,&gtin14,photoId',photos:'id',
      catalogueMeta:'key',recipes:'id,title',recipeItems:'id,recipeId,ingredientId,productId',...PLANNING_SCHEMA,...RECEIPT_SCHEMA})
    // v4 had recipe attribution on the editable recipe, not on its prior
    // frozen cooking snapshots. Never manufacture historical provenance.
    const legacyShape=JSON.parse(text)
    for(const table of ['mealPlans','cookedBatches'])for(const row of legacyShape.tables[table])delete row.snapshot.recipeOrigin
    const raw4=legacyShape.tables
    for(const table of older.tables)await table.bulkAdd(raw4[table.name])
    older.close()
    const migrated=database(oldName)
    expect(inspectPlanningBackup(await exportPlanningBackup(migrated,timestamp)).data).toEqual(inspectPlanningBackup(JSON.stringify(legacyShape)).data)
    const target = database()
    await restorePlanningBackup(target,text)
    const restoredPlanning=new PlanningRepository(target,() => timestamp,() => date)
    expect(await restoredPlanning.settings()).toEqual(settings)
    expect((await new RecipeRepository(target).get('origin-recipe'))?.recipeOrigin).toEqual(origin)
    expect(await restoredPlanning.batches()).toEqual(preview.data.cookedBatches)
    expect(await restoredPlanning.stock()).toEqual(preview.data.stockLots)
    const restored = new ReceiptRepository(restoredPlanning)
    expect(await restored.aliases()).toEqual([alias])
    expect(await restored.import(input)).toEqual({added:[],alreadyImported:['line-1']})
    expect(await exportPlanningBackup(target,timestamp)).toBe(text)
    const legacy4=structuredClone(legacyShape)
    for(const row of legacy4.tables.mealPlans)delete row.actualTime
    legacy4.schemaVersion=4;delete legacy4.localePreference;delete legacy4.tables.notifications;delete legacy4.tables.notificationSettings;delete legacy4.tables.cookingSeries
    delete legacy4.tables.venues;delete legacy4.tables.menuImports;delete legacy4.tables.shareTransfers
    await restorePlanningBackup(target,JSON.stringify(legacy4))
    expect(inspectPlanningBackup(await exportPlanningBackup(target,timestamp)).data).toEqual(inspectPlanningBackup(JSON.stringify(legacy4)).data)
    expect(inspectPlanningBackup(JSON.stringify(legacy4)).sourceVersion).toBe(4)
    expect((await restoredPlanning.batches())[0]?.snapshot.recipeOrigin).toBeUndefined()
    await restorePlanningBackup(target,text)
    expect(await exportPlanningBackup(target,timestamp)).toBe(text)
    const tampered = JSON.parse(text)
    tampered.tables.receiptImports = []
    await expect(restorePlanningBackup(target,JSON.stringify(tampered))).rejects.toThrow(/журнала импорта/)
    expect(await exportPlanningBackup(target,timestamp)).toBe(text)
    const invalidGoals=JSON.parse(text)
    invalidGoals.tables.settings[0].nutritionGoals.mode='auto'
    await expect(restorePlanningBackup(target,JSON.stringify(invalidGoals))).rejects.toThrow()
    expect(await exportPlanningBackup(target,timestamp)).toBe(text)
    const invalidOrigin=JSON.parse(text)
    invalidOrigin.tables.recipes[0].recipeOrigin.license='MIT'
    await expect(restorePlanningBackup(target,JSON.stringify(invalidOrigin))).rejects.toThrow(/источник рецепта/)
    expect(await exportPlanningBackup(target,timestamp)).toBe(text)
    // Fail inside the actual replacement transaction, after previous records
    // were cleared and settings inserted. Rollback must retain both domains.
    await restoredPlanning.saveManualNutritionTargets({kcal:1800,proteinG:90,fatG:50,carbsG:220})
    await target.recipes.update('origin-recipe',{title:'Личная адаптация перед восстановлением'})
    const beforeFailure=await exportPlanningBackup(target,timestamp)
    const fail=()=>{throw new Error('synthetic receipt write fault')}
    target.receiptImports.hook('creating',fail)
    try{await expect(restorePlanningBackup(target,text)).rejects.toThrow('synthetic receipt write fault')}
    finally{target.receiptImports.hook('creating').unsubscribe(fail)}
    expect(await exportPlanningBackup(target,timestamp)).toBe(beforeFailure)
  })

  it('opens a v3 database with saved norms and restores its legacy v3 backup', async () => {
    const name = 'receipt-migration-' + crypto.randomUUID()
    const older = new Dexie(name)
    databases.push(older)
    older.version(3).stores({ingredients:'id,nameNormalized,*aliases',products:'id,ingredientId,&gtin14,photoId',photos:'id',
      catalogueMeta:'key',recipes:'id,title',recipeItems:'id,recipeId,ingredientId,productId',...PLANNING_SCHEMA})
    await older.table('catalogueMeta').put({key:'seed:v1',value:'complete'})
    await older.table('settings').put(historicalSettings)
    older.close()
    const {db,planning} = await setup(database(name))
    expect(await db.catalogueMeta.get('seed:v1')).toEqual({key:'seed:v1',value:'complete'})
    expect(await db.receiptImports.count()).toBe(0)
    expect(await planning.settings()).toEqual(historicalSettings)
    await planning.purchase({key:'manual',productId:'apple',quantity:200_000,unit:'g',purchasedOn:date})
    await saveAttributedRecipe(db)
    const historical = JSON.parse(await exportPlanningBackup(db,timestamp))
    historical.schemaVersion=3;delete historical.localePreference;delete historical.tables.notifications;delete historical.tables.notificationSettings
    delete historical.tables.receiptImports
    delete historical.tables.receiptAliases
    delete historical.tables.venues;delete historical.tables.menuImports;delete historical.tables.shareTransfers
    delete historical.tables.cookingSeries
    const target = database()
    await restorePlanningBackup(target,JSON.stringify(historical))
    expect(await target.stockLots.count()).toBe(1)
    expect(await new PlanningRepository(target).settings()).toEqual(historicalSettings)
    expect((await new RecipeRepository(target).get('origin-recipe'))?.recipeOrigin).toEqual(origin)
    expect(await target.receiptImports.count()).toBe(0)
    expect(await target.receiptAliases.count()).toBe(0)
  })
})

it('physically migrates v5 receipts, norms, attributed recipes and venues to v6; restores QR transfers atomically without invented historical attribution',async()=>{
  const {db,apple,planning,repository}=await setup()
  const {VenueRepository,RestaurantRecipeRepository,hashMenuRawText}=await import('../venues/repository')
  const {ShareRepository}=await import('../sharing/repository')
  const draft=receipt(),alias=createReceiptAlias(draft.items[0]!,draft,apple)!
  await repository.import({receipt:draft,purchasedOn:date,lines:[{...firstLine,alias}]})
  await planning.applyNutritionProfile(profile)
  const adapted=await saveAttributedRecipe(db,false)
  const venueRepo=new VenueRepository(db,()=>timestamp),restaurantRepo=new RestaurantRecipeRepository(db,()=>timestamp)
  await venueRepo.save({id:'venue-q',name:'Учебное кафе',kind:'cafe',source:'manual',favorite:false,lat:0,lng:0})
  const dish={id:'restaurant-q',sourceKind:'restaurant' as const,venueId:'venue-q',title:'Боул',servings:1 as const,compositionReviewed:false,items:[],menuNutrition:{basis:'perServing' as const,source:'printed' as const,kcal:220,proteinG:10,fatG:null,carbsG:20}}
  const rawText='Боул 220 ккал'
  await restaurantRepo.commitImport({id:'menu-q',venueId:'venue-q',requestKey:'key-q',method:'chatgpt',sourceHash:await hashMenuRawText(rawText),rawText,selections:[{draft:dish,action:'create'}]})
  const saved=(await restaurantRepo.get(dish.id))!
  await planning.scheduleRestaurantEating({id:'restaurant-eat',recipeId:saved.id,expectedUpdatedAt:saved.updatedAt,date,servings:1,actualDate:date})
  const source=new ShareRepository(db,()=>timestamp,()=>date)
  await expect(source.prepare({kind:'recipe',recipeId:saved.id})).rejects.toThrow(/Ресторанные/)
  expect(await db.shareTransfers.count()).toBe(0)
  const historical=JSON.parse(await exportPlanningBackup(db,timestamp));historical.schemaVersion=5;delete historical.localePreference;delete historical.tables.notifications;delete historical.tables.notificationSettings;delete historical.tables.shareTransfers;delete historical.tables.cookingSeries
  const before=inspectPlanningBackup(JSON.stringify(historical)).data
  expect(before.shareTransfers).toEqual([])
  const oldName='actual-v5-sharing-'+crypto.randomUUID(),older=new Dexie(oldName)
  older.version(5).stores({ingredients:'id,nameNormalized,*aliases',products:'id,ingredientId,&gtin14,photoId',photos:'id',catalogueMeta:'key',
    recipes:'id,title,sourceKind,venueId',recipeItems:'id,recipeId,ingredientId,productId',...PLANNING_SCHEMA,...RECEIPT_SCHEMA,
    venues:'id,kind,nameNormalized,&[source+sourceId]',menuImports:'id,venueId,&[venueId+requestKey],sourceHash'})
  await older.open()
  try{await older.transaction('rw',older.tables,async()=>{for(const table of older.tables)await table.bulkAdd(historical.tables[table.name])})}finally{older.close()}
  const migrated=database(oldName);await migrated.open();expect(migrated.verno).toBe(8)
  expect(inspectPlanningBackup(await exportPlanningBackup(migrated,timestamp)).data).toEqual(before)
  const target=database();await restorePlanningBackup(target,JSON.stringify(historical))
  expect(inspectPlanningBackup(await exportPlanningBackup(target,timestamp)).data).toEqual(before)
  const receiver=new ShareRepository(target,()=>timestamp,()=>date)
  const recipeCode=await source.prepare({kind:'recipe',recipeId:adapted.id})
  expect(recipeCode.envelope.kind).toBe('recipe')
  if(recipeCode.envelope.kind!=='recipe')throw Error()
  expect(recipeCode.envelope.payload.recipe.recipeOrigin).toEqual(origin)
  const copied=await receiver.import(recipeCode.envelope),recipeId=copied.record.resultIds[0]!
  expect((await new RecipeRepository(target).get(recipeId))?.recipeOrigin).toEqual(origin)
  await planning.scheduleCooking({id:'prepared-home',recipe:adapted,date,cookServings:4,eatServings:0})
  await planning.markCooked('prepared-home',date)
  const cooked=await source.prepare({kind:'cooked_batch',lots:[{batchId:'prepared-home',portions:2}]})
  expect(cooked.envelope.kind).toBe('cooked_batch')
  if(cooked.envelope.kind!=='cooked_batch')throw Error()
  expect(cooked.envelope.payload.lots[0]?.snapshot.recipeOrigin).toEqual(origin)
  const received=await receiver.import(cooked.envelope),batchId=received.record.resultIds[0]!
  expect(await target.cookedBatches.get(batchId)).toMatchObject({sharedFrom:cooked.id,remainingServings:2,snapshot:{recipeOrigin:origin}})
  expect(await target.mealPlans.count()).toBe(1) // only prior restaurant event
  expect(await target.stockOperations.count()).toBe(1) // only prior receipt
  await source.commitOutgoing(cooked.id)
  // Build an actual v6 backup containing receipt/MAP/QR and verify the additive
  // v7 migration preserves every historical row without creating a rule.
  const legacy6=JSON.parse(await exportPlanningBackup(target,timestamp));legacy6.schemaVersion=6;delete legacy6.localePreference;delete legacy6.tables.notifications;delete legacy6.tables.notificationSettings;delete legacy6.tables.cookingSeries
  const from6=database();await restorePlanningBackup(from6,JSON.stringify(legacy6))
  expect(await from6.cookingSeries.count()).toBe(0)
  expect(inspectPlanningBackup(await exportPlanningBackup(from6,timestamp)).data).toEqual(inspectPlanningBackup(JSON.stringify(legacy6)).data)
  const historical6Name='actual-v6-recurrence-'+crypto.randomUUID(),older6=new Dexie(historical6Name)
  const {SHARING_SCHEMA}=await import('../sharing/records')
  older6.version(6).stores({ingredients:'id,nameNormalized,*aliases',products:'id,ingredientId,&gtin14,photoId',photos:'id',catalogueMeta:'key',
    recipes:'id,title,sourceKind,venueId',recipeItems:'id,recipeId,ingredientId,productId',...PLANNING_SCHEMA,...RECEIPT_SCHEMA,...SHARING_SCHEMA,
    venues:'id,kind,nameNormalized,&[source+sourceId]',menuImports:'id,venueId,&[venueId+requestKey],sourceHash'})
  await older6.open()
  try{await older6.transaction('rw',older6.tables,async()=>{for(const table of older6.tables)await table.bulkAdd(legacy6.tables[table.name])})}finally{older6.close()}
  const migrated6=database(historical6Name);await migrated6.open();expect(migrated6.verno).toBe(8)
  expect(inspectPlanningBackup(await exportPlanningBackup(migrated6,timestamp)).data).toEqual(inspectPlanningBackup(JSON.stringify(legacy6)).data)
  expect(()=>inspectPlanningBackup(JSON.stringify({...legacy6,tables:{...legacy6.tables,cookingSeries:[]}}))).toThrow()
  // A new rule based on the attributed recipe received via QR freezes its
  // origin, while projection never changes past meal/receipt/sharing records.
  const targetPlanning=new PlanningRepository(target,()=>timestamp,()=>date)
  const copiedRecipe=(await new RecipeRepository(target).get(recipeId))!
  const rule=await targetPlanning.createCookingSeries({id:'shared-weekly',recipe:copiedRecipe,start:date,days:[1,2,3,4,5,6,7],cookServings:1,eatServings:1})
  expect(rule.snapshot.recipeOrigin).toEqual(origin)
  expect((await targetPlanning.calendarMeals(date,date)).some(row=>row.recurrence?.seriesId===rule.id)).toBe(true)
  expect(await target.mealPlans.count()).toBe(1);expect(await target.stockOperations.count()).toBe(1)
  const text=await exportPlanningBackup(target,timestamp),restored=database();await restorePlanningBackup(restored,text)
  expect(await restored.cookingSeries.get(rule.id)).toEqual(rule)
  expect(await exportPlanningBackup(restored,timestamp)).toBe(text)
  expect((await new ShareRepository(restored).import(cooked.envelope)).alreadyImported).toBe(true)
  const damaged=JSON.parse(text);damaged.tables.shareTransfers.find((row:{id:string})=>row.id===cooked.id).envelope.payload.lots[0].snapshot.recipeOrigin.license='MIT'
  await expect(restorePlanningBackup(restored,JSON.stringify(damaged))).rejects.toThrow()
  expect(await exportPlanningBackup(restored,timestamp)).toBe(text)
  const different=JSON.parse(text);different.tables.settings[0].nutritionGoals.targets.kcal=1
  await expect(restorePlanningBackup(restored,JSON.stringify(different))).rejects.toThrow()
  const fail=()=>{throw Error('v6 simulated transfer restore failure')};restored.shareTransfers.hook('creating',fail)
  try{await expect(restorePlanningBackup(restored,text)).rejects.toThrow('v6 simulated transfer restore failure')}finally{restored.shareTransfers.hook('creating').unsubscribe(fail)}
  expect(await exportPlanningBackup(restored,timestamp)).toBe(text)
  expect(await restored.receiptImports.count()).toBe(1);expect(await restored.venues.count()).toBe(1);expect(await restored.menuImports.count()).toBe(1)
  expect((await new PlanningRepository(restored).settings()).nutritionGoals?.profile).toEqual(profile)
  const forgedLegacy=structuredClone(historical);forgedLegacy.tables.shareTransfers=[]
  expect(()=>inspectPlanningBackup(JSON.stringify(forgedLegacy))).toThrow()
})
