import {describe,it,expect} from 'vitest'
import {projectCookingOccurrences,materializeCookingOccurrence,planDisableCookingSeries,validateCookingSeries,normalizeSeriesWeekdays,cookingOccurrenceId,type CookingSeries,type SeriesExistingMeal} from './index'
const MON='2026-12-28',THU='2026-12-31',FRI='2027-01-01',NEXT='2027-01-04',NEXT_THU='2027-01-07'
const stamp='2026-12-27T12:00:00.000Z'
const rule:CookingSeries={id:'weekly-1',recipeId:'cutlets',start:MON,weekdays:[1,4],cookServings:2,eatServings:1,
 snapshot:{servings:2,items:[{ingredientId:'meat',normalizedQty:250000,normalizedUnit:'g'}]},createdAt:stamp,updatedAt:stamp,slot:'Обед'}
const project=(existing:SeriesExistingMeal[]=[],start=MON,end=NEXT_THU,today=MON)=>projectCookingOccurrences([rule],existing,start,end,today)
describe('unbounded weekly cooking rule, bounded occurrence projection',()=>{
 it('projects true civil weekdays across year, without end date; deterministic independent snapshots',()=>{
  const rows=project()
  expect(rows.map(row=>row.date)).toEqual([MON,THU,NEXT,NEXT_THU])
  expect(rows.map(row=>row.id)).toEqual([MON,THU,NEXT,NEXT_THU].map(date=>cookingOccurrenceId(rule.id,date)))
  expect(rows[0]).toMatchObject({status:'planned',batchId:rows[0]!.id,recurrence:{seriesId:rule.id,originalDate:MON},cookServings:2,eatServings:1,slot:'Обед'})
  expect(rows[0]!.snapshot).not.toBe(rule.snapshot)
  expect(rows[0]!.snapshot.items).not.toBe(rows[1]!.snapshot.items)
  expect(project()).toEqual(rows)
  // A far future date is bounded by the requested period, not the rule age.
  expect(project([], '2050-01-01','2050-01-07','2050-01-01')).toHaveLength(2)
 })
 it('never backfills missed dates; months in the past show only already persisted rows',()=>{
  expect(project([],MON,NEXT_THU,FRI).map(row=>row.date)).toEqual([NEXT,NEXT_THU])
  expect(project([],MON,THU,FRI)).toEqual([])
  const old={...rule,start:'2020-01-01'}
  expect(projectCookingOccurrences([old],[],MON,NEXT_THU,FRI).map(row=>row.date)).toEqual([NEXT,NEXT_THU])
  expect(()=>project([],MON,'2027-03-01',MON)).toThrow(/62/)
  expect(()=>project([],THU,MON,MON)).toThrow()
 })
 it('persisted moved/skipped/cooked rows suppress their ORIGINAL occurrence, never resurrect or overwrite',()=>{
  const rows=project(),existing:SeriesExistingMeal[]=[
   {...rows[0]!,date:FRI}, {...rows[1]!,status:'skipped'}, {...rows[2]!,status:'cooked'},
  ]
  const before=structuredClone(existing)
  expect(project(existing).map(row=>row.date)).toEqual([NEXT_THU])
  expect(existing).toEqual(before)
  expect(project(existing,MON,NEXT_THU,FRI).map(row=>row.date)).toEqual([NEXT_THU])
 })
 it('materialization is explicit, deterministic and rejects past/wrong weekday/stopped rule',()=>{
  expect(materializeCookingOccurrence(rule,MON,MON)).toEqual(project()[0])
  expect(()=>materializeCookingOccurrence(rule,MON,FRI)).toThrow(/недоступно/)
  expect(()=>materializeCookingOccurrence(rule,FRI,MON)).toThrow(/недоступно/)
  expect(()=>materializeCookingOccurrence({...rule,disabledFrom:THU,retainedOccurrences:[]},THU,MON)).toThrow(/недоступно/)
  expect(projectCookingOccurrences([{...rule,disabledFrom:NEXT,retainedOccurrences:[]}],[],MON,NEXT_THU,MON).map(row=>row.date)).toEqual([MON,THU])
 })
 it('validates strict ticks, weekdays and dates incl leap year',()=>{
  expect(normalizeSeriesWeekdays([4,1,4])).toEqual([1,4])
  for(const bad of [{...rule,id:1},{...rule,id:'x:y'},{...rule,start:'2026-02-29'},{...rule,weekdays:[4,1]},{...rule,weekdays:[1,1]},{...rule,cookServings:0},{...rule,cookServings:.0001},{...rule,eatServings:3},{...rule,updatedAt:'y'}])
   expect(()=>validateCookingSeries(bad as CookingSeries)).toThrow()
  const leap={...rule,start:'2024-02-26',weekdays:[4] as const}
  expect(projectCookingOccurrences([leap],[],'2024-02-26','2024-03-04','2024-02-26').map(row=>row.date)).toEqual(['2024-02-29'])
 })
})
describe('stop indefinite series keeps history and exceptions',()=>{
 it('cancels only ordinary future planned rows, retains moved and dependent promises',()=>{
  const olderRule={...rule,start:'2026-12-21'},rows=project(),past=materializeCookingOccurrence(olderRule,'2026-12-24','2026-12-24')
  const existing:SeriesExistingMeal[]=[past,rows[0]!,{...rows[1]!,date:FRI},{...rows[2]!,status:'cooked'},rows[3]!,
    {id:'dependent',date:NEXT_THU,status:'planned',cookServings:0,batchId:rows[3]!.id},
    {id:'unrelated',date:THU,status:'planned',cookServings:2}]
  const before=structuredClone(existing)
  const retainedOccurrences=[
   {id:past.id,dateAtStop:past.date,reason:'past' as const},
   {id:rows[1]!.id,dateAtStop:FRI,reason:'moved' as const},
   {id:rows[3]!.id,dateAtStop:NEXT_THU,reason:'dependency' as const,dependencyIds:['dependent']}
  ]
  expect(planDisableCookingSeries(olderRule,existing,MON)).toEqual({disabledFrom:MON,cancelIds:[rows[0]!.id],
   retainedIds:[{id:rows[1]!.id,reason:'moved'},{id:rows[3]!.id,reason:'dependency'}],retainedOccurrences})
  expect(existing).toEqual(before)
  expect(planDisableCookingSeries({...olderRule,disabledFrom:MON,retainedOccurrences},existing,FRI)).toEqual({disabledFrom:MON,cancelIds:[],retainedIds:[],retainedOccurrences})
  expect(projectCookingOccurrences([{...rule,disabledFrom:MON,retainedOccurrences:[]}],[],MON,NEXT_THU,MON)).toEqual([])
 })
})
