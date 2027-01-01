import {createTranslator} from '../../i18n/translate'
const canonical=createTranslator('ru')
/** Historical nutrition analytics only: no catalogue reads, targets or mutations. */
import {addDays,isLocalDate,weekday,isActualConsumption,isVoidedConsumption,type ForecastMeal,type Weekday} from '../forecast'
import {calculateConsumption,NUTRIENT_KEYS,type NutrientKey,type NutritionTotals} from '../nutrition'
import {effectiveActualNutrition,type ActualNutritionCorrection} from '../nutrition/actualCorrection'
import {isRecipeCategory,recipeCategoryLabels,type RecipeCategory} from '../recipes'

export const MAX_ANALYTICS_DAYS=366
export type AnalyticsMeal=ForecastMeal&{
 snapshot:ForecastMeal['snapshot']&{title:string;perServing:NutritionTotals;category?:RecipeCategory}
 slot?:string;actualDate?:string;actualNutritionCorrection?:ActualNutritionCorrection
}
export interface MacroEnergy {
 /** Approximate energy from grams × 4/9/4 only; not the declared kcal. */
 kcal:number;proteinPct:number;fatPct:number;carbsPct:number;estimated:boolean
}
export interface AnalyticsBucket {
 /** No records is not a recorded zero: events=0; unknown fields remain unknown. */
 events:number;totals:NutritionTotals;macroEnergy:MacroEnergy|null
}
export interface Completion {intended:number;confirmed:number;skipped:number;pending:number}
export interface DayCoverage {
 average:number|null;recordedDays:number;completeDays:number;partialDays:number;unknownDays:number;emptyDays:number;
 /** Days with any known estimate; estimatedCompleteDays is the subset included in average. */
 estimatedDays:number;estimatedCompleteDays:number
}
export type CoverageByNutrient=Record<NutrientKey,DayCoverage>
export interface Variance {
 /** Only paired days with complete known plan AND fact. No unrecorded day is zero-filled. */
 planned:number|null;actual:number|null;delta:number|null;comparableDays:number;estimated:boolean
}
export type VarianceByNutrient=Record<NutrientKey,Variance>
export interface AnalyticsBuckets {planned:AnalyticsBucket;actual:AnalyticsBucket;outstanding:AnalyticsBucket}
export interface AnalyticsDay extends AnalyticsBuckets{
 date:string;weekday:Weekday;completion:Completion;variance:VarianceByNutrient;
 /** Trailing seven civil days, including available records before the selected period. */
 rolling7:{planned:CoverageByNutrient;actual:CoverageByNutrient}
}
export interface AnalyticsPeriod extends AnalyticsBuckets{
 start:string;end:string;dayCount:number;completion:Completion;
 averages:{planned:CoverageByNutrient;actual:CoverageByNutrient;outstanding:CoverageByNutrient};
 variance:VarianceByNutrient
}
export interface Comparison {
 /** Compare complete-day average (not zero-filled totals) over equal calendar lengths. */
 current:number|null;previous:number|null;delta:number|null;percent:number|null;currentCompleteDays:number;previousCompleteDays:number
}
export interface AnalyticsGroup extends AnalyticsBuckets{
 key:string;label:string;kind?:'recipe'|'product';entityId?:string
}
export interface NutritionAnalytics {
 days:AnalyticsDay[];summary:AnalyticsPeriod;previous:AnalyticsPeriod;comparison:Record<NutrientKey,Comparison>;
 groups:{weekdays:AnalyticsGroup[];slots:AnalyticsGroup[];categories:AnalyticsGroup[];foods:AnalyticsGroup[]}
}
const MS_DAY=86_400_000
const record=<T>(factory:(key:NutrientKey)=>T):Record<NutrientKey,T>=>Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,factory(key)])) as Record<NutrientKey,T>
export function dateSeries(start:string,end:string):string[]{
 if(!isLocalDate(start)||!isLocalDate(end))throw new RangeError(canonical('analytics.domain.invalidDates'))
 const count=(Date.parse(end)-Date.parse(start))/MS_DAY+1
 if(count<1||count>MAX_ANALYTICS_DAYS)throw new RangeError(canonical('analytics.domain.rangeLimit'))
 return Array.from({length:count},(_,i)=>addDays(start,i))
}
export function presetPeriod(end:string,days:7|30|90):{start:string;end:string}{
 if(![7,30,90].includes(days)||!isLocalDate(end))throw new RangeError(canonical('analytics.domain.invalidPeriod'))
 return {start:addDays(end,1-days),end}
}

