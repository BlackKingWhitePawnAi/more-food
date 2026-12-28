/** Bounded civil-date recurrence. Rules never write occurrences by themselves. */
import {addDays,isLocalDate,weekday,type LocalDate,type RecipeForecastMeal,type RecipeSnapshot,type Weekday} from '../forecast'

export const MAX_SERIES_PROJECTION_DAYS = 62
const DAY_MS=86400000
const weekdays:readonly Weekday[]=[1,2,3,4,5,6,7]
export interface CookingOccurrenceRef {seriesId:string;originalDate:LocalDate}
export interface CookingSeries<S extends RecipeSnapshot=RecipeSnapshot> {
  id:string
  recipeId:string
  recipeRevision?:string
  start:LocalDate
  weekdays:readonly Weekday[]
  cookServings:number
  eatServings:number
  snapshot:S
  slot?:string
  createdAt:string
  updatedAt:string
  /** Exclusive end of the rule; historical rows remain in the calendar. */
  disabledFrom?:LocalDate
}
export type ProjectedCookingMeal<S extends RecipeSnapshot=RecipeSnapshot>=RecipeForecastMeal&{
  status:'planned'
  batchId:string
  snapshot:S
  recurrence:CookingOccurrenceRef
  slot?:string
}
/** Minimal authoritative row shape; a moved row still retains its original occurrence ref. */
export interface SeriesExistingMeal{
  id:string
  date:LocalDate
  status:'planned'|'cooked'|'skipped'
  cookServings:number
  batchId?:string
  recurrence?:CookingOccurrenceRef
}
export interface DisableSeriesPlan {
  disabledFrom:LocalDate
  cancelIds:readonly string[]
  retainedIds:readonly {id:string;reason:'moved'|'dependency'}[]
}
const idPattern=/^[A-Za-z0-9_-]{1,128}$/
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0
function civilDate(value:string){if(!isLocalDate(value))throw new RangeError('Некорректная дата повторения.')}
function utc(value:string){return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value}
function validServings(value:number,zero=false){return Number.isFinite(value)&&Number.isSafeInteger(Math.round(value*1000))
  &&Math.round(value*1000)/1000===value&&(zero?value>=0:value>0)}
export function normalizeSeriesWeekdays(days:readonly Weekday[]):Weekday[]{
  if(!Array.isArray(days)||!days.length||days.some(day=>!weekdays.includes(day)))throw new RangeError('Выберите дни недели.')
  return [...new Set(days)].sort((a,b)=>a-b)
}
/** Rule validation complements the snapshot/catalog and backup validators;
 * the full frozen nutritional snapshot stays opaque to recurrence. */
export function validateCookingSeries<S extends RecipeSnapshot>(series:CookingSeries<S>):CookingSeries<S>{
  if(!series||typeof series.id!=='string'||!idPattern.test(series.id)||typeof series.recipeId!=='string'||!series.recipeId.trim()||series.recipeId.length>200
    ||!validServings(series.cookServings)||!validServings(series.eatServings,true)||series.eatServings>series.cookServings
    ||!series.snapshot||!Number.isFinite(series.snapshot.servings)||series.snapshot.servings<=0
    ||!Array.isArray(series.snapshot.items)||!series.snapshot.items.length
    ||series.recipeRevision!==undefined&&!utc(series.recipeRevision)
    ||!utc(series.createdAt)||!utc(series.updatedAt)||series.updatedAt<series.createdAt
    ||series.slot!==undefined&&(typeof series.slot!=='string'||series.slot.length>200))
    throw new RangeError('Некорректное правило приготовления.')
  civilDate(series.start)
  if(series.disabledFrom!==undefined)civilDate(series.disabledFrom)
  const days=normalizeSeriesWeekdays(series.weekdays)
  if(days.length!==series.weekdays.length||days.some((day,i)=>day!==series.weekdays[i]))throw new RangeError('Дни недели должны быть уникальны и упорядочены.')
  return structuredClone(series)
}
export function cookingOccurrenceId(seriesId:string,originalDate:LocalDate):string{
  if(typeof seriesId!=='string'||!idPattern.test(seriesId))throw new RangeError('Некорректный идентификатор повторения.')
  civilDate(originalDate)
  return seriesId+':'+originalDate
}
export function matchesCookingOccurrence(series:CookingSeries,originalDate:LocalDate):boolean{
  civilDate(originalDate)
  return originalDate>=series.start&&(series.disabledFrom===undefined||originalDate<series.disabledFrom)
    &&series.weekdays.includes(weekday(originalDate))
}
function makeOccurrence<S extends RecipeSnapshot>(series:CookingSeries<S>,date:LocalDate):ProjectedCookingMeal<S>{
  const id=cookingOccurrenceId(series.id,date)
  return {id,date,recipeId:series.recipeId,batchId:id,status:'planned',cookServings:series.cookServings,eatServings:series.eatServings,
    snapshot:structuredClone(series.snapshot),recurrence:{seriesId:series.id,originalDate:date},...(series.slot===undefined?{}:{slot:series.slot})}
}
/** Exact ID for an explicit action. The repository must re-read the current
 * rule and any existing row in its write transaction; no missed dates are
 * materialized automatically. */
