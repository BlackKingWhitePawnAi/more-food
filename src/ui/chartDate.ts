import type {BuiltInLocale} from '../i18n/locale'

/** Civil date presentation only. Keep the ISO key for renderer categories,
 * selection, persistence and aggregation; never interpret it in local time. */
const dateFormats={ru:new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'UTC'}),en:new Intl.DateTimeFormat('en-US',{day:'numeric',month:'long',timeZone:'UTC'})}
const englishFullDate=new Intl.DateTimeFormat('en-US',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
const civilPattern=/^(\d{4})-(\d{2})-(\d{2})$/
function civilParts(key:string){
  const parts=civilPattern.exec(key)
  if(!parts)return undefined
  const date=new Date(key+'T00:00:00Z')
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==key)return undefined
  return {date,year:parts[1]!,month:parts[2]!,day:parts[3]!}
}
export function formatChartDate(key:string,includeYear=false,locale:BuiltInLocale='ru'):string{
  const parts=civilParts(key)
  if(!parts)return key
  return locale==='en'&&includeYear?englishFullDate.format(parts.date):dateFormats[locale].format(parts.date)+(includeYear?' '+parts.year:'')
}
export function formatTableDate(key:string):string{
  const parts=civilParts(key)
  return parts?parts.day+'.'+parts.month+'.'+parts.year.slice(-2):key
}
export function isChartDate(key:string):boolean{return civilParts(key)!==undefined}
export function formatChartDateRange(start:string,end:string,locale:BuiltInLocale='ru'):string{
  return start===end?formatChartDate(start,true,locale):formatChartDate(start,true,locale)+' — '+formatChartDate(end,true,locale)
}
export function chartSpansYears(keys:readonly string[]):boolean{
  return isChartDate(keys[0]??'')&&isChartDate(keys.at(-1)??'')&&keys[0]!.slice(0,4)!==keys.at(-1)!.slice(0,4)
}
