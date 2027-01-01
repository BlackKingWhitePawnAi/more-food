import {createTranslator} from '../../i18n/translate'
import {isActualConsumption,type ForecastMeal} from '../forecast'

/** The local civil clock at the place/time of recording, not an instant or
 * update timestamp. Keep it unchanged when the device timezone changes. */
export function isActualTime(value:unknown):value is string{
  return typeof value==='string'&&value.length===5&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}
export function localCivilTime(date:Date):string|undefined{
  return Number.isFinite(date.getTime())?String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0'):undefined
}
export const DAYPARTS=['morning','day','evening','night','unknown'] as const
export type Daypart=typeof DAYPARTS[number]
export const DAYPART_LABELS=Object.fromEntries(DAYPARTS.map(part=>[part,createTranslator('ru')(`meal.daypart.${part}`)])) as Record<Daypart,string>
export function daypart(time:unknown):Daypart{
  if(!isActualTime(time))return 'unknown'
  if(time<'06:00'||time>='23:00')return 'night'
  if(time<'12:00')return 'morning'
  if(time<'18:00')return 'day'
  return 'evening'
}
type DatedMeal=ForecastMeal&{actualDate?:string;actualTime?:string}
/** Keep the original calendar day's other events, including the history of
 * a moved confirmation; only the actual selected civil day gets a fact group. */
export function groupDayConsumption<T extends DatedMeal>(rows:readonly T[],selected:string){
  const other:T[]=[]
  const facts:Record<Daypart,T[]>={morning:[],day:[],evening:[],night:[],unknown:[]}
  for(const row of rows){
    if(isActualConsumption(row)&&(row.actualDate??row.date)===selected)facts[daypart(row.actualTime)].push(row)
    else other.push(row)
  }
  // Night wraps midnight: 23:00–23:59 and 00:00–05:59 are in the
  // same civil date, ordered with the evening-night transition first.
  const order=(row:T)=>row.actualTime!<'06:00'?'24:'+row.actualTime:row.actualTime!
  for(const part of DAYPARTS)if(part!=='unknown')facts[part].sort((a,b)=>part==='night'?order(a).localeCompare(order(b)):a.actualTime!.localeCompare(b.actualTime!))
  return {other,groups:DAYPARTS.filter(part=>facts[part].length>0).map(part=>({part,items:facts[part]}))}
}
