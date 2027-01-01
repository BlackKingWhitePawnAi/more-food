import 'fake-indexeddb/auto'
import {afterEach,beforeEach,expect,it} from 'vitest'
import {CatalogueRepository,MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository} from './repository'
import {effectiveActualNutrition,canCorrectActualNutrition} from '../../domain/nutrition/actualCorrection'
import {exportPlanningBackup,inspectPlanningBackup,restorePlanningBackup} from '../backup/planningBackup'

const now='2027-01-02T12:00:00.000Z',date='2027-01-01'
let db:MoreFoodDatabase,repo:PlanningRepository,cat:CatalogueRepository
beforeEach(async()=>{
  db=new MoreFoodDatabase('nutrition-correction-'+crypto.randomUUID());repo=new PlanningRepository(db,()=>now,()=>date);cat=new CatalogueRepository(db)
  await cat.saveIngredient({id:'i',name:'Молоко',aliases:[],baseUnit:'ml',source:'manual'})
  await cat.saveProduct({id:'p',ingredientId:'i',name:'Молоко',packageUnit:'ml',packageQty:900000,purchaseMode:'packaged',source:'manual',nutrition:{basis:'per100ml',kcal:null,proteinG:0,fatG:null,carbsG:null}})
})
afterEach(async()=>{await db.delete()})
async function updateSources(){
  await db.products.update('p',{nutrition:{basis:'per100ml',kcal:50,proteinG:3,fatG:null,carbsG:null}})
  await db.ingredients.update('i',{defaultNutrition:{basis:'per100ml',kcal:70,proteinG:4,fatG:2,carbsG:null}})
}
it('explicit immutable correction fills missing only, remains estimated for ingredient, repeated apply never writes again',async()=>{
  const original=await repo.recordProductEating({id:'eat',productId:'p',date,quantity:450000,unit:'ml'})
  await updateSources()
  const preview=(await repo.previewNutritionCorrection('eat'))!
  expect(preview.entries.map(e=>[e.nutrient,e.source,e.valuePer100])).toEqual([['kcal','product',50],['fatG','ingredient',2]])
  expect(preview.after.kcal.known).toBe(225);expect(preview.after.proteinG).toEqual(original.snapshot.perServing.proteinG)
  expect(preview.after.fatG).toMatchObject({known:9,estimated:true});expect(preview.after.carbsG.status).toBe('unknown')
  expect(await db.mealPlans.get('eat')).toEqual(original)
  expect(await repo.applyNutritionCorrection('eat',preview)).toBe(true)
  const corrected=(await db.mealPlans.get('eat'))!
  expect(corrected.snapshot).toEqual(original.snapshot)
  expect(effectiveActualNutrition(corrected)).toEqual(preview.after)
  expect(corrected.actualNutritionCorrection?.entries.every(e=>e.at===now)).toBe(true)
  expect(await repo.applyNutritionCorrection('eat',preview)).toBe(false)
  expect(await db.mealPlans.get('eat')).toEqual(corrected)
  expect(await repo.stock()).toEqual([]);expect(await repo.operations()).toEqual([]);expect(await repo.batches()).toEqual([])
  expect(canCorrectActualNutrition(corrected)).toBe(true)
  await db.products.update('p',{nutrition:{basis:'per100ml',kcal:90,proteinG:5,fatG:7,carbsG:0}})
  const second=(await repo.previewNutritionCorrection('eat'))!
  expect(second.entries.map(e=>e.nutrient)).toEqual(['carbsG']);expect(second.after.kcal.known).toBe(225)
  await repo.applyNutritionCorrection('eat',second)
  const both=(await db.mealPlans.get('eat'))!
  expect(effectiveActualNutrition(both).carbsG).toMatchObject({known:0,status:'complete'})
  expect(canCorrectActualNutrition(both)).toBe(false)
})
it('stale preview cannot write and current density must never reinterpret actual ml as g',async()=>{
  const original=await repo.recordProductEating({id:'eat',productId:'p',date,quantity:450000,unit:'ml'})
  await updateSources();const preview=(await repo.previewNutritionCorrection('eat'))!
  await db.products.update('p',{nutrition:{basis:'per100g',kcal:55,proteinG:3,fatG:2,carbsG:4}})
  await db.ingredients.update('i',{densityGPerMl:1.1,defaultNutrition:{basis:'per100g',kcal:50,proteinG:3,fatG:2,carbsG:4}})
  await expect(repo.applyNutritionCorrection('eat',preview)).rejects.toThrow(/изменились/)
  expect((await repo.previewNutritionCorrection('eat'))?.entries).toEqual([])
  expect(await db.mealPlans.get('eat')).toEqual(original)
})
it('v8 strict backup preserves correction audit independent of mutable catalogue; old v7 excludes new field',async()=>{
  await repo.recordProductEating({id:'eat',productId:'p',date,quantity:450000,unit:'ml'})
  const legacy=JSON.parse(await exportPlanningBackup(db,now));legacy.schemaVersion=7;delete legacy.localePreference;delete legacy.tables.notifications;delete legacy.tables.notificationSettings
  expect(inspectPlanningBackup(JSON.stringify(legacy)).data.mealPlans[0]).not.toHaveProperty('actualNutritionCorrection')
  await updateSources();await repo.applyNutritionCorrection('eat',(await repo.previewNutritionCorrection('eat'))!)
  const corrected=(await db.mealPlans.get('eat'))!
  await db.products.update('p',{nutrition:undefined});await db.ingredients.update('i',{defaultNutrition:undefined})
  const text=await exportPlanningBackup(db,now),raw=JSON.parse(text)
  expect(raw.schemaVersion).toBe(18);expect(inspectPlanningBackup(text).data.mealPlans[0]).toEqual(corrected)
  await db.mealPlans.clear();await restorePlanningBackup(db,text);expect(await db.mealPlans.get('eat')).toEqual(corrected)
  for(const mutate of [
    (v:typeof raw)=>{v.schemaVersion=7;delete v.localePreference;delete v.tables.notifications;delete v.tables.notificationSettings},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.context.quantity=451000},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.entries[0].basis='per100g'},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.entries[0].nutrient='proteinG'},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.entries.push(v.tables.mealPlans[0].actualNutritionCorrection.entries[0])},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.entries[0].valuePer100=-1},
    (v:typeof raw)=>{v.tables.mealPlans[0].actualNutritionCorrection.entries[0].at='yesterday'},
  ]){const bad=structuredClone(raw);mutate(bad);await expect(restorePlanningBackup(db,JSON.stringify(bad))).rejects.toThrow();expect(await db.mealPlans.get('eat')).toEqual(corrected)}
})

