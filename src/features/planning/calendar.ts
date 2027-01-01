import type {BuiltInLocale} from '../../i18n/locale'
import { addDays, isLocalDate, weekday } from '../../domain/forecast'

export type CalendarPeriod = 'month' | 'week'
export interface CalendarSpan {
  start: string
  end: string
  cells: readonly (string | null)[]
}
export function daysInMonth(year: number, month: number): number {
  if(!Number.isInteger(year)||year<1||year>9999||!Number.isInteger(month)||month<1||month>12)throw new RangeError('Invalid calendar month')
  if(month===2)return year%4===0&&(year%100!==0||year%400===0)?29:28
  return [4,6,9,11].includes(month)?30:31
}
function iso(year:number,month:number,day:number):string {
  return `${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`
}
function parts(date:string):[number,number,number] {
  if(!isLocalDate(date))throw new RangeError('Invalid date')
  return [Number(date.slice(0,4)),Number(date.slice(5,7)),Number(date.slice(8,10))]
}
export function shiftDay(date:string,offset:number):string {
  try {return addDays(date,offset)} catch {return date}
}
export function shiftCalendarDate(date:string,period:CalendarPeriod,direction:-1|1):string {
  if(period==='week')return shiftDay(date,direction*7)
  const [year,month,day]=parts(date)
  const ordinal=year*12+(month-1)+direction
  const nextYear=Math.floor(ordinal/12),nextMonth=ordinal%12+1
  if(nextYear<1||nextYear>9999)return date
  return iso(nextYear,nextMonth,Math.min(day,daysInMonth(nextYear,nextMonth)))
}
export function calendarSpan(selected:string,period:CalendarPeriod='month'):CalendarSpan {
  const [year,month]=parts(selected)
  if(period==='week'){
    const offset=weekday(selected)-1
    const cells=Array.from({length:7},(_,i)=>{try{return addDays(selected,i-offset)}catch{return null}})
    const dates=cells.filter((x):x is string=>x!==null)
    return {start:dates[0]!,end:dates.at(-1)!,cells}
  }
  const count=daysInMonth(year,month),start=iso(year,month,1),end=iso(year,month,count)
  const cells:(string|null)[]=Array.from({length:weekday(start)-1},()=>null)
  for(let day=1;day<=count;day++)cells.push(iso(year,month,day))
  while(cells.length%7)cells.push(null)
  return {start,end,cells}
}
export function calendarTitle(selected:string,period:CalendarPeriod,locale:BuiltInLocale='ru'):string {
  const fmt=new Intl.DateTimeFormat(locale,{month:'long',year:'numeric',timeZone:'UTC'})
  if(period==='month')return fmt.format(new Date(selected+'T00:00:00Z'))
  const {start,end}=calendarSpan(selected,period)
  const dayFmt=new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
  return dayFmt.format(new Date(start+'T00:00:00Z'))+' – '+dayFmt.format(new Date(end+'T00:00:00Z'))
}
export function fullCalendarDate(date:string,locale:BuiltInLocale='ru'):string {
  return new Intl.DateTimeFormat(locale,{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'))
}