/** Compute only from confirmed nutrition values and explicit historical serving counts. */
function macroEnergy(totals:NutritionTotals):MacroEnergy|null{
 const {proteinG,fatG,carbsG}=totals
 if([proteinG,fatG,carbsG].some(n=>n.status!=='complete'))return null
 const p=proteinG.known*4,f=fatG.known*9,c=carbsG.known*4,kcal=p+f+c
 if(!Number.isFinite(kcal)||kcal<=0)return null
 return {kcal,proteinPct:p/kcal*100,fatPct:f/kcal*100,carbsPct:c/kcal*100,estimated:proteinG.estimated||fatG.estimated||carbsG.estimated}
}
function bucket(meals:readonly AnalyticsMeal[],actual=false):AnalyticsBucket{
 const result=calculateConsumption(meals.map(m=>({perServing:actual?effectiveActualNutrition(m):m.snapshot.perServing,consumedServings:m.eatServings})))
 if(!result.ok)throw new RangeError(result.error.message)
 return {events:meals.length,totals:result.value,macroEnergy:macroEnergy(result.value)}
}
type BucketMeals={planned:AnalyticsMeal[];actual:AnalyticsMeal[];outstanding:AnalyticsMeal[]}
const emptyMeals=():BucketMeals=>({planned:[],actual:[],outstanding:[]})
function buckets(rows:BucketMeals):AnalyticsBuckets{
 return {planned:bucket(rows.planned),actual:bucket(rows.actual,true),outstanding:bucket(rows.outstanding)}
}
function completion(meals:readonly AnalyticsMeal[]):Completion{
 return {intended:meals.length,confirmed:meals.filter(m=>m.status==='cooked').length,skipped:meals.filter(m=>m.status==='skipped').length,pending:meals.filter(m=>m.status==='planned').length}
}
function sumNumbers(values:readonly number[]):number{
 const sum=values.reduce((a,b)=>a+b,0)
 if(!Number.isFinite(sum))throw new RangeError(canonical('analytics.domain.overflow'))
 return sum
}
function coverage(days:readonly AnalyticsBucket[]):CoverageByNutrient{
 return record(key=>{
  const recorded=days.filter(day=>day.events>0),complete=recorded.filter(day=>day.totals[key].status==='complete')
  return {
   average:complete.length?sumNumbers(complete.map(day=>day.totals[key].known))/complete.length:null,
   recordedDays:recorded.length,completeDays:complete.length,partialDays:recorded.filter(day=>day.totals[key].status==='partial').length,
   unknownDays:recorded.filter(day=>day.totals[key].status==='unknown').length,emptyDays:days.length-recorded.length,
   estimatedDays:recorded.filter(day=>day.totals[key].estimated).length,estimatedCompleteDays:complete.filter(day=>day.totals[key].estimated).length,
  }
 })
}
function variance(days:readonly AnalyticsBuckets[]):VarianceByNutrient{
 return record(key=>{
  const pairs=days.filter(day=>day.planned.events>0&&day.actual.events>0&&day.planned.totals[key].status==='complete'&&day.actual.totals[key].status==='complete')
  if(!pairs.length)return {planned:null,actual:null,delta:null,comparableDays:0,estimated:false}
  const planned=sumNumbers(pairs.map(day=>day.planned.totals[key].known)),actual=sumNumbers(pairs.map(day=>day.actual.totals[key].known))
  return {planned,actual,delta:actual-planned,comparableDays:pairs.length,estimated:pairs.some(day=>day.planned.totals[key].estimated||day.actual.totals[key].estimated)}
 })
}
function validateMeals(meals:readonly AnalyticsMeal[]):void{
 const ids=new Set<string>()
 for(const meal of meals){
  if(!meal.id||ids.has(meal.id))throw new RangeError(canonical('analytics.domain.duplicateMeal'))
  ids.add(meal.id)
  if(!isLocalDate(meal.date)||meal.actualDate!==undefined&&!isLocalDate(meal.actualDate))throw new RangeError(canonical('analytics.domain.invalidMealDate'))
  if(!Number.isFinite(meal.eatServings)||meal.eatServings<0)throw new RangeError(canonical('analytics.domain.invalidServings'))
  if(!['planned','cooked','skipped'].includes(meal.status))throw new RangeError(canonical('analytics.domain.invalidMealStatus'))
  for(const key of NUTRIENT_KEYS){
   const n=meal.snapshot.perServing[key]
   if(!n||!Number.isFinite(n.known)||n.known<0||!Number.isSafeInteger(n.knownItems)||n.knownItems<0||
      !Number.isSafeInteger(n.missingItems)||n.missingItems<0||
      n.status!==(n.knownItems===0?'unknown':n.missingItems?'partial':'complete')||
      typeof n.estimated!=='boolean'||n.knownItems===0&&(n.known!==0||n.estimated))
     throw new RangeError(canonical('analytics.domain.invalidSnapshot'))
  }
 }
}
const dayMap=(meals:readonly AnalyticsMeal[])=>{
 const map=new Map<string,BucketMeals>()
 const at=(date:string)=>{let row=map.get(date);if(!row){row=emptyMeals();map.set(date,row)}return row}
 for(const meal of meals){
  if(!meal.eatServings||isVoidedConsumption(meal)||meal.cookServings>0&&meal.status!=='cooked')continue
  // Every recorded intent remains tied to the scheduled date, including a skip
  // and a confirmed meal eaten on a different date.
  if(!meal.fromOutsideStock&&!meal.immediateBatchConsumption)at(meal.date).planned.push(meal)
  if(meal.status==='planned')at(meal.date).outstanding.push(meal)
  if(isActualConsumption(meal))at(meal.actualDate??meal.date).actual.push(meal)
 }
 return map
}
function period(dates:string[],byDay:Map<string,BucketMeals>,dayBuckets:Map<string,AnalyticsBuckets>):AnalyticsPeriod{
 const rows=dates.map(date=>byDay.get(date)??emptyMeals()),days=dates.map(date=>dayBuckets.get(date)!)
 const all:BucketMeals={planned:rows.flatMap(r=>r.planned),actual:rows.flatMap(r=>r.actual),outstanding:rows.flatMap(r=>r.outstanding)}
 return {
  start:dates[0]!,end:dates.at(-1)!,dayCount:dates.length,...buckets(all),completion:completion(all.planned),
  averages:{planned:coverage(days.map(d=>d.planned)),actual:coverage(days.map(d=>d.actual)),outstanding:coverage(days.map(d=>d.outstanding))},
  variance:variance(days),
 }
}
type Descriptor={key:string;label:string;kind?:'recipe'|'product';entityId?:string}
type GroupEntry={descriptor:Descriptor;rows:BucketMeals}
const weekdayFormatter=new Intl.DateTimeFormat('ru',{weekday:'long',timeZone:'UTC'})
const WEEKDAYS=Array.from({length:7},(_,index)=>{const value=weekdayFormatter.format(new Date(Date.UTC(2024,0,1+index)));return value[0]!.toLocaleUpperCase('ru')+value.slice(1)})
const descriptor={
 weekday:(date:string):Descriptor=>({key:String(weekday(date)),label:WEEKDAYS[weekday(date)-1]!}),
 slot:(meal:AnalyticsMeal):Descriptor=>{const label=meal.slot?.trim().replace(/\s+/g,' ');return label?{key:JSON.stringify(['slot',label.toLocaleLowerCase('ru')]),label}:{key:'unknown',label:canonical('analytics.noMealSlot')}},
 category:(meal:AnalyticsMeal):Descriptor=>isRecipeCategory(meal.snapshot.category)?{key:meal.snapshot.category,label:recipeCategoryLabels[meal.snapshot.category]}:{key:'unknown',label:canonical('analytics.uncategorized')},
 food:(meal:AnalyticsMeal):Descriptor=>{
  const kind=meal.directProduct||meal.fromOutsideStock?'product':'recipe'
  const entityId=meal.scannedConsumption?.gtin14??meal.directProduct?.productId??(meal.fromOutsideStock?meal.snapshot.items[0]?.productId:meal.recipeId)
  const label=meal.snapshot.title
  return {key:JSON.stringify([kind,entityId,label]),kind,entityId,label}
 },
}
function groups(dates:string[],byDay:Map<string,BucketMeals>):NutritionAnalytics['groups']{
 const maps={weekdays:new Map<string,GroupEntry>(),slots:new Map<string,GroupEntry>(),categories:new Map<string,GroupEntry>(),foods:new Map<string,GroupEntry>()}
 for(let i=1;i<=7;i++)maps.weekdays.set(String(i),{descriptor:{key:String(i),label:WEEKDAYS[i-1]!},rows:emptyMeals()})
 function add(map:Map<string,GroupEntry>,d:Descriptor,bucket:keyof BucketMeals,meal:AnalyticsMeal){
  let row=map.get(d.key)
  if(!row){row={descriptor:d,rows:emptyMeals()};map.set(d.key,row)}
  row.rows[bucket].push(meal)
 }
 for(const date of dates){
  const rows=byDay.get(date)
  if(!rows)continue
  for(const key of ['planned','actual','outstanding'] as const)for(const meal of rows[key]){
   add(maps.weekdays,descriptor.weekday(date),key,meal)
   add(maps.slots,descriptor.slot(meal),key,meal)
   add(maps.categories,descriptor.category(meal),key,meal)
   add(maps.foods,descriptor.food(meal),key,meal)
  }
 }
 const flatten=(map:Map<string,GroupEntry>)=>[...map.values()].map(({descriptor,rows})=>({...descriptor,...buckets(rows)}))
 const alphabetical=(a:AnalyticsGroup,b:AnalyticsGroup)=>a.label.localeCompare(b.label,'ru')||a.key.localeCompare(b.key)
 return {weekdays:flatten(maps.weekdays),slots:flatten(maps.slots).sort(alphabetical),categories:flatten(maps.categories).sort(alphabetical),
  foods:flatten(maps.foods).sort((a,b)=>b.actual.events-a.actual.events||b.planned.events-a.planned.events||alphabetical(a,b))}
}

