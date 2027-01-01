import {createTranslator} from '../../i18n/translate'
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
 if(!isLocalDate(today)||kind==='week'&&dates.length>7||kind==='month'&&dates.length>31)throw new RangeError(createTranslator('ru')('analytics.domain.invalidReportPeriod'))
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