it('direct stock correction affects actual analytics only, not planned frozen intent or lot journal',async()=>{
  await repo.purchase({key:'buy',productId:'p',quantity:900000,unit:'ml',purchasedOn:date})
  await repo.scheduleDirectEating({id:'stock-eat',lotId:'purchase:buy',date,quantity:450000,unit:'ml'})
  await repo.markCooked('stock-eat',date)
  const original=(await db.mealPlans.get('stock-eat'))!,stock=await repo.stock(),operations=await repo.operations()
  await updateSources()
  const preview=(await repo.previewNutritionCorrection('stock-eat'))!
  await repo.applyNutritionCorrection('stock-eat',preview)
  const corrected=(await db.mealPlans.get('stock-eat'))!
  expect(corrected.snapshot).toEqual(original.snapshot)
  expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(operations)
  const {buildNutritionAnalytics}=await import('../../domain/analytics')
  const analytics=buildNutritionAnalytics([corrected],date,date)
  expect(analytics.summary.actual.totals.kcal).toMatchObject({known:225,status:'complete'})
  expect(analytics.summary.planned.totals.kcal.status).toBe('unknown')
  expect(analytics.summary.actual.totals.proteinG.known).toBe(0)
  expect(analytics.summary.actual.totals.fatG.estimated).toBe(true)
  const text=await exportPlanningBackup(db,now)
  expect(inspectPlanningBackup(text).data.mealPlans[0]).toEqual(corrected)
})

