import {SectionSkeleton,useInitialSectionReady} from '../../ui/SectionSkeleton'
import {message} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {formatCivilDate} from '../../i18n/translate'
import type {Translate} from '../../i18n/types'
import {buildPeriodSummary,type PeriodSummary} from '../../domain/analytics/periodSummary'
import {PeriodReport} from './PeriodReport'
import {SegmentedControl} from '../../ui/SegmentedControl'
import { InfoBadgePopover } from '../../ui/InfoBadgePopover'
import type {ReactNode} from 'react'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {effectiveActualNutrition,previewActualNutritionCorrection} from '../../domain/nutrition/actualCorrection'
import {ActualNutritionCorrectionAction} from '../planning/ActualNutritionCorrection'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {useCallback,useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import {useOperationVisibility} from '../../app/operations'
import {useNotify} from '../../ui/notify'
import {useLiveQuery} from 'dexie-react-hooks'
import {buildNutritionAnalytics,dateSeries,presetPeriod,MAX_ANALYTICS_DAYS,type NutritionAnalytics} from '../../domain/analytics'
import {nutritionGoalAnalytics,type NutritionGoalAnalytics} from '../../domain/analytics/goals'
import {isLocalDate,isVoidedConsumption} from '../../domain/forecast'
import {NUTRIENT_KEYS,type NutrientKey,type NutrientTotal} from '../../domain/nutrition'
import {isRecipeCategory} from '../../domain/recipes'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {popularProductsByCategory} from '../../domain/analytics/popularity'
import {planning} from '../../infrastructure/planning/repository'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {Badge,Button,Card, ExpansionItem } from '../../ui/components'
import {DistributionChart,HeatmapChart,TrendChart,MultiTrendChart} from '../../ui/NutritionCharts'
import {formatChartDateRange} from '../../ui/chartDate'
import {RequiredText} from '../../ui/RequiredText'
import {calendarSpan} from '../planning/calendar'
import {useCurrentLocalDate} from '../planning/common'
import styles from './Analytics.module.css'

type Period={start:string;end:string}
type PeriodKind='week'|'month'|'90'|'custom'
type Bucket=NutritionAnalytics['summary']['actual']
type Group=NutritionAnalytics['groups']['foods'][number]
function usePresentation(){
  const {locale,t}=useLocale()
  const labels=Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,{name:key==='kcal'?t('analytics.energy'):t(`norm.metric.${key}`),unit:key==='kcal'?t('starter.kcal'):t('starter.grams')}])) as Record<NutrientKey,{name:string;unit:string}>
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:1})
  const periodText=(p:Period)=>formatChartDateRange(p.start,p.end,locale)
  const dateShort=(day:string)=>formatCivilDate(locale,day,{day:'2-digit',month:'2-digit'})
  const formatTotal=(total:NutrientTotal,events:number,key:NutrientKey):string=>{
    if(!events)return t('analytics.noEntries')
    if(total.status==='unknown')return t('analytics.unknown')
    return (total.estimated?'≈ ':'')+number.format(total.known)+' '+labels[key].unit+(total.status==='partial'?' + ?':'')
  }
  const formatGoal=(value:number|null,key:NutrientKey)=>value===null?t('analytics.noTarget'):number.format(value)+' '+labels[key].unit
  const signed=(delta:number|null,unit:string)=>delta===null?t('analytics.insufficient'):(delta>0?'+':'')+number.format(delta)+' '+unit
  const quantityText=(quantity:number,unit:string)=>new Intl.NumberFormat(locale,{maximumFractionDigits:3}).format(quantity/1000)+' '+(unit==='g'?t('starter.grams'):unit==='ml'?t('shopping.ml'):unit==='pcs'?t('shopping.pcs'):unit)
  const metricChoices=(value:NutrientKey,onChange:(key:NutrientKey)=>void,label:string)=><SegmentedControl testId="analytics.metric.select" label={label} value={value} onChange={onChange} options={NUTRIENT_KEYS.map(key=>({value:key,label:key==='kcal'?t('starter.kcal'):labels[key].name}))}/>
  return {locale,t,labels,number,periodText,dateShort,formatTotal,formatGoal,signed,quantityText,metricChoices}
}

