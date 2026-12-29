import {addDays} from '../forecast'
import {NUTRIENT_KEYS,type NutrientKey} from '../nutrition'
import {nutritionTargetsForDate,type NutritionGoals} from '../nutrition/targets'
import type {NutritionAnalytics,VarianceByNutrient} from '.'

type Values=Record<NutrientKey,number|null>
const values=<T>(fn:(key:NutrientKey)=>T)=>Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,fn(key)])) as Record<NutrientKey,T>
const aggregate=(rows:Values[],average=false):Values=>values(key=>{
 const numbers=rows.map(row=>row[key])
 if(!numbers.length||numbers.some(n=>n===null))return null
 const sum=numbers.reduce<number>((s,n)=>s+(n??0),0)
 return Number.isFinite(sum)?sum/(average?numbers.length:1):null
})

/** Current saved personal norms applied to civil dates, never a meal plan or
 * retrospective nutrition snapshot. Missing targets do not become zero. */
export function nutritionGoalAnalytics(analytics:NutritionAnalytics,goals:NutritionGoals|undefined){
 const forDate=(date:string):Values=>{
  const target=nutritionTargetsForDate(goals,date)
  return values(key=>{const n=target?.[key];return typeof n==='number'&&Number.isFinite(n)&&n>=0&&(key!=='kcal'||n>0)?n:null})
 }
 const days=Object.fromEntries(analytics.days.map(d=>[d.date,{target:forDate(d.date),rolling7:aggregate(Array.from({length:7},(_,i)=>forDate(addDays(d.date,i-6))),true)}]))
 const totals=aggregate(analytics.days.map(d=>days[d.date]!.target))
 const averages=aggregate(analytics.days.map(d=>days[d.date]!.target),true)
 const variance:VarianceByNutrient=values(key=>{
  // Only compare recorded complete facts. Missing records are not zero intake.
  const pairs=analytics.days.filter(d=>d.actual.events>0&&d.actual.totals[key].status==='complete'&&days[d.date]!.target[key]!==null)
  if(!pairs.length)return {planned:null,actual:null,delta:null,comparableDays:0,estimated:false}
  const planned=pairs.reduce((s,d)=>s+days[d.date]!.target[key]!,0),actual=pairs.reduce((s,d)=>s+d.actual.totals[key].known,0)
  return {planned,actual,delta:actual-planned,comparableDays:pairs.length,estimated:pairs.some(d=>d.actual.totals[key].estimated)}
 })
 return {days,totals,averages,variance,hasTargets:NUTRIENT_KEYS.some(key=>analytics.days.some(d=>days[d.date]!.target[key]!==null))}
}
export type NutritionGoalAnalytics=ReturnType<typeof nutritionGoalAnalytics>