it('offers all compatible direct facts for an edited SKU; only explicit atomic correction fills wholly unknown values',async()=>{
  await db.products.update('p',{nutrition:{basis:'per100g',kcal:30,proteinG:0,fatG:0,carbsG:7.5}})
  await repo.purchase({key:'buy',productId:'p',quantity:900000,unit:'ml',purchasedOn:date})
  await repo.scheduleDirectEating({id:'stock-eat',lotId:'purchase:buy',date,quantity:450000,unit:'ml'})
  await repo.markCooked('stock-eat',date)
  await repo.scheduleDirectEating({id:'planned',lotId:'purchase:buy',date,quantity:450000,unit:'ml'})
  await repo.recordProductEating({id:'outside',productId:'p',date,quantity:200000,unit:'ml'})
  await db.products.update('p',{nutrition:{basis:'per100ml',kcal:30,proteinG:0,fatG:0,carbsG:7.5}})
  await repo.recordProductEating({id:'known',productId:'p',date,quantity:450000,unit:'ml'})
  await cat.saveProduct({id:'other',ingredientId:'i',name:'Другой напиток',source:'manual',purchaseMode:'packaged',packageUnit:'ml',packageQty:450000})
  await repo.recordProductEating({id:'other-fact',productId:'other',date,quantity:450000,unit:'ml'})
  const before=await repo.meals(),stock=await repo.stock(),operations=await repo.operations()
  const offered=await repo.previewProductNutritionCorrections('p')
  expect(offered.map(r=>r.mealId)).toEqual(['outside','stock-eat'])
  expect(offered[1]!.preview.after).toMatchObject({kcal:{known:135,status:'complete'},proteinG:{known:0,status:'complete'},fatG:{known:0,status:'complete'},carbsG:{known:33.75,status:'complete'}})
  expect(await repo.meals()).toEqual(before) // decline or close preview leaves all facts intact
  expect(await repo.applyProductNutritionCorrections('p',offered)).toBe(2)
  const after=await repo.meals()
  for(const original of before){
    const next=after.find(row=>row.id===original.id)!
    if(!offered.some(row=>row.mealId===original.id))expect(next).toEqual(original)
    else{
      expect(next).toEqual({...original,actualNutritionCorrection:next.actualNutritionCorrection})
      expect(effectiveActualNutrition(next)).toEqual(offered.find(row=>row.mealId===original.id)!.preview.after)
    }
  }
  expect(await repo.stock()).toEqual(stock);expect(await repo.operations()).toEqual(operations)
  expect(await repo.applyProductNutritionCorrections('p',offered)).toBe(0)
  expect(await repo.meals()).toEqual(after);expect(await repo.previewProductNutritionCorrections('p')).toEqual([])
  const text=await exportPlanningBackup(db,now),raw=JSON.parse(text)
  expect(raw.schemaVersion).toBe(18);expect(inspectPlanningBackup(text).data.mealPlans).toEqual(after)
  await db.mealPlans.clear();await restorePlanningBackup(db,text);expect(await repo.meals()).toEqual(after)
})

it('rejects a stale or duplicated batch without correcting any other event',async()=>{
  await repo.recordProductEating({id:'first',productId:'p',date,quantity:450000,unit:'ml'})
  await repo.recordProductEating({id:'second',productId:'p',date,quantity:200000,unit:'ml'})
  await updateSources()
  const offered=await repo.previewProductNutritionCorrections('p')
  // Both initially eligible, but the second was independently corrected using updated evidence.
  await db.products.update('p',{nutrition:{basis:'per100ml',kcal:90,proteinG:10,fatG:8,carbsG:9}})
  await repo.applyNutritionCorrection('second',(await repo.previewNutritionCorrection('second'))!)
  await updateSources()
  const before=await repo.meals()
  await expect(repo.applyProductNutritionCorrections('p',offered)).rejects.toThrow(/изменились/)
  expect(await repo.meals()).toEqual(before)
  await expect(repo.applyProductNutritionCorrections('p',[offered[0]!,offered[0]!])).rejects.toThrow(/Некорректный выбор/)
  expect(await repo.meals()).toEqual(before)
})
