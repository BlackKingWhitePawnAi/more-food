import type {BuiltInLocale} from './locale'
import {createTranslator,formatCivilDate} from './translate'
import type {PeriodSummary,ReportDay,ReportKind} from '../domain/analytics/periodSummary'
import type {NutrientKey} from '../domain/nutrition'

/** Read-only presentation shared by accessibility text and the locally
 * generated image. Domain aggregation, dates/status/filenames stay untouched. */
export function reportPresentation(locale:BuiltInLocale='ru'){
 const t=createTranslator(locale)
 const numeral=new Intl.NumberFormat(locale,{maximumFractionDigits:1})
 const dayFormatter=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'})
 const weekdays=Array.from({length:7},(_,index)=>{const day=dayFormatter.format(new Date(Date.UTC(2024,0,1+index)));return day[0]!.toLocaleUpperCase(locale)+day.slice(1)})
 const number=(value:number)=>Math.abs(value)>=1e8?value.toExponential(2):numeral.format(value)
 const dateLabel=(date:string)=>formatCivilDate(locale,date,{day:'numeric',month:'long',year:'numeric'})
 const title=(kind:ReportKind)=>kind==='week'?t('report.weekTitle'):kind==='month'?t('report.monthTitle'):kind==='90'?t('report.days90Title'):t('report.periodTitle')
 const period=(report:Pick<PeriodSummary,'start'|'end'>)=>dateLabel(report.start)+' — '+dateLabel(report.end)
 const label=(key:NutrientKey)=>t(`common.nutrient.${key}`)
 const unit=(key:NutrientKey)=>key==='kcal'?t('common.kcal'):t('common.unit.g')
 const average=(report:PeriodSummary,key:NutrientKey)=>{
  const value=report.averages[key]
  return value.average===null?t('scanner.noData'):(value.estimatedCompleteDays?'≈ ':'')+number(value.average)+' '+unit(key)
 }
 const status=(state:ReportDay['status'])=>t(`report.status.${state}`)
 const kcal=(day:ReportDay)=>{
  if(day.status==='future'||day.status==='empty')return status(day.status)
  if(!day.kcal||day.kcal.status==='unknown')return t('analytics.unknown')
  return (day.kcal.estimated?'≈ ':'')+(day.kcal.status==='partial'?'≥ ':'')+number(day.kcal.known)+' '+unit('kcal')
 }
 const days=(count:number)=>t('report.days',{count})
 const rules=new Intl.PluralRules(locale)
 const pluralWord=(kind:'cooking'|'consumption',count:number)=>{
  const form=rules.select(count)
  return t(`report.${kind}.${form==='one'||form==='few'||form==='many'?form:'other'}`)
 }
 return {t,number,dateLabel,title,period,label,unit,average,status,kcal,days,pluralWord,weekdays}
}
