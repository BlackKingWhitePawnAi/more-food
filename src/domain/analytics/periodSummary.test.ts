import {reportPresentation} from '../../i18n/reportPresentation'
const {average:reportAverage,kcal:reportKcal,pluralWord}=reportPresentation('ru')
import {describe,expect,it} from 'vitest'
import {buildPeriodSummary,reportFilename} from './periodSummary'
import type {AnalyticsMeal} from './index'
import type {NutrientTotal} from '../nutrition'
const complete=(known:number,estimated=false):NutrientTotal=>({known,estimated,knownItems:1,missingItems:0,status:'complete'})
const unknown:NutrientTotal={known:0,estimated:false,knownItems:0,missingItems:1,status:'unknown'}
const partial:NutrientTotal={known:50,estimated:true,knownItems:1,missingItems:1,status:'partial'}
const meal=(id:string,date:string,kcal=complete(100),extra:Partial<AnalyticsMeal>={}):AnalyticsMeal=>({
 id,date,status:'cooked',recipeId:'recipe',cookServings:0,eatServings:1,snapshot:{servings:1,title:'Private meal',items:[],perServing:{kcal,proteinG:complete(5),fatG:complete(0),carbsG:complete(10)}},...extra
} as AnalyticsMeal)
describe('period summary aggregate',()=>{
 it('cuts off future, counts historical actual dates and combined events once, excludes planned/skipped/cook-only intake, retains zero and partial/unknown',()=>{
  const records=[meal('late','2026-12-27',complete(0),{actualDate:'2026-12-28',cookServings:4,eatServings:1}),
   meal('partial','2026-12-29',partial),meal('unknown','2026-12-30',unknown),
   meal('cook','2026-12-30',complete(900),{eatServings:0,cookServings:2}),
   meal('future','2026-12-31'),meal('planned','2026-12-30',complete(1000),{status:'planned'}),
   meal('skip','2026-12-30',complete(1000),{status:'skipped'}),meal('void','2026-12-30',complete(1000),{restaurant:{venueId:'v',creation:{date:'2026-12-30',servings:1,revision:'r'},voidedAt:'2026-12-30T10:00:00Z'}})]
  const before=JSON.stringify(records)
  const report=buildPeriodSummary(records,'week','2026-12-28','2027-01-03','2026-12-30')
  expect(report).toMatchObject({elapsedDays:3,recordedDays:3,completeDays:1,cookingCount:2,consumptionCount:3,through:'2026-12-30'})
  expect(report.days.map(d=>d.status)).toEqual(['complete','partial','partial','future','future','future','future'])
  expect(reportAverage(report,'kcal')).toBe('0 ккал')
  expect(reportAverage(report,'proteinG')).toBe('5 г')
  expect(report.averages.kcal.completeDays).toBe(1)
  expect(reportKcal(report.days[1]!)).toBe('≈ ≥ 50 ккал')
  expect(reportKcal(report.days[2]!)).toBe('Неизвестно')
  expect(JSON.stringify(report)).not.toContain('Private meal')
  expect(JSON.stringify(records)).toBe(before)
  expect(reportFilename(report)).toBe('more-food-week-2026-12-28.png')
 })
 it.each([['2024-02-29',29],['2025-02-28',28]])('handles full February ending %s', (end,count)=>{
  const report=buildPeriodSummary([],'month',end.slice(0,7)+'-01',end,'2026-12-30')
  expect(report.days).toHaveLength(count)
  expect(report.elapsedDays).toBe(count)
  expect(report.days.every(d=>d.status==='empty')).toBe(true)
  expect(reportAverage(report,'kcal')).toBe('Нет данных')
  expect(reportFilename(report)).toBe('more-food-month-'+end.slice(0,7)+'.png')
 })
 it('marks estimated complete average and does not include partially known kcal',()=>{
  const report=buildPeriodSummary([meal('1','2026-04-01',complete(200,true)),meal('2','2026-04-02',partial)],'month','2026-04-01','2026-04-30','2026-04-30')
  expect(reportAverage(report,'kcal')).toBe('≈ 200 ккал')
  expect(report.averages.kcal.completeDays).toBe(1)
 })
 it('uses confirmed historical nutrition correction instead of current catalogue',()=>{
  const date='2026-04-01',context={productId:'product',ingredientId:'ingredient',quantity:250000,unit:'ml' as const,actualDate:date}
  const row:AnalyticsMeal={id:'corrected',date,actualDate:date,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,
   snapshot:{title:'Private product',servings:1,items:[{productId:context.productId,ingredientId:context.ingredientId,normalizedQty:context.quantity,normalizedUnit:context.unit}],perServing:{kcal:unknown,proteinG:complete(0),fatG:complete(0),carbsG:complete(0)}},
   actualNutritionCorrection:{context,entries:[{nutrient:'kcal',source:'ingredient',sourceKind:'manual',basis:'per100ml',valuePer100:40,at:'2026-04-01T10:00:00.000Z'}]}}
  const report=buildPeriodSummary([row],'month','2026-04-01','2026-04-30',date)
  expect(reportAverage(report,'kcal')).toBe('≈ 100 ккал')
  expect(report.completeDays).toBe(1)
  expect(report.consumptionCount).toBe(1)
 })
 it('supports selected long and wholly future ranges without fabricating records',()=>{
  const report=buildPeriodSummary([meal('one','2024-02-29')],'custom','2023-12-01','2024-02-29','2024-03-01')
  expect(report).toMatchObject({elapsedDays:91,recordedDays:1,consumptionCount:1})
  expect(reportFilename(report)).toBe('more-food-custom-2023-12-01--2024-02-29.png')
  const future=buildPeriodSummary([],'custom','2024-03-02','2024-03-05','2024-03-01')
  expect(future.elapsedDays).toBe(0)
  expect(future.days.every(d=>d.status==='future')).toBe(true)
 })
 it('uses Russian plural rules',()=>expect([1,2,5,11,21].map(n=>pluralWord('consumption',n))).toEqual(['запись об употреблении','записи об употреблении','записей об употреблении','записей об употреблении','запись об употреблении']))
})
