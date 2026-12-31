import {buildNutritionAnalytics,dateSeries,type AnalyticsMeal,type CoverageByNutrient} from './index'
import {isActualConsumption,isLocalDate,isVoidedRestaurantMeal,weekday} from '../forecast'
import {NUTRIENT_KEYS,type NutrientTotal} from '../nutrition'

export type ReportKind='week'|'month'|'90'|'custom'
export type ReportDayStatus='complete'|'partial'|'empty'|'future'
export interface ReportDay {
 date:string;weekday:number;status:ReportDayStatus
 /** Only the accumulated frozen actual kcal; null means no numeric result. */
 kcal:NutrientTotal|null
}
export interface PeriodSummary {
 kind:ReportKind;start:string;end:string;through:string;elapsedDays:number;recordedDays:number;completeDays:number
 averages:CoverageByNutrient;days:ReportDay[];cookingCount:number;consumptionCount:number
}
export interface ReportBlocks {nutrition:boolean;actions:boolean}

/** The report exposes aggregates only. No snapshot titles, IDs, profile or
 * catalogue objects can cross the renderer/share boundary. */
export function buildPeriodSummary(meals:readonly AnalyticsMeal[],kind:ReportKind,start:string,end:string,today:string):PeriodSummary{
 const dates=dateSeries(start,end)
 if(!isLocalDate(today)||kind==='week'&&dates.length>7||kind==='month'&&dates.length>31)throw new RangeError('Некорректный период итогов.')
 const through=today<end?today:end
 const inPeriod=(meal:AnalyticsMeal)=>{const date=meal.actualDate??meal.date;return date>=start&&date<=through}
 const actual=meals.filter(meal=>isActualConsumption(meal)&&inPeriod(meal))
 const analytics=buildNutritionAnalytics(actual,start,through<start?start:through)
 const map=new Map(analytics.days.map(day=>[day.date,day.actual]))
 const days:ReportDay[]=dates.map(date=>{
  const bucket=map.get(date)
  return {date,weekday:weekday(date),status:date>through?'future':!bucket?.events?'empty':NUTRIENT_KEYS.every(key=>bucket.totals[key].status==='complete')?'complete':'partial',
   kcal:bucket?.events?bucket.totals.kcal:null}
 })
 return {kind,start,end,through,elapsedDays:through<start?0:analytics.days.length,recordedDays:days.filter(d=>d.status==='complete'||d.status==='partial').length,
  completeDays:days.filter(d=>d.status==='complete').length,averages:analytics.summary.averages.actual,days,
  cookingCount:meals.filter(meal=>meal.status==='cooked'&&meal.cookServings>0&&!isVoidedRestaurantMeal(meal)&&inPeriod(meal)).length,
  consumptionCount:analytics.summary.actual.events}
}
export const reportFilename=(report:Pick<PeriodSummary,'kind'|'start'|'end'>)=>'more-food-'+report.kind+'-'+(report.kind==='week'?report.start:report.kind==='month'?report.start.slice(0,7):report.start+'--'+report.end)+'.png'
const formatDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})
export const reportDateLabel=(date:string)=>formatDate.format(new Date(date+'T00:00:00Z'))
export const reportTitle=(kind:ReportKind)=>kind==='week'?'Итоги недели':kind==='month'?'Итоги месяца':kind==='90'?'Итоги 90 дней':'Итоги периода'
export const reportPeriodLabel=(report:Pick<PeriodSummary,'start'|'end'>)=>reportDateLabel(report.start)+' — '+reportDateLabel(report.end)
export const dayStatusLabels:Record<ReportDayStatus,string>={complete:'Полные',partial:'Частичные',empty:'Нет записей',future:'Ещё не наступил'}
const numeral=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
export const reportNumber=(value:number)=>Math.abs(value)>=1e8?value.toExponential(2):numeral.format(value)
export function reportAverage(report:PeriodSummary,key:typeof NUTRIENT_KEYS[number]):string{
 const value=report.averages[key]
 return value.average===null?'Нет данных':(value.estimatedCompleteDays?'≈ ':'')+reportNumber(value.average)+(key==='kcal'?' ккал':' г')
}
export function reportKcal(day:ReportDay):string{
 if(day.status==='future'||day.status==='empty')return dayStatusLabels[day.status]
 if(!day.kcal||day.kcal.status==='unknown')return 'Неизвестно'
 return (day.kcal.estimated?'≈ ':'')+(day.kcal.status==='partial'?'≥ ':'')+reportNumber(day.kcal.known)+' ккал'
}
export function countWord(value:number,words:readonly [string,string,string]){
 const last=value%10,lastTwo=value%100
 return words[lastTwo>=11&&lastTwo<=14?2:last===1?0:last>=2&&last<=4?1:2]
}
