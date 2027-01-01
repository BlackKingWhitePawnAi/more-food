import {createTranslator} from '../../i18n/translate'
const canonical=createTranslator('ru')
/** Bounded civil-date recurrence. Rules never write occurrences by themselves. */
import {addDays,isLocalDate,weekday,type LocalDate,type RecipeForecastMeal,type RecipeSnapshot,type Weekday} from '../forecast'

export const MAX_SERIES_PROJECTION_DAYS = 62
const DAY_MS=86400000
const weekdays:readonly Weekday[]=[1,2,3,4,5,6,7]
export interface CookingOccurrenceRef {seriesId:string;originalDate:LocalDate}
export interface RetainedCookingOccurrence {
  id:string
  dateAtStop:LocalDate
  reason:'past'|'moved'|'dependency'
  dependencyIds?:readonly string[]
}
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
  /** Immutable evidence of the materialized planned rows explicitly kept at stop. */
  retainedOccurrences?:readonly RetainedCookingOccurrence[]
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
  retainedOccurrences:readonly RetainedCookingOccurrence[]
}
const idPattern=/^[A-Za-z0-9_-]{1,128}(?![\s\S])/
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0
function civilDate(value:string){if(!isLocalDate(value))throw new RangeError(canonical('recurrence.domain.date'))}
function utc(value:string){return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value}
function validServings(value:number,zero=false){return Number.isFinite(value)&&Number.isSafeInteger(Math.round(value*1000))
  &&Math.round(value*1000)/1000===value&&(zero?value>=0:value>0)}
export function normalizeSeriesWeekdays(days:readonly Weekday[]):Weekday[]{
  if(!Array.isArray(days)||!days.length||days.some(day=>!weekdays.includes(day)))throw new RangeError(canonical('recurrence.domain.weekdays'))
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
    throw new RangeError(canonical('recurrence.domain.rule'))
  civilDate(series.start)
  const days=normalizeSeriesWeekdays(series.weekdays)
  if(days.length!==series.weekdays.length||days.some((day,i)=>day!==series.weekdays[i]))throw new RangeError(canonical('recurrence.domain.weekdayOrder'))
  if(series.disabledFrom===undefined){
    if(series.retainedOccurrences!==undefined)throw new RangeError(canonical('recurrence.domain.activeStop'))
  }else{
    civilDate(series.disabledFrom)
    if(!Array.isArray(series.retainedOccurrences))throw new RangeError(canonical('recurrence.domain.missingRetained'))
    let previous=''
    for(const retained of series.retainedOccurrences){
      if(!retained||typeof retained.id!=='string'||retained.id<=previous||!retained.id.startsWith(series.id+':')
        ||Object.keys(retained).some(key=>!['id','dateAtStop','reason','dependencyIds'].includes(key)))
        throw new RangeError(canonical('recurrence.domain.retained'))
      const originalDate=retained.id.slice(series.id.length+1)
      civilDate(originalDate);civilDate(retained.dateAtStop)
      if(cookingOccurrenceId(series.id,originalDate)!==retained.id||originalDate<series.start||!series.weekdays.includes(weekday(originalDate)))
        throw new RangeError(canonical('recurrence.domain.originalDate'))
      if(retained.reason==='past'){
        if(retained.dateAtStop>=series.disabledFrom||retained.dependencyIds!==undefined)throw new RangeError(canonical('recurrence.domain.past'))
      }else if(retained.reason==='moved'){
        if(retained.dateAtStop<series.disabledFrom||retained.dateAtStop===originalDate||retained.dependencyIds!==undefined)throw new RangeError(canonical('recurrence.domain.moved'))
      }else if(retained.reason==='dependency'){
        if(retained.dateAtStop<series.disabledFrom||retained.dateAtStop!==originalDate||!Array.isArray(retained.dependencyIds)||!retained.dependencyIds.length
          ||retained.dependencyIds.some((id:unknown,index:number)=>typeof id!=='string'||!id||id===retained.id||index>0&&retained.dependencyIds![index-1]!>=id))
          throw new RangeError(canonical('recurrence.domain.dependencies'))
      }else throw new RangeError(canonical('recurrence.domain.reason'))
      previous=retained.id
    }
  }
  return structuredClone(series)
}
export function cookingOccurrenceId(seriesId:string,originalDate:LocalDate):string{
  if(typeof seriesId!=='string'||!idPattern.test(seriesId))throw new RangeError(canonical('recurrence.domain.id'))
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
  if(originalDate<today||!matchesCookingOccurrence(validated,originalDate))throw new RangeError(canonical('recurrence.domain.unavailable'))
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
  if(count<1||count>MAX_SERIES_PROJECTION_DAYS)throw new RangeError(canonical('recurrence.domain.range'))
  const ids=new Set(existing.map(row=>row.id)),exceptions=new Set<string>()
  for(const row of existing){
    if(row.recurrence)exceptions.add(cookingOccurrenceId(row.recurrence.seriesId,row.recurrence.originalDate))
  }
  const seen=new Set<string>(),result:ProjectedCookingMeal<S>[]=[]
  for(const raw of series){
    const rule=validateCookingSeries(raw)
    if(seen.has(rule.id))throw new RangeError(canonical('recurrence.domain.duplicate'))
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
  if(rule.disabledFrom!==undefined)return {disabledFrom:rule.disabledFrom,cancelIds:[],retainedIds:[],retainedOccurrences:rule.retainedOccurrences!}
  const cancelIds:string[]=[],retainedIds:{id:string;reason:'moved'|'dependency'}[]=[],retainedOccurrences:RetainedCookingOccurrence[]=[]
  for(const row of [...existing].sort((a,b)=>cmp(a.id,b.id))){
    if(row.recurrence?.seriesId!==rule.id||row.status!=='planned'||row.cookServings<=0)continue
    if(row.date<today){retainedOccurrences.push({id:row.id,dateAtStop:row.date,reason:'past'});continue}
    if(row.date!==row.recurrence.originalDate){retainedIds.push({id:row.id,reason:'moved'});retainedOccurrences.push({id:row.id,dateAtStop:row.date,reason:'moved'});continue}
    const dependencyIds=existing.filter(other=>other.id!==row.id&&other.batchId===(row.batchId??row.id)).map(other=>other.id).sort(cmp)
    if(dependencyIds.length){retainedIds.push({id:row.id,reason:'dependency'});retainedOccurrences.push({id:row.id,dateAtStop:row.date,reason:'dependency',dependencyIds});continue}
    cancelIds.push(row.id)
  }
  return {disabledFrom:today,cancelIds,retainedIds,retainedOccurrences}
}
