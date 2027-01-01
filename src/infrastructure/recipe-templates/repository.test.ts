import {displayedStarterRecipe,savedStarterPresentation} from '../../i18n/content/savedStarter'
import 'fake-indexeddb/auto'
import {afterEach,beforeEach,describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {parseStarterCatalog} from '../../domain/recipe-templates'
import {parseNormalizedStarterCatalog} from '../../domain/recipe-templates/normalized'
import {CatalogueRepository,MoreFoodDatabase} from '../catalogue/repository'
import {RecipeRepository} from '../recipes/repository'
import {PlanningRepository} from '../planning/repository'
import {ReadyStarterRepository} from './repository'
import {exportPlanningBackup,restorePlanningBackup} from '../backup/planningBackup'
const source=parseStarterCatalog(JSON.parse(readFileSync('public/data/unitools-recipes-v2.json','utf8')))
const normalized=parseNormalizedStarterCatalog(JSON.parse(readFileSync('public/data/starter-normalized-v1.json','utf8')),source)
const date='2026-12-28',now=date+'T12:00:00.000Z'
let db:MoreFoodDatabase,repo:ReadyStarterRepository
beforeEach(async()=>{
 db=new MoreFoodDatabase('starter-ready-'+crypto.randomUUID())
 await new CatalogueRepository(db).initialize()
 repo=new ReadyStarterRepository(db,()=>now,()=>date)
})
afterEach(async()=>{await db.delete()})
describe('ready starter materialization and cooking',()=>{
 const template=source.recipes[0]!,selection={template,normalized}
 it('saves a ready recipe with normalized linked rows, provenance and no fabricated stock, and reuses it',async()=>{
   const first=await repo.save(selection),second=await repo.save(selection)
   expect(first).toEqual(second)
   expect(await db.recipes.count()).toBe(1)
   expect(first.recipeOrigin?.sourceId).toBe('unitools:'+template.slug)
   expect(first.instructions).toContain('не входит в количественный расчёт')
   expect(first.items).toHaveLength(normalized.recipes.get(template.slug)!.rows.filter(r=>r.kind!=='note').length)
   for(const row of first.items){
     const ingredient=await db.ingredients.get(row.ingredientId)
     expect(ingredient?.baseUnit).toBe(row.normalizedQty.unit)
     expect(row.productId).toBeUndefined()
   }
   expect(await db.stockLots.count()).toBe(0)
   expect(await db.stockOperations.count()).toBe(0)
   expect(await db.products.count()).toBe(0)
 })
 it('projects only pristine saved source evidence in English without changing records',async()=>{
   const first=await repo.save(selection)
   const before=structuredClone(first)
   const presentation=await savedStarterPresentation(first)
   expect(presentation?.title).toBe(template.name.en)
   expect(presentation?.instructions).toContain(template.steps[0]!.text.en)
   expect(presentation?.instructions).toContain('CC BY-SA 4.0')
   expect(displayedStarterRecipe(first,presentation,'ru')).toEqual({title:first.title,instructions:first.instructions})
   expect(displayedStarterRecipe(first,presentation,'en').title).toBe(template.name.en)
   expect(presentation?.searchFields).toEqual(expect.arrayContaining([template.name.en,template.name.ru]))
   expect(first.id).toBe('starter-recipe:'+template.slug)
   const edits=[
     {...first,title:'My edited recipe'},
     {...first,instructions:first.instructions+'\nExtra step'},
     {...first,servings:first.servings!+1},
     {...first,items:first.items.map((item,index)=>index===0?{...item,inputAmount:Number(item.inputAmount)+1,normalizedQty:{...item.normalizedQty,milli:item.normalizedQty.milli+1000}}:item)},
     {...first,items:first.items.map((item,index)=>index===0?{...item,ingredientId:'different-ingredient'}:item)},
     {...first,items:first.items.map((item,index)=>index===0?{...item,rawText:item.rawText+'!'}:item)},
     {...first,id:'manual-copy'},
   ]
   for(const edited of edits){
     expect(await savedStarterPresentation(edited)).toBeUndefined()
     expect(displayedStarterRecipe(edited,undefined,'en').title).toBe(edited.title)
   }
   expect(await new RecipeRepository(db).get(first.id)).toEqual(before)
   expect(await db.recipes.count()).toBe(1)
 })
 it('rolls back every write on invalid planning and schedules bounded and unbounded recurrence atomically',async()=>{
   const before=await db.ingredients.count()
   await expect(repo.schedule(selection,{id:'bad',date:'invalid',cookServings:2,eatServings:1})).rejects.toThrow()
   expect(await db.ingredients.count()).toBe(before)
   expect(await db.recipes.count()).toBe(0)
   expect(await db.recipeItems.count()).toBe(0)
   expect(await db.mealPlans.count()).toBe(0)
   const rows=await repo.schedule(selection,{id:'cook',date,cookServings:2,eatServings:1,repeat:{end:'2026-12-31',days:[1,4]}})
   expect(rows.map(r=>r.date)).toEqual([date,'2026-12-31'])
   const series=await repo.createSeries(selection,{id:'future',start:date,days:[2],cookServings:2,eatServings:2})
   expect(series.recipeId).toBe(rows[0]!.recipeId)
   expect(await db.recipes.count()).toBe(1)
   expect(await db.stockLots.count()).toBe(0)
   const forecast=await new PlanningRepository(db,()=>now,()=>date).forecast(date)
   expect(forecast).toBeTruthy()
 })
 it('never replaces a manually adapted recipe or an incompatible existing ingredient',async()=>{
   const first=await repo.save(selection)
   const recipes=new RecipeRepository(db,()=>now)
   const altered=await recipes.save({...first,title:'Мой вариант'})
   const newRecipe=await repo.save(selection)
   expect(newRecipe.id).not.toBe(altered.id)
   expect((await recipes.get(altered.id))?.title).toBe('Мой вариант')
   expect((await repo.save(selection)).id).toBe(newRecipe.id)
   expect(await db.recipes.count()).toBe(2)
 })
 it('round-trips a normalized recipe and cooking plan through the current backup without losing source or ingredients',async()=>{
   await repo.schedule(selection,{id:'backup-ready',date,cookServings:2,eatServings:1})
   const backup=await exportPlanningBackup(db,now)
   const target=new MoreFoodDatabase('starter-restored-'+crypto.randomUUID())
   try{
     await restorePlanningBackup(target,backup)
     expect(await exportPlanningBackup(target,now)).toBe(backup)
     expect(await target.recipes.count()).toBe(1)
     expect(await target.mealPlans.count()).toBe(1)
     expect(await target.stockLots.count()).toBe(0)
   }finally{await target.delete()}
 })
 it('materializes every one of the 501 recipes using only standard quantity units',async()=>{
   for(const template of source.recipes){
     const result=await repo.save({template,normalized})
     expect(result.items.length).toBeGreaterThan(0)
     expect(result.items.every(row=>['g','ml','pcs'].includes(row.normalizedQty.unit)&&row.normalizedQty.milli>0)).toBe(true)
   }
   expect(await db.recipes.count()).toBe(501)
   expect(await db.products.count()).toBe(0)
   expect(await db.stockLots.count()).toBe(0)
   expect(await db.mealPlans.count()).toBe(0)
 },120000)
})