function getPreset(today:string,kind:Exclude<PeriodKind,'custom'>):Period{
  if(kind==='90')return presetPeriod(today,90)
  const {start,end}=calendarSpan(today,kind)
  return {start,end}
}
function valueOf(total:NutrientTotal):number|null{
  return total.status==='unknown'?null:total.known
}
function keyPoint(bucket:Bucket,key:NutrientKey){
  const total=bucket.totals[key]
  return {value:bucket.events?valueOf(total):null,partial:total.status==='partial',estimated:total.estimated,empty:bucket.events===0,events:bucket.events}
}
function groupItems(groups:readonly Group[],key:NutrientKey,kind:'weekdays'|'slots'|'categories',locale:ReturnType<typeof useLocale>['locale'],t:Translate){
  return groups.map(group=>{const label=kind==='weekdays'?new Intl.DateTimeFormat(locale,{weekday:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2024,0,Number(group.key)))):kind==='categories'?(isRecipeCategory(group.key)?t(`recipe.category.${group.key}`):t('analytics.uncategorized')):group.key==='unknown'?t('analytics.noMealSlot'):group.label;const presentationLabel=kind==='weekdays'?label[0]!.toLocaleUpperCase(locale)+label.slice(1):label;return {label:presentationLabel,...keyPoint(group.actual,key)}})
}
function HelpHeading({title,children}:{title:string;children:ReactNode}){
  return <div className={styles.helpHeading}><h2>{title}</h2><InfoBadgePopover variant="question" label={title}>{children}</InfoBadgePopover></div>
}
function Completeness({analytics,goals}:{analytics:NutritionAnalytics;goals:NutritionGoalAnalytics}){
  const {t,labels,number,formatGoal}=usePresentation()
  return <Card className={styles.card} aria-label={t('analytics.quality')}>
    <HelpHeading title={t('analytics.completeness')}>{t('analytics.completenessHelp')}</HelpHeading>

    <div className={styles.coverageList}>
    {NUTRIENT_KEYS.map(key=>{
      const a=analytics.summary.averages.actual[key]
      return <div key={key} className={styles.coverageRow}>
        <strong>{labels[key].name}</strong>
        <div><span>{t('analytics.actual')}</span><small>{t('analytics.coverageCounts',{complete:a.completeDays,partial:a.partialDays,unknown:a.unknownDays,empty:a.emptyDays})}</small>
          <small>{t('analytics.completeAverage',{average:a.average===null?'—':(a.estimatedCompleteDays?'≈ ':'')+number.format(a.average)+' '+labels[key].unit})}{a.estimatedCompleteDays>0?' · '+t('analytics.estimatedDays',{count:a.estimatedCompleteDays}):''}</small></div>
        <div><span>{t('analytics.planned')}</span><small>{t('analytics.averageTarget',{value:formatGoal(goals.averages[key],key)})}</small></div>
      </div>
    })}
    </div>
  </Card>
}
function Summary({analytics,goals}:{analytics:NutritionAnalytics;goals:NutritionGoalAnalytics}){
  const {t,labels,number,formatTotal,formatGoal,periodText,signed}=usePresentation()
  const {summary,previous,comparison}=analytics
  return <Card className={styles.card} data-testid="tour-analytics-summary" aria-label={t('analytics.totals')}>
    <div className={styles.heading}><HelpHeading title={t('analytics.periodNutrition')}>{t('analytics.periodNutritionHelp')}</HelpHeading><Badge tone="neutral">{t('analytics.dayCount',{count:summary.dayCount})}</Badge></div>
    <p className={styles.muted}>{t('analytics.entriesPeriod',{count:summary.actual.events})}</p>

    <div className={styles.metrics}>{NUTRIENT_KEYS.map(key=><section className={styles.metric} key={key} aria-label={labels[key].name}>
      <h3>{labels[key].name}</h3>
      <span className={styles.metricCaption}>{t('analytics.actual')}</span><strong className={styles.metricValue}>{formatTotal(summary.actual.totals[key],summary.actual.events,key)}</strong>
      <span className={styles.metricCaption}>{t('analytics.planned')}</span><span>{formatGoal(goals.totals[key],key)}</span>

    </section>)}</div>
    <ExpansionItem data-testid="analytics.analytics.comparePrevious" className={styles.details} heading={<>{t('analytics.comparePrevious')}</>}>
      <div className={styles.helpHeading}><small className={styles.muted}>{t('analytics.sameDuration',{period:periodText(previous)})}</small><InfoBadgePopover variant="question" label={t('analytics.comparePeriods')}>{t('analytics.compareHelp')}</InfoBadgePopover></div>
      <div className={styles.compareList}>{NUTRIENT_KEYS.map(key=>{
        const cmp=comparison[key],currentEstimated=summary.averages.actual[key].estimatedCompleteDays>0,previousEstimated=previous.averages.actual[key].estimatedCompleteDays>0
        return <div key={key} className={styles.compareRow}><strong>{labels[key].name}</strong>
          <span>{t('analytics.currentComparison',{value:cmp.current===null?'—':(currentEstimated?'≈ ':'')+number.format(cmp.current)+' '+labels[key].unit,count:cmp.currentCompleteDays})}</span>
          <span>{t('analytics.previousComparison',{value:cmp.previous===null?'—':(previousEstimated?'≈ ':'')+number.format(cmp.previous)+' '+labels[key].unit,count:cmp.previousCompleteDays})}</span>
          <span>{t('analytics.difference',{value:(cmp.delta!==null&&(currentEstimated||previousEstimated)?'≈ ':'')+signed(cmp.delta,labels[key].unit)+(cmp.percent!==null?' ('+(cmp.percent>0?'+':'')+number.format(cmp.percent)+'%)':'')})}</span>
        </div>
      })}</div>
    </ExpansionItem>
  </Card>
}
function currentProductEvidence(t:Translate,event:MealPlanRecord,catalog?:{products:Product[];ingredients:Ingredient[]}){
  if(!event.directProduct&&!event.fromOutsideStock||!catalog)return undefined
  const item=event.snapshot.items[0],product=catalog.products.find(p=>p.id===item?.productId),ingredient=catalog.ingredients.find(i=>i.id===item?.ingredientId)
  if(!product||!ingredient||item?.normalizedQty===undefined||!item.normalizedUnit)return undefined
  const current=previewActualNutritionCorrection(event,product,ingredient)
  if(current?.entries.length)return t('analytics.currentProductKnown',{name:product.name})
  return t(item.normalizedUnit==='ml'?'analytics.currentProductMissingMl':item.normalizedUnit==='g'?'analytics.currentProductMissingG':'analytics.currentProductMissingUnit',{name:product.name})
}
function DayDetails({day,records,catalog,goals}:{goals:NutritionGoalAnalytics;day:NutritionAnalytics['days'][number];records:readonly MealPlanRecord[];catalog?:{products:Product[];ingredients:Ingredient[]}}){
  const {t,locale,labels,formatTotal,formatGoal,dateShort,quantityText}=usePresentation()
  const events=records.filter(meal=>meal.date===day.date||meal.status==='cooked'&&(meal.actualDate??meal.date)===day.date)
  return <section className={styles.dayDetails} aria-label={t('analytics.dayDetail')}>
    <h3>{formatCivilDate(locale,day.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</h3>
    <Badge tone={day.actual.events?'success':'neutral'}>{t('analytics.entriesDay',{count:day.actual.events})}</Badge>
    {day.actual.events>0&&day.actual.totals.kcal.status==='unknown'&&<div className={styles.helpHeading}><small>{t('analytics.unknownCalories')}</small><InfoBadgePopover variant="question" label={t('analytics.unknownCaloriesTitle')}>{t('analytics.unknownCaloriesHelp')}</InfoBadgePopover></div>}
    <div className={styles.dayTotals}>{NUTRIENT_KEYS.map(key=><div key={key}>
      <strong>{labels[key].name}</strong><small>{t('meal.actualTotals',{value:formatTotal(day.actual.totals[key],day.actual.events,key)})}</small>
      <small>{t('meal.planTotals',{value:formatGoal(goals.days[day.date]!.target[key],key)})}</small>
    </div>)}</div>
    {events.length===0?<p className={styles.muted}>{t('analytics.emptyDay')}</p>:<ul className={styles.events}>{events.map(event=><li key={event.id}>
      <div className={styles.heading}><strong>{event.snapshot.title}</strong><Badge tone={event.status==='cooked'?'success':event.status==='skipped'?'neutral':'info'}>{isVoidedConsumption(event)&&event.cookServings===0?t('analytics.cancelled'):event.status==='cooked'?t('analytics.confirmed'):event.status==='skipped'?t('analytics.skipped'):t('analytics.scheduled')}</Badge></div>
      <small>{event.directProduct?t('analytics.stockProduct',{quantity:quantityText(event.directProduct.quantity,event.directProduct.unit)}):event.fromOutsideStock?t('analytics.outsideProduct',{quantity:event.scannedConsumption?quantityText(event.scannedConsumption.quantity,event.scannedConsumption.unit):event.snapshot.items[0]?.normalizedQty!==undefined&&event.snapshot.items[0]?.normalizedUnit?quantityText(event.snapshot.items[0].normalizedQty,event.snapshot.items[0].normalizedUnit):t('analytics.unknownQuantity')}):event.eatServings>0&&(event.cookServings===0||event.status==='cooked')?t('starter.servings',{count:event.eatServings}):t('analytics.cookOnly')}{event.slot?' · '+event.slot:''}</small>
      {!isVoidedConsumption(event)&&event.status==='cooked'&&event.eatServings>0&&(event.actualDate??event.date)===day.date&&NUTRIENT_KEYS.some(k=>effectiveActualNutrition(event)[k].status==='unknown')&&<div className={styles.helpHeading}><small>{t('analytics.missingNutrients')}</small><InfoBadgePopover variant="question" label={t('analytics.nutritionDetail',{name:event.snapshot.title})}>{event.scannedConsumption?t('analytics.recordedDirect'):event.directProduct||event.fromOutsideStock?t('analytics.checkCatalogue'):''}{t('analytics.historicalUnchanged')}{' '}{currentProductEvidence(t,event,catalog)}</InfoBadgePopover></div>}
      {event.status==='cooked'&&(event.actualDate??event.date)===day.date&&<ActualNutritionCorrectionAction meal={event}/>}
      {event.status==='cooked'&&event.actualDate&&event.actualDate!==event.date&&<small>{t('meal.planFact',{plan:dateShort(event.date),actual:dateShort(event.actualDate)})}</small>}
    </li>)}</ul>}
  </section>
}
function Completion({goals}:{goals:NutritionGoalAnalytics}){
  const {t,labels,number,signed}=usePresentation()
  const v=goals.variance
  return <Card className={styles.card} aria-label={t('analytics.completion')}>
    <HelpHeading title={t('analytics.completion')}>{t('analytics.completionHelp')}</HelpHeading>
    {!goals.hasTargets&&<p className={styles.muted}>{t('analytics.setTargets')}</p>}
    <div className={styles.compareList}>{NUTRIENT_KEYS.map(key=><div key={key} className={styles.compareRow}>
      <strong>{labels[key].name}</strong>
      {v[key].planned!==null&&v[key].actual!==null&&v[key].planned!>0?<><progress className={styles.progress} aria-label={t('analytics.targetShare',{name:labels[key].name})} value={Math.min(v[key].actual!,v[key].planned!)} max={v[key].planned!}/><span>{v[key].estimated?'≈ ':''}{t('analytics.targetPercent',{value:number.format(v[key].actual!/v[key].planned!*100)})}</span></>:v[key].planned===0||goals.totals[key]===0?<span>{t('analytics.zeroTarget',{unit:labels[key].unit})}</span>:<span>{t('analytics.insufficient')}</span>}
      <span>{v[key].estimated&&v[key].delta!==null?'≈ ':''}{signed(v[key].delta,labels[key].unit)}</span>
      <small>{t('analytics.comparableDays',{count:v[key].comparableDays})}</small>
      {v[key].planned!==null&&v[key].actual!==null&&<small>{t('analytics.planFactValues',{plan:number.format(v[key].planned),actual:number.format(v[key].actual),unit:labels[key].unit})}</small>}
    </div>)}</div>
  </Card>
}
function MealSchedule({analytics}:{analytics:NutritionAnalytics}){
  const {t,number}=usePresentation()
  const c=analytics.summary.completion
  return <Card className={styles.card} aria-label={t('analytics.scheduledMeals')}>
    <HelpHeading title={t('analytics.scheduledMeals')}>{t('analytics.scheduledMealHelp')}</HelpHeading>
    <div className={styles.completionMetrics}>
      <div><span>{t('analytics.scheduled')}</span><strong>{c.intended}</strong></div>
      <div><span>{t('analytics.confirmed')}</span><strong>{c.confirmed}</strong></div>
      <div><span>{t('analytics.skipped')}</span><strong>{c.skipped}</strong></div>
      <div><span>{t('analytics.pending')}</span><strong>{c.pending}</strong></div>
    </div>
    {c.intended>0&&<><progress className={styles.progress} aria-label={t('analytics.confirmedShare')} value={c.confirmed} max={c.intended}/><small>{t('analytics.confirmedPercent',{value:number.format(c.confirmed/c.intended*100)})}</small></>}
  </Card>
}
function TopFoods({analytics,metric}:{analytics:NutritionAnalytics;metric:NutrientKey}){
  const {t,locale,labels,formatTotal}=usePresentation()
  const ranked=analytics.groups.foods.filter(group=>group.actual.events>0).sort((a,b)=>{
    const av=valueOf(a.actual.totals[metric]),bv=valueOf(b.actual.totals[metric])
    return (bv??-1)-(av??-1)||a.label.localeCompare(b.label,locale)||a.key.localeCompare(b.key)
  })
  const known=ranked.filter(group=>valueOf(group.actual.totals[metric])!==null)
  const top=known.slice(0,8)
  return <Card className={styles.card} aria-label={t('analytics.foods')}>
    <HelpHeading title={t('analytics.topActual')}>{t('analytics.topHint',{metric:labels[metric].name.toLocaleLowerCase(locale)})}</HelpHeading>

    {top.length>0?<DistributionChart title={t('analytics.topMetric',{metric:labels[metric].name.toLocaleLowerCase(locale)})} unit={labels[metric].unit} items={top.map(group=>({label:t(group.kind==='product'?'analytics.productName':'analytics.mealName',{name:group.label}),...keyPoint(group.actual,metric)}))}/>:<p className={styles.empty}>{t('analytics.emptyPeriod')}</p>}
    {ranked.length>0&&<ExpansionItem data-testid="analytics.analytics.allFoods" className={styles.details} heading={<>{t('analytics.allFoods',{count:ranked.length})}</>}>
      <ul className={styles.events}>{ranked.map(group=><li key={group.key}><strong>{group.label}</strong>
        <small>{t('analytics.foodEvents',{kind:group.kind==='product'?t('analytics.product'):t('analytics.meal'),count:group.actual.events})}</small>
        <span>{formatTotal(group.actual.totals[metric],group.actual.events,metric)}</span>
      </li>)}</ul>
    </ExpansionItem>}
  </Card>
}

export function Analytics(){
  const active=useOperationVisibility()
  const [report,setReport]=useState<PeriodSummary|null>(null)
  const charts=useRef<HTMLDivElement>(null),restorePending=useRef(false)
  const restoreReportFocus=useCallback(()=>{
    if(!restorePending.current)return
    restorePending.current=false
    // Reopening charts restarts their live query: wait for the actual enabled
    // trigger, without stealing focus if the user has already moved elsewhere.
    if(document.activeElement===document.body)charts.current?.querySelector<HTMLButtonElement>('[data-testid="open-period-report"]')?.focus()
  },[])
  useEffect(()=>{if(!active)restorePending.current=false},[active])
  return <><div ref={charts} hidden={Boolean(report)}><AnalyticsCharts active={active&&!report} onReport={setReport} onReportReady={restoreReportFocus}/></div>{report&&<PeriodReport report={report} onBack={()=>{restorePending.current=true;setReport(null)}}/>}</>
}
function AnalyticsCharts({onReport,active,onReportReady}:{onReport:(report:PeriodSummary)=>void;active:boolean;onReportReady:()=>void}){
  const {locale,t,labels,number,periodText,metricChoices}=usePresentation()
  const today=useCurrentLocalDate()
  const initial=getPreset(today,'month')
  const [period,setPeriod]=useState<PeriodKind>('month')
  const [custom,setCustom]=useState<Period>(initial),[draft,setDraft]=useState<Period>(initial),[periodErrorKey,setPeriodErrorKey]=useState<''|'invalid'|'max'>('')
  const periodError=periodErrorKey==='invalid'?t('analytics.invalidDate'):periodErrorKey==='max'?t('analytics.maxPeriod',{count:MAX_ANALYTICS_DAYS}):''
  const [trendKind,setTrendKind]=useState<'actual'|'planned'>('actual'),[rolling,setRolling]=useState(false),[distributionMetric,setDistributionMetric]=useState<NutrientKey>('kcal')
  const [day,setDay]=useState('')
  const dataTrendKind=useDeferredValue(trendKind),dataRolling=useDeferredValue(rolling),dataMetric=useDeferredValue(distributionMetric)
  const trendPending=dataTrendKind!==trendKind||dataRolling!==rolling,metricPending=dataMetric!==distributionMetric
  const [request,setRequest]=useState(0)
  const [confirmed,setConfirmed]=useState<{request:number;period:PeriodKind;custom:Period}|null>(null)
  const [failure,setFailure]=useState<{request:number;message:'analytics.loadError'|'analytics.calcError'}|null>(null),notify=useNotify()
  const requestedRange=period==='custom'?custom:getPreset(today,period)
  const range=requestedRange
  const loaded=useLiveQuery(async()=>{if(!active)return undefined;const period={start:range.start,end:range.end,today,request}
    try{return {...period,meals:await planning.analyticsMeals(period.start,period.end),error:'' as const}}
    catch{return {...period,meals:undefined,error:'analytics.loadError' as const}}
  },[range.start,range.end,today,request,active])
  // Keep the exact already-rendered period when hidden, while unsubscribing
  // the expensive read. On a new selection only its matching generation is valid.
  const [lastLoaded,setLastLoaded]=useState<typeof loaded>()
  if(active&&loaded&&loaded!==lastLoaded)setLastLoaded(loaded)
  const source=active?loaded:lastLoaded
  const result=source?.request===request&&source.start===range.start&&source.end===range.end&&source.today===today?source:undefined
  const calculated=useMemo(()=>{
    if(!result?.meals)return undefined
    try{return {value:buildNutritionAnalytics(result.meals,range.start,range.end),error:'' as const}}
    catch{return {value:undefined,error:'analytics.calcError' as const}}
  },[result,range.start,range.end])
  const analytics=calculated?.value
  const reportReady=Boolean(active&&analytics&&result?.meals)
  useEffect(()=>{if(reportReady)onReportReady()},[reportReady,onReportReady])
  // Only a matching request may confirm or roll back the selection. Empty
  // data is a successful analytics result. An obsolete live-query result is ignored.
  if(analytics&&confirmed?.request!==request)setConfirmed({request,period,custom})
  const loadError=result?.error||calculated?.error
  if(loadError&&failure?.request!==request){
    setFailure({request,message:loadError})
    if(confirmed&&(confirmed.period!==period||confirmed.custom.start!==custom.start||confirmed.custom.end!==custom.end)){
      setPeriod(confirmed.period);setCustom(confirmed.custom);setDraft(confirmed.custom);setDay('');setRequest(value=>value+1)
    }
  }
  useEffect(()=>{if(failure)notify(message(failure.message),'error')},[failure,notify])
  const settings=useLiveQuery(()=>planning.settings(),[])
  const goals=useMemo(()=>analytics&&settings?nutritionGoalAnalytics(analytics,settings.nutritionGoals):undefined,[analytics,settings])
  const catalog=useLiveQuery(async()=>({products:await catalogue.products(),ingredients:await catalogue.ingredients()}),[])
  const popularity=useMemo(()=>result?.meals&&catalog?popularProductsByCategory(result.meals,catalog.products,catalog.ingredients,range.start,range.end):[],[result,catalog,range.start,range.end])
  const focusedDay=day>=range.start&&day<=range.end?day:analytics?.days.filter(d=>d.actual.events>0).at(-1)?.date??analytics?.days.filter(d=>d.planned.events>0).at(-1)?.date??range.end
  const chosen=analytics?.days.find(item=>item.date===focusedDay)
  const noRecords=analytics&&!goals?.hasTargets&&analytics.summary.completion.intended===0&&analytics.summary.actual.events===0&&analytics.summary.planned.events===0
  function choosePeriod(next:PeriodKind){
    if(next==='custom'&&period!=='custom'){setDraft(range);setCustom(range)}
    if(next!==period){setPeriod(next);setRequest(value=>value+1);setPeriodErrorKey('');setDay('')}
  }
  function applyCustom(){
    if(!isLocalDate(draft.start)||!isLocalDate(draft.end)||draft.start>draft.end){setPeriodErrorKey('invalid');return}
    try{dateSeries(draft.start,draft.end)}
    catch{setPeriodErrorKey('max');return}
    setCustom({...draft});setRequest(value=>value+1);setPeriodErrorKey('');setDay('')
  }
  const initialReady=useInitialSectionReady(Boolean(loadError||analytics&&goals))
  return <section data-section-content data-section-ready={initialReady} className={styles.screen} aria-label={t('analytics.title')}>
    <Button icon="share" variant="tonal" data-testid="open-period-report" disabled={!reportReady} onClick={()=>{if(!result?.meals||!analytics)return;try{onReport(buildPeriodSummary(result.meals,period,range.start,range.end,today))}catch{notify(message('report.calcFailed'),'error')}}}>{t('analytics.periodReport')}</Button>
    <Card className={styles.card}>
      <HelpHeading title={t('analytics.period')}>{t('analytics.periodHelp')}</HelpHeading>
      <SegmentedControl testId="tour-analytics-period" label={t('analytics.chartPeriod')} value={period} onChange={choosePeriod} options={[{value:'week',label:t('analytics.week')},{value:'month',label:t('analytics.month')},{value:'90',label:t('analytics.days90')},{value:'custom',label:t('analytics.custom')}]}/>
      {period==='custom'&&<form className={styles.periodForm} onSubmit={event=>{event.preventDefault();applyCustom()}} noValidate>
        <FloatingLabel caption={<><RequiredText>{t('analytics.fromDate')}</RequiredText></>}><input data-testid="analytics.analytics.fromDate" required type="date" value={draft.start} max={draft.end||undefined} onChange={event=>{setDraft(old=>({...old,start:event.target.value}));setPeriodErrorKey('')}} aria-invalid={periodError?true:undefined} aria-describedby={periodError?'analytics-date-error':undefined}/></FloatingLabel>
        <FloatingLabel caption={<><RequiredText>{t('analytics.toDate')}</RequiredText></>}><input data-testid="analytics.analytics.toDate" required type="date" min={draft.start||undefined} value={draft.end} onChange={event=>{setDraft(old=>({...old,end:event.target.value}));setPeriodErrorKey('')}} aria-invalid={periodError?true:undefined} aria-describedby={periodError?'analytics-date-error':undefined}/></FloatingLabel>
        {periodError&&<small id="analytics-date-error" className={styles.error} role="alert">{periodError}</small>}
        <Button data-testid="analytics.analytics.apply" icon="check" type="submit" variant="tonal">{t('norm.apply')}</Button>
      </form>}
      <strong aria-live="polite">{periodText(range)}</strong>

    </Card>
    {(!result||result.meals&&!calculated)&&<SectionSkeleton section="analytics" label={t('analytics.calculating')} bodyOnly/>}
    {loadError&&<p role="alert" className={styles.error}>{loadError?t(loadError):null}</p>}
    {analytics&&goals&&<>
      <Summary analytics={analytics} goals={goals}/>
      {noRecords?<Card className={styles.card}><HelpHeading title={t('analytics.noDataYet')}>{t('analytics.unknownNotZero')}</HelpHeading><p className={styles.muted}>{t('analytics.addOrPeriod')}</p></Card>:<>
        <Card className={styles.card} aria-label={t('analytics.energyDaily')}>
          <HelpHeading title={t('analytics.caloriesActualPlan')}>{t('analytics.caloriesHelp')}</HelpHeading>
          <TrendChart key={range.start+range.end} title={t('analytics.caloriesDaily')} unit={t('starter.kcal')} mode="lines" selectedIndex={analytics.days.findIndex(d=>d.date===focusedDay)} points={analytics.days.map(d=>{
            const p=goals.days[d.date]!.target.kcal,a=keyPoint(d.actual,'kcal')
            return {label:d.date,planned:p,actual:a.value,actualPartial:a.partial,actualEstimated:a.estimated,actualEmpty:a.empty,actualEvents:a.events}
          })} onSelect={index=>setDay(analytics.days[index]!.date)}/>

        </Card>
        <Card className={styles.card} aria-label={t('analytics.trends')}>
          <HelpHeading title={t('analytics.trends')}>{t('analytics.trendHelp')}</HelpHeading>
          <SegmentedControl testId="analytics.trend.data" label={t('analytics.trendData')} value={trendKind} onChange={setTrendKind} options={[{value:'actual',label:t('analytics.actual')},{value:'planned',label:t('analytics.planned')}]}/>
          <SegmentedControl testId="analytics.trend.mode" label={t('analytics.trendMode')} value={rolling?'rolling':'daily'} onChange={value=>setRolling(value==='rolling')} options={[{value:'daily',label:t('analytics.daily')},{value:'rolling',label:t('analytics.rolling')}]}/>
          {trendPending?<p role="status">{t('analytics.trendPending')}</p>:<MultiTrendChart key={range.start+range.end} title={t('analytics.nutritionDaily')} missingValueLabel={dataTrendKind==='planned'?t('analytics.noTarget'):undefined} selectedIndex={analytics.days.findIndex(d=>d.date===focusedDay)} onSelect={index=>setDay(analytics.days[index]!.date)} dates={analytics.days.map(d=>d.date)} series={NUTRIENT_KEYS.map(key=>({
            id:key,label:labels[key].name,unit:key==='kcal'?'ккал' as const:'г' as const,displayUnit:labels[key].unit,values:analytics.days.map(d=>{
              if(dataTrendKind==='planned')return {value:goals.days[d.date]![dataRolling?'rolling7':'target'][key]}
              const avg=d.rolling7.actual[key]
              return dataRolling?{value:avg.average,estimated:avg.estimatedCompleteDays>0,empty:avg.recordedDays===0}:keyPoint(d[dataTrendKind],key)
            })
          }))}/>}

        </Card>
        <Card className={styles.card} aria-label={t('analytics.macroRatio')}>
          <HelpHeading title={t('analytics.macroEnergy')}>{t('analytics.macroEnergyHelp')}</HelpHeading>
          {analytics.summary.actual.macroEnergy?<><DistributionChart title={t('analytics.macroEnergyRatio')} unit={t('starter.kcal')} donut items={[
            {label:t('starter.protein'),value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.proteinPct/100,estimated:true},
            {label:t('starter.fat'),value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.fatPct/100,estimated:true},
            {label:t('starter.carbs'),value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.carbsPct/100,estimated:true}
          ]}/><p className={styles.muted}>{t('analytics.macroFormula',{value:number.format(analytics.summary.actual.macroEnergy.kcal)})}</p></>:<p className={styles.empty}>{t('analytics.macroUnavailable')}</p>}
        </Card>
        <Card className={styles.card} aria-label={t('analytics.foodCalendar')}>
          <h2>{t('analytics.heatmap')}</h2>
          <HeatmapChart key={range.start+range.end} title={t('analytics.journalCalories')} days={analytics.days.map(d=>({date:d.date,...keyPoint(d.actual,'kcal')}))} selectedDate={focusedDay} onSelect={setDay}/>
          {chosen&&result?.meals&&<DayDetails day={chosen} records={result.meals} catalog={catalog} goals={goals}/>}
        </Card>
        <Card className={styles.card} aria-label={t('analytics.distribution')}>
          <HelpHeading title={t('analytics.periodDistribution')}>{t('analytics.distributionHelp')}</HelpHeading>
          {metricChoices(distributionMetric,setDistributionMetric,t('analytics.distributionMetric'))}

          {metricPending?<p role="status">{t('analytics.distributionPending')}</p>:<><DistributionChart title={t('analytics.weekdays')} firstAtTop unit={labels[dataMetric].unit} items={groupItems(analytics.groups.weekdays,dataMetric,'weekdays',locale,t)}/>
          <DistributionChart title={t('analytics.mealSlots')} unit={labels[dataMetric].unit} items={groupItems(analytics.groups.slots,dataMetric,'slots',locale,t)}/>
          <DistributionChart title={t('analytics.dishCategories')} unit={labels[dataMetric].unit} items={groupItems(analytics.groups.categories,dataMetric,'categories',locale,t)}/></>}
        </Card>
        <Card className={styles.card} aria-label={t('analytics.popular')}>
          <HelpHeading title={t('analytics.popular')}>{t('analytics.popularHelp')}</HelpHeading>
          {popularity.length?popularity.map(category=><DistributionChart key={category.key} title={category.uncategorized?t('analytics.uncategorized'):category.label} unit={t('analytics.eventUnit')} items={category.products.slice(0,5).map(product=>({label:product.label,value:product.events}))}/>):<p className={styles.empty}>{t('analytics.nonePopular')}</p>}
        </Card>
        {metricPending?null:<TopFoods analytics={analytics} metric={dataMetric}/>}
        <Completion goals={goals}/>
        {analytics.summary.completion.intended>0&&<MealSchedule analytics={analytics}/>}
        <Completeness analytics={analytics} goals={goals}/>
      </>}
    </>}
  </section>
}