/** The previous interval has exactly the same number of civil dates. Rolling
 * averages are trailing 7 calendar days, never seven records or zero-filled.
 * Invalid persisted input is surfaced rather than silently reported as zero. */
export function buildNutritionAnalytics(meals:readonly AnalyticsMeal[],start:string,end:string):NutritionAnalytics{
 const dates=dateSeries(start,end)
 validateMeals(meals)
 const previousDates=dateSeries(addDays(start,-dates.length),addDays(start,-1))
 const byDay=dayMap(meals)
 const dayBuckets=new Map<string,AnalyticsBuckets>()
 const getBuckets=(date:string)=>{let b=dayBuckets.get(date);if(!b){b=buckets(byDay.get(date)??emptyMeals());dayBuckets.set(date,b)}return b}
 for(const date of [...previousDates,...dates])getBuckets(date)
 const days=dates.map(date=>{
  const current=getBuckets(date),rolling=Array.from({length:7},(_,i)=>getBuckets(addDays(date,i-6)))
  return {date,weekday:weekday(date),...current,completion:completion(byDay.get(date)?.planned??[]),variance:variance([current]),
   rolling7:{planned:coverage(rolling.map(d=>d.planned)),actual:coverage(rolling.map(d=>d.actual))}}
 })
 const summary=period(dates,byDay,dayBuckets),previous=period(previousDates,byDay,dayBuckets)
 const comparison=record(key=>{
  const current=summary.averages.actual[key],prior=previous.averages.actual[key]
  const delta=current.average===null||prior.average===null?null:current.average-prior.average
  const pct=delta!==null&&prior.average!==null&&prior.average!==0?delta/prior.average*100:null
  return {current:current.average,previous:prior.average,delta,percent:pct!==null&&Number.isFinite(pct)?pct:null,currentCompleteDays:current.completeDays,previousCompleteDays:prior.completeDays}
 })
 return {days,summary,previous,comparison,groups:groups(dates,byDay)}
}