export function materializeCookingOccurrence<S extends RecipeSnapshot>(series:CookingSeries<S>,originalDate:LocalDate,today:LocalDate):ProjectedCookingMeal<S>{
  const validated=validateCookingSeries(series)
  civilDate(today)
  if(originalDate<today||!matchesCookingOccurrence(validated,originalDate))throw new RangeError('Повторение на эту дату недоступно.')
  return makeOccurrence(validated,originalDate)
}
/**
 * Return ONLY missing occurrences; callers merge with persisted rows. Every
 * saved occurrence ID (including moved, skipped, or completed) is authoritative
 * and suppresses its original rule date. No backfill before today. Browsing far
 * future dates costs at most 62 dates, not dates from the beginning of the rule.
 */
export function projectCookingOccurrences<S extends RecipeSnapshot>(
  series:readonly CookingSeries<S>[],existing:readonly SeriesExistingMeal[],start:LocalDate,end:LocalDate,today:LocalDate,
):ProjectedCookingMeal<S>[]{
  civilDate(start);civilDate(end);civilDate(today)
  const count=(Date.parse(end)-Date.parse(start))/DAY_MS+1
  if(count<1||count>MAX_SERIES_PROJECTION_DAYS)throw new RangeError('Диапазон повторений от 1 до 62 дней.')
  const ids=new Set(existing.map(row=>row.id)),exceptions=new Set<string>()
  for(const row of existing){
    if(row.recurrence)exceptions.add(cookingOccurrenceId(row.recurrence.seriesId,row.recurrence.originalDate))
  }
  const seen=new Set<string>(),result:ProjectedCookingMeal<S>[]=[]
  for(const raw of series){
    const rule=validateCookingSeries(raw)
    if(seen.has(rule.id))throw new RangeError('Повторяющийся идентификатор серии.')
    seen.add(rule.id)
    const first=[start,today,rule.start].sort(cmp).at(-1)!
    if(first>end)continue
    for(let date=first;;date=addDays(date,1)){
      if(matchesCookingOccurrence(rule,date)){
        const id=cookingOccurrenceId(rule.id,date)
        if(!ids.has(id)&&!exceptions.has(id))result.push(makeOccurrence(rule,date))
      }
      if(date===end)break
    }
  }
  return result.sort((a,b)=>cmp(a.date,b.date)||cmp(a.id,b.id))
}
/** Preview/transaction policy for stopping an indefinite series. Explicitly
 * moved occurrences and events with any dependent batch use are retained;
 * past, completed and skipped rows always stay. No future phantom rows need
 * to be created merely to cancel them. */
export function planDisableCookingSeries(series:CookingSeries,existing:readonly SeriesExistingMeal[],today:LocalDate):DisableSeriesPlan{
  const rule=validateCookingSeries(series);civilDate(today)
  if(rule.disabledFrom!==undefined)return {disabledFrom:rule.disabledFrom,cancelIds:[],retainedIds:[]}
  const cancelIds:string[]=[],retainedIds:{id:string;reason:'moved'|'dependency'}[]=[]
  for(const row of [...existing].sort((a,b)=>cmp(a.id,b.id))){
    if(row.recurrence?.seriesId!==rule.id||row.status!=='planned'||row.date<today||row.cookServings<=0)continue
    if(row.date!==row.recurrence.originalDate){retainedIds.push({id:row.id,reason:'moved'});continue}
    if(existing.some(other=>other.id!==row.id&&other.batchId===(row.batchId??row.id))){retainedIds.push({id:row.id,reason:'dependency'});continue}
    cancelIds.push(row.id)
  }
  return {disabledFrom:today,cancelIds,retainedIds}
}
