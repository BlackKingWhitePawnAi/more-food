import 'fake-indexeddb/auto'
import {describe,it,expect,vi} from 'vitest'
import {MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository} from '../planning/repository'
import {RecipeRepository} from '../recipes/repository'
import {VenueRepository,RestaurantRecipeRepository,hashMenuRawText} from './repository'
import {exportPlanningBackup,restorePlanningBackup} from '../backup/planningBackup'
import {buildNutritionAnalytics} from '../../domain/analytics'
import type {RestaurantRecipeDraft} from '../../domain/venues'
const now='2026-12-27T09:00:00.000Z',date='2026-12-27'
describe('venue/import/event integration',()=>{
 it('repeat OSM identity is idempotent and metadata survives backup without overwriting edits or archive',async()=>{
  const db=new MoreFoodDatabase('venue-'+crypto.randomUUID()),target=new MoreFoodDatabase('venue-'+crypto.randomUUID())
  try{
   const venues=new VenueRepository(db,()=>now),draft={id:'original',name:'Магазин',kind:'grocery' as const,source:'osm' as const,sourceId:'node/123',sourceUrl:'https://www.openstreetmap.org/node/123',favorite:true,lat:56,lng:60,metadata:{brand:'Ёлочка',altNames:['Елка'],website:'https://example.com'}}
   await venues.save(draft);await venues.archive(draft.id)
   const before=await venues.get(draft.id)
   expect(await venues.save({...draft,id:'duplicate',name:'Новый',favorite:false})).toEqual(before)
   expect(await venues.list(true)).toEqual([before])
   const backup=await exportPlanningBackup(db,now);await restorePlanningBackup(target,backup)
   expect(await target.venues.get(draft.id)).toEqual(before)
   await expect(venues.save({...draft,metadata:{website:'javascript:alert(1)'}})).rejects.toThrow()
  }finally{await db.delete();await target.delete()}
 })

 it('transactional import, no home stock, frozen actual/void and strict backup',async()=>{
  const db=new MoreFoodDatabase('venue-'+crypto.randomUUID()),target=new MoreFoodDatabase('venue-'+crypto.randomUUID())
  try{
   const venues=new VenueRepository(db,()=>now),recipes=new RestaurantRecipeRepository(db,()=>now),planning=new PlanningRepository(db,()=>now,()=>date)
   await venues.save({id:'v',name:'Кафе',kind:'cafe',source:'manual',favorite:false,lat:0,lng:0})
   const draft:RestaurantRecipeDraft={id:'r',sourceKind:'restaurant',venueId:'v',title:'Блюдо',servings:1,compositionReviewed:false,items:[],menuNutrition:{basis:'perServing',source:'printed',kcal:200,proteinG:10,fatG:0,carbsG:null}}
   const request={id:'import',venueId:'v',requestKey:'key',method:'chatgpt' as const,sourceHash:'a'.repeat(64),selections:[{draft,action:'create' as const}]}
   const rawText='Проверенный источник, 100 г';
   await expect(recipes.commitImport({...request,rawText})).rejects.toThrow('Исходный текст меню изменился.')
   expect(await db.menuImports.count()).toBe(0);expect(await db.recipes.count()).toBe(0)
   const retained={...request,sourceHash:await hashMenuRawText(rawText),rawText}
   const [a,b]=await Promise.all([recipes.commitImport(retained),recipes.commitImport(retained)]);expect(a).toEqual(b);expect(a.rawText).toBe(rawText)
   expect(await db.menuImports.count()).toBe(1)
   expect(await new RecipeRepository(db).list()).toEqual([])
   const saved=(await recipes.get('r'))!,before=await planning.forecast(date)
   // Home recipe copy must not accept a restaurant ID, even when a client
   // presents its current timestamp and a fabricated home-shaped snapshot.
   const home=new RecipeRepository(db), fakeHome={id:saved.id,title:saved.title,servings:saved.servings,items:[],createdAt:saved.createdAt,updatedAt:saved.updatedAt}
   await expect(home.copy(fakeHome,{title:'Не домашняя копия',servings:1,items:[]})).rejects.toThrow(/Исходный рецепт изменился/)
   expect(await home.list()).toEqual([]);expect(await db.recipes.count()).toBe(1)
   const input={id:'eat',recipeId:'r',expectedUpdatedAt:saved.updatedAt,date,servings:.5}
   const row=await planning.scheduleRestaurantEating(input);expect(row.snapshot.perServing.kcal.known).toBe(200)
   expect(await planning.scheduleRestaurantEating(input)).toEqual(row)
   await recipes.save({...draft,title:'Изменённое',nutritionOverrides:{kcal:700}},saved.updatedAt)
   await planning.markCooked('eat',date);await planning.markCooked('eat',date)
   expect((await db.mealPlans.get('eat'))?.snapshot.title).toBe('Блюдо')
   expect(await planning.forecast(date)).toEqual(before)
   expect(await db.stockOperations.count()).toBe(0);expect(await db.cookedBatches.count()).toBe(0)
   const actual=buildNutritionAnalytics(await planning.meals(),date,date)
   expect(actual.summary.actual.totals.kcal.known).toBe(100);expect(actual.summary.actual.events).toBe(1)
   await planning.voidRestaurantConsumption('eat')
   const voided=buildNutritionAnalytics(await planning.meals(),date,date)
   expect(voided.summary.actual.events).toBe(0);expect(voided.summary.planned.events).toBe(0);expect(voided.groups.foods).toEqual([])
   const current=(await recipes.get('r'))!
   const timed={id:'timed-restaurant',recipeId:'r',expectedUpdatedAt:current.updatedAt,date,servings:1,actualDate:date,actualTime:'18:00'}
   const {journal}=await import('../diagnostics/journal'),diagnosticSpy=vi.spyOn(journal,'record')
   const timedRow=await (async()=>{try{const result=await planning.scheduleRestaurantEating(timed);const parent=diagnosticSpy.mock.calls.find(c=>c[1]==='scheduleRestaurantEating'&&c[2]==='success'),child=diagnosticSpy.mock.calls.find(c=>c[0]==='database'&&c[1]==='transaction'&&c[2]==='success');expect(child?.[5]).toMatchObject({context:{transaction:'committed'},trace:{traceId:parent?.[5]?.trace?.traceId,parentSpanId:parent?.[5]?.trace?.spanId}});expect(JSON.stringify(diagnosticSpy.mock.calls)).not.toContain('18:00');return result}finally{diagnosticSpy.mockRestore()}})()
   expect(timedRow.actualTime).toBe('18:00')
   expect(await planning.scheduleRestaurantEating(timed)).toEqual(timedRow)
   await expect(planning.scheduleRestaurantEating({...timed,actualTime:'19:00'})).rejects.toThrow(/Ключ/)
   await expect(planning.scheduleRestaurantEating({...timed,id:'fake-plan',actualDate:undefined})).rejects.toThrow(/употреблению/)
   await planning.voidRestaurantConsumption(timed.id)
   expect((await db.mealPlans.get(timed.id))?.actualTime).toBe('18:00')
   const series={id:'series',recipeId:'r',expectedUpdatedAt:current.updatedAt,date,end:'2026-12-31',days:[1,2] as const,servings:1}
   const repeated=await planning.scheduleRestaurantRepeat(series)
   expect(repeated.map(m=>m.date)).toEqual(['2026-12-28','2026-12-29'])
   expect(await planning.scheduleRestaurantRepeat(series)).toEqual(repeated)
   await expect(planning.scheduleRestaurantRepeat({...series,days:[1]})).rejects.toThrow()
   expect(await planning.forecast(date)).toEqual(before)
   const backup=await exportPlanningBackup(db,now);await restorePlanningBackup(target,backup)
   expect(await exportPlanningBackup(target,now)).toBe(backup)
   const invalid=JSON.parse(backup);invalid.tables.mealPlans[0].snapshot.perServing.kcal.known=999
   await expect(restorePlanningBackup(target,JSON.stringify(invalid))).rejects.toThrow()
   expect(await exportPlanningBackup(target,now)).toBe(backup)
  }finally{await db.delete();await target.delete()}
 })
})
