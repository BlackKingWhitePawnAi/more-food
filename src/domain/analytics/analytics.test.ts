import {describe,expect,it} from 'vitest'
import type {NutritionTotals,NutrientTotal} from '../nutrition'
import {buildNutritionAnalytics,dateSeries,presetPeriod,MAX_ANALYTICS_DAYS,type AnalyticsMeal} from './index'

const complete=(known:number,estimated=false):NutrientTotal=>({known,status:'complete',knownItems:1,missingItems:0,estimated})
const unknown=():NutrientTotal=>({known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false})
const partial=(known:number,estimated=false):NutrientTotal=>({known,status:'partial',knownItems:1,missingItems:1,estimated})
const nutrition=(kcal:number,protein=10,fat=5,carbs=20):NutritionTotals=>({kcal:complete(kcal),proteinG:complete(protein),fatG:complete(fat),carbsG:complete(carbs)})
type Overrides=Partial<Omit<AnalyticsMeal,'snapshot'|'directProduct'|'restaurant'|'recipeId'|'batchId'|'fromOutsideStock'>>&{title?:string;category?:AnalyticsMeal['snapshot']['category'];perServing?:NutritionTotals;recipeId?:string}
function recipe(id:string,date:string,overrides:Overrides={}):AnalyticsMeal{
 const {title='Замороженный рецепт',category,perServing=nutrition(100),recipeId='recipe',...rest}=overrides
 return {id,date,status:'planned',cookServings:0,eatServings:1,recipeId,batchId:'batch-'+id,snapshot:{title,category,servings:2,items:[],perServing},...rest}
}
function direct(id:string,date:string,status:AnalyticsMeal['status']='planned',actualDate?:string):AnalyticsMeal{
 return {id,date,status,actualDate,cookServings:0,eatServings:1,directProduct:{lotId:'lot',productId:'sku',ingredientId:'i',quantity:125000,unit:'g'},
   snapshot:{title:'Товар 125 г',servings:1,items:[],perServing:nutrition(125,6.25,2.5,12.5)}}
}
const d1='2026-12-28',d2='2026-12-29',d3='2026-12-30'
describe('historical eating intent versus confirmed intake',()=>{
 it('includes skipped intent, excludes cook-only, puts confirmed actual on its real date and never duplicates batch consumption',()=>{
  const meals=[
   recipe('pending',d1,{eatServings:2}),
   recipe('skipped',d1,{status:'skipped',eatServings:1}),
   recipe('late',d1,{status:'cooked',actualDate:d2,eatServings:1}),
   recipe('cook-only',d1,{status:'cooked',actualDate:d1,eatServings:0,cookServings:4}),
   recipe('dependent',d2,{status:'cooked',actualDate:d2,cookServings:0,eatServings:1}),
   recipe('previous-intent','2026-12-27',{status:'cooked',actualDate:d1,eatServings:1}),
   recipe('later-fact',d3,{status:'cooked',actualDate:'2026-12-31',eatServings:1}),
  ]
  const result=buildNutritionAnalytics(meals,d1,d3)
  expect(result.days.map(d=>[d.planned.events,d.actual.events,d.outstanding.events])).toEqual([[3,1,1],[1,2,0],[1,0,0]])
  expect(result.days.map(d=>d.planned.totals.kcal.known)).toEqual([400,100,100])
  expect(result.days.map(d=>d.actual.totals.kcal.known)).toEqual([100,200,0])
  expect(result.days[2]?.actual.totals.kcal.status).toBe('unknown')
  expect(result.summary.planned.totals.kcal.known).toBe(600)
  expect(result.summary.actual.totals.kcal.known).toBe(300)
  expect(result.summary.outstanding.totals.kcal.known).toBe(200)
  expect(result.summary.completion).toEqual({intended:5,confirmed:3,skipped:1,pending:1})
  expect(result.previous.planned.events).toBe(1);expect(result.previous.actual.events).toBe(0)
 })
 it('does not count unconfirmed legacy cooking or direct ready-portion intake as planned eating; keeps historical actuals',()=>{
  const meals=[
   recipe('legacy-future',d2,{cookServings:3,eatServings:3}),
   recipe('legacy-completed',d1,{cookServings:3,eatServings:2,status:'cooked',actualDate:d1}),
   recipe('quick-ready',d2,{status:'cooked',actualDate:d2,immediateBatchConsumption:true,eatServings:1}),
  ]
  const result=buildNutritionAnalytics(meals,d1,d2)
  expect(result.days.map(d=>[d.planned.events,d.actual.events,d.outstanding.events])).toEqual([[1,1,0],[0,1,0]])
  expect(result.summary.actual.totals.kcal.known).toBe(300)
  expect(result.summary.planned.totals.kcal.known).toBe(200)
  expect(result.summary.completion).toEqual({intended:1,confirmed:1,skipped:0,pending:0})
 })
 it('direct product uses its frozen selected-quantity snapshot exactly once; actual date fallback is explicit',()=>{
  const plans=[direct('sku-eat',d1,'cooked'),direct('sku-skip',d1,'skipped'),direct('sku-later',d2)]
  const result=buildNutritionAnalytics(plans,d1,d2)
  expect(result.summary.planned.totals.kcal.known).toBe(375)
  expect(result.summary.actual.totals.kcal.known).toBe(125)
  expect(result.summary.outstanding.totals.kcal.known).toBe(125)
  expect(result.groups.foods).toMatchObject([{kind:'product',entityId:'sku',label:'Товар 125 г',actual:{events:1},planned:{events:3}}])
 })
 it('separates empty day, explicit known zero, missing and partial lower bound in averages',()=>{
  const result=buildNutritionAnalytics([
   recipe('zero',d1,{status:'cooked',perServing:nutrition(0,0,0,0)}),
   recipe('partial',d2,{status:'cooked',perServing:{...nutrition(0),kcal:partial(120,true)}}),
   recipe('unknown',d3,{status:'cooked',perServing:{...nutrition(0),kcal:unknown()}}),
   recipe('known','2026-12-31',{status:'cooked',perServing:{...nutrition(0),kcal:complete(200,true)}}),
  ],d1,'2027-01-01')
  expect(result.days[0]?.actual.totals.kcal).toMatchObject({known:0,status:'complete'})
  expect(result.days[1]?.actual.totals.kcal).toMatchObject({known:120,status:'partial',estimated:true})
  expect(result.days[2]?.actual).toMatchObject({events:1,totals:{kcal:{status:'unknown',known:0}}})
  expect(result.days[4]?.actual).toMatchObject({events:0,totals:{kcal:{status:'unknown',known:0}}})
  expect(result.summary.actual.totals.kcal).toMatchObject({known:320,status:'partial',estimated:true})
  expect(result.summary.averages.actual.kcal).toEqual({average:100,completeDays:2,partialDays:1,unknownDays:1,emptyDays:1,recordedDays:4,estimatedDays:2,estimatedCompleteDays:1})
  expect(result.summary.averages.actual.proteinG).toMatchObject({recordedDays:4,completeDays:4,emptyDays:1})
 })
 it('aggregates multiple recorded meals in a day before judging completeness',()=>{
  const result=buildNutritionAnalytics([recipe('known',d1,{status:'cooked'}),recipe('missing',d1,{status:'cooked',perServing:{...nutrition(0),kcal:unknown()}})],d1,d1)
  expect(result.days[0]?.actual.totals.kcal).toMatchObject({known:100,status:'partial',knownItems:1,missingItems:1})
  expect(result.summary.averages.actual.kcal).toMatchObject({recordedDays:1,partialDays:1,completeDays:0,average:null})
  expect(result.summary.variance.kcal).toMatchObject({comparableDays:0,planned:null,actual:null,delta:null})
 })
})
describe('rolling averages, comparisons, variance and macro energy',()=>{
 it('uses seven trailing calendar dates even before chosen period, not seven records or zeros',()=>{
  const result=buildNutritionAnalytics([
   recipe('old-outside','2026-12-21',{status:'cooked',perServing:nutrition(999)}),
   recipe('old-in-window','2026-12-22',{status:'cooked',perServing:nutrition(100)}),
   recipe('partial','2026-12-23',{status:'cooked',perServing:{...nutrition(0),kcal:partial(500)}}),
   recipe('zero','2026-12-24',{status:'cooked',perServing:nutrition(0)}),
   recipe('today',d1,{status:'cooked',perServing:nutrition(200)}),
  ],d1,d2)
  expect(result.days[0]?.rolling7.actual.kcal).toMatchObject({completeDays:3,average:100,partialDays:1,unknownDays:0,emptyDays:3})
  expect(result.days[1]?.rolling7.actual.kcal).toMatchObject({completeDays:2,average:100,partialDays:1,emptyDays:4})
 })
 it('compares equal civil-length previous period using complete recorded day averages and handles zero denominator',()=>{
  const result=buildNutritionAnalytics([
   recipe('prior','2026-12-25',{status:'cooked',perServing:nutrition(0)}),
   recipe('current',d2,{status:'cooked',perServing:nutrition(150)}),
   recipe('partial',d3,{status:'cooked',perServing:{...nutrition(0),kcal:partial(500)}}),
  ],d1,d3)
  expect(result.previous).toMatchObject({start:'2026-12-25',end:'2026-12-27',dayCount:3})
  expect(result.comparison.kcal).toEqual({current:150,previous:0,delta:150,percent:null,currentCompleteDays:1,previousCompleteDays:1})
  const empty=buildNutritionAnalytics([],d1,d3)
  expect(empty.comparison.kcal).toEqual({current:null,previous:null,delta:null,percent:null,currentCompleteDays:0,previousCompleteDays:0})
 })
 it('calculates plan-v-fact only on paired complete recorded days, never imputes skipped/no record zero',()=>{
  const result=buildNutritionAnalytics([
   recipe('intent',d1,{status:'skipped',perServing:nutrition(400)}),
   recipe('late',d1,{status:'cooked',actualDate:d2,perServing:nutrition(100)}),
   recipe('actual',d2,{status:'cooked',perServing:nutrition(200)}),
   recipe('skipped2',d3,{status:'skipped',perServing:nutrition(500)}),
  ],d1,d3)
  expect(result.summary.planned.totals.kcal.known).toBe(1200)
  expect(result.summary.actual.totals.kcal.known).toBe(300)
  expect(result.summary.variance.kcal).toEqual({planned:200,actual:300,delta:100,comparableDays:1,estimated:false})
  expect(result.days[0]?.variance.kcal).toMatchObject({comparableDays:0,delta:null})
  expect(result.days[2]?.variance.kcal).toMatchObject({comparableDays:0,planned:null,actual:null})
 })
 it('macro energy is 4/9/4 approximate energy from complete macros, not a share of label kcal',()=>{
  const result=buildNutritionAnalytics([recipe('m',d1,{status:'cooked',perServing:nutrition(999,10,10,10)})],d1,d1)
  const macros=result.summary.actual.macroEnergy!
  expect(result.summary.actual.totals.kcal.known).toBe(999);expect(macros.kcal).toBe(170)
  expect(macros.proteinPct).toBeCloseTo(40/170*100);expect(macros.fatPct).toBeCloseTo(90/170*100)
  expect(macros.proteinPct+macros.fatPct+macros.carbsPct).toBeCloseTo(100)
  expect(buildNutritionAnalytics([recipe('m',d1,{perServing:{...nutrition(999),fatG:partial(2)}})],d1,d1).summary.planned.macroEnergy).toBeNull()
  expect(buildNutritionAnalytics([recipe('m',d1,{perServing:nutrition(0,0,0,0)})],d1,d1).summary.planned.macroEnergy).toBeNull()
  expect(buildNutritionAnalytics([recipe('m',d1,{perServing:{...nutrition(999),fatG:complete(10,true)}})],d1,d1).summary.planned.macroEnergy?.estimated).toBe(true)
 })
})
describe('frozen history grouping and calendar boundaries',()=>{
 it('groups actual by actual weekday, explicit unknown slot/category, recipe edits keep frozen ID+title distinct',()=>{
  const meals=[
   recipe('a',d1,{status:'cooked',actualDate:d2,title:'Старое блюдо',slot:' Завтрак ',category:'breakfast'}),
   recipe('b',d2,{status:'cooked',title:'Новое блюдо',slot:'завтрак',category:'dinner',perServing:nutrition(250)}),
   direct('c',d3,'cooked'),
  ]
  const original=structuredClone(meals)
  const result=buildNutritionAnalytics(meals,d1,d3)
  expect(result.groups.weekdays).toHaveLength(7)
  expect(result.groups.weekdays[0]).toMatchObject({key:'1',planned:{events:1},actual:{events:0}})
  expect(result.groups.weekdays[1]).toMatchObject({key:'2',planned:{events:1},actual:{events:2}})
  expect(result.groups.slots.find(g=>g.label==='Завтрак')).toMatchObject({actual:{events:2}})
  expect(result.groups.slots.find(g=>g.key==='unknown')).toMatchObject({label:'Без приёма пищи',actual:{events:1}})
  expect(result.groups.categories.find(g=>g.key==='unknown')).toMatchObject({label:'Без категории',actual:{events:1}})
  expect(result.groups.foods.filter(g=>g.entityId==='recipe')).toHaveLength(2)
  expect(result.groups.foods.find(g=>g.label==='Старое блюдо')?.actual.totals.kcal.known).toBe(100)
  expect(result.groups.foods.find(g=>g.label==='Новое блюдо')?.actual.totals.kcal.known).toBe(250)
  expect(meals).toEqual(original)
 })
 it('handles leap/year/DST boundaries, inclusive max366, presets and invalid ranges',()=>{
  expect(dateSeries('2024-02-28','2024-03-01')).toEqual(['2024-02-28','2024-02-29','2024-03-01'])
  expect(dateSeries('2026-12-30','2027-01-02')).toHaveLength(4)
  expect(dateSeries('2026-03-28','2026-03-30')).toHaveLength(3)
  expect(dateSeries('2024-01-01','2024-12-31')).toHaveLength(MAX_ANALYTICS_DAYS)
  expect(presetPeriod('2027-01-03',7)).toEqual({start:d1,end:'2027-01-03'})
  expect(()=>dateSeries('2024-01-01','2025-01-01')).toThrow()
  expect(()=>dateSeries('2026-02-30','2026-03-02')).toThrow()
  expect(()=>dateSeries(d2,d1)).toThrow()
  expect(()=>buildNutritionAnalytics([],'0001-01-01','0001-01-01')).toThrow()
 })
 it('rejects duplicate IDs, invalid dates, invalid servings and corrupt nutrition instead of returning false zeros',()=>{
  const m=recipe('same',d1)
  expect(()=>buildNutritionAnalytics([m,m],d1,d2)).toThrow(/Повторяющееся/)
  expect(()=>buildNutritionAnalytics([recipe('bad','2026-02-30')],d1,d2)).toThrow(/дата/)
  expect(()=>buildNutritionAnalytics([recipe('bad',d1,{eatServings:-1})],d1,d2)).toThrow(/количество/)
  expect(()=>buildNutritionAnalytics([recipe('bad',d1,{perServing:{...nutrition(100),kcal:{...unknown(),known:100}}})],d1,d2)).toThrow(/пищевой ценности/)
 })
})
