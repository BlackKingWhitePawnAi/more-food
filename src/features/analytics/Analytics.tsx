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
import {catalogue} from '../../infrastructure/catalogue/repository'
import {popularProductsByCategory} from '../../domain/analytics/popularity'
import {planning} from '../../infrastructure/planning/repository'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {Badge,Button,Card, ExpansionItem } from '../../ui/components'
import {DistributionChart,HeatmapChart,TrendChart,MultiTrendChart} from '../../ui/NutritionCharts'
import {formatChartDateRange} from '../../ui/chartDate'
import {RequiredText} from '../../ui/RequiredText'
import {calendarSpan,fullCalendarDate} from '../planning/calendar'
import {quantityText,useCurrentLocalDate} from '../planning/common'
import styles from './Analytics.module.css'

type Period={start:string;end:string}
type PeriodKind='week'|'month'|'90'|'custom'
type Bucket=NutritionAnalytics['summary']['actual']
type Group=NutritionAnalytics['groups']['foods'][number]
const labels:Record<NutrientKey,{name:string;short:string;unit:string}>={
  kcal:{name:'Энергия',short:'ккал',unit:'ккал'},
  proteinG:{name:'Белки',short:'Б',unit:'г'},
  fatG:{name:'Жиры',short:'Ж',unit:'г'},
  carbsG:{name:'Углеводы',short:'У',unit:'г'},
}
const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
const shortDate=new Intl.DateTimeFormat('ru-RU',{day:'2-digit',month:'2-digit',timeZone:'UTC'})
const periodText=(p:Period)=>formatChartDateRange(p.start,p.end)
const dateShort=(day:string)=>shortDate.format(new Date(day+'T00:00:00Z'))
function getPreset(today:string,kind:Exclude<PeriodKind,'custom'>):Period{
  if(kind==='90')return presetPeriod(today,90)
  const {start,end}=calendarSpan(today,kind)
  return {start,end}
}
function valueOf(total:NutrientTotal):number|null{
  return total.status==='unknown'?null:total.known
}
function formatTotal(total:NutrientTotal,events:number,key:NutrientKey):string{
  if(!events)return 'Нет записей'
  if(total.status==='unknown')return 'Неизвестно'
  return (total.estimated?'≈ ':'')+number.format(total.known)+' '+labels[key].unit+(total.status==='partial'?' + ?':'')
}
function formatGoal(value:number|null,key:NutrientKey){return value===null?'Норма не задана':number.format(value)+' '+labels[key].unit}
function signed(delta:number|null,unit:string){
  if(delta===null)return 'Недостаточно данных'
  return (delta>0?'+':'')+number.format(delta)+' '+unit
}
function metricChoices(value:NutrientKey,onChange:(key:NutrientKey)=>void,label:string){
  return <SegmentedControl label={label} value={value} onChange={onChange} options={NUTRIENT_KEYS.map(key=>({value:key,label:key==='kcal'?'ккал':labels[key].name}))}/>
}
function keyPoint(bucket:Bucket,key:NutrientKey){
  const total=bucket.totals[key]
  return {value:bucket.events?valueOf(total):null,partial:total.status==='partial',estimated:total.estimated,empty:bucket.events===0,events:bucket.events}
}
function groupItems(groups:readonly Group[],key:NutrientKey){
  return groups.map(group=>({label:group.label,...keyPoint(group.actual,key)}))
}
function HelpHeading({title,children}:{title:string;children:ReactNode}){
  return <div className={styles.helpHeading}><h2>{title}</h2><InfoBadgePopover variant="question" label={title}>{children}</InfoBadgePopover></div>
}
function Completeness({analytics,goals}:{analytics:NutritionAnalytics;goals:NutritionGoalAnalytics}){
  return <Card className={styles.card} aria-label="Качество данных">
    <HelpHeading title="Полнота пищевых данных">Средние учитывают только дни с полными данными соответствующего показателя по записанным блюдам. Это не оценка полноты всего дневного рациона. Неполные данные не считаются нулём.</HelpHeading>

    <div className={styles.coverageList}>
    {NUTRIENT_KEYS.map(key=>{
      const a=analytics.summary.averages.actual[key]
      return <div key={key} className={styles.coverageRow}>
        <strong>{labels[key].name}</strong>
        <div><span>Факт</span><small>Полных: {a.completeDays} · неполных: {a.partialDays} · неизвестно: {a.unknownDays} · без записей: {a.emptyDays}</small>
          <small>Из полных дней среднее: {a.average===null?'—':(a.estimatedCompleteDays?'≈ ':'')+number.format(a.average)+' '+labels[key].unit}{a.estimatedCompleteDays>0?' · приблизительных дней: '+a.estimatedCompleteDays:''}</small></div>
        <div><span>План</span><small>Средняя дневная норма: {formatGoal(goals.averages[key],key)}</small></div>
      </div>
    })}
    </div>
  </Card>
}
function Summary({analytics,goals}:{analytics:NutritionAnalytics;goals:NutritionGoalAnalytics}){
  const {summary,previous,comparison}=analytics
  return <Card className={styles.card} data-testid="tour-analytics-summary" aria-label="Итоги КБЖУ">
    <div className={styles.heading}><HelpHeading title="КБЖУ за период">Факт — то, что записано в дневнике за конкретный день. План — текущие сохранённые нормы КБЖУ из калькулятора или ручных настроек, с учётом тренировочных дней. Сравнение прошлых дат использует текущую норму. Приготовленное, но не съеденное блюдо не учитывается в КБЖУ.</HelpHeading><Badge tone="neutral">{summary.dayCount} дн.</Badge></div>
    <p className={styles.muted}>Записей в дневнике: {summary.actual.events}.</p>

    <div className={styles.metrics}>{NUTRIENT_KEYS.map(key=><section className={styles.metric} key={key} aria-label={labels[key].name}>
      <h3>{labels[key].name}</h3>
      <span className={styles.metricCaption}>Факт</span><strong className={styles.metricValue}>{formatTotal(summary.actual.totals[key],summary.actual.events,key)}</strong>
      <span className={styles.metricCaption}>План</span><span>{formatGoal(goals.totals[key],key)}</span>

    </section>)}</div>
    <ExpansionItem className={styles.details} heading={<>Сравнение с предыдущим периодом</>}>
      <div className={styles.helpHeading}><small className={styles.muted}>{periodText(previous)} · та же длительность</small><InfoBadgePopover variant="question" label="Сравнение периодов">Сравнение средних только по дням с полными данными записанных блюд для каждого показателя.</InfoBadgePopover></div>
      <div className={styles.compareList}>{NUTRIENT_KEYS.map(key=>{
        const cmp=comparison[key],currentEstimated=summary.averages.actual[key].estimatedCompleteDays>0,previousEstimated=previous.averages.actual[key].estimatedCompleteDays>0
        return <div key={key} className={styles.compareRow}><strong>{labels[key].name}</strong>
          <span>Сейчас: {cmp.current===null?'—':(currentEstimated?'≈ ':'')+number.format(cmp.current)+' '+labels[key].unit} · полных дней: {cmp.currentCompleteDays}</span>
          <span>Раньше: {cmp.previous===null?'—':(previousEstimated?'≈ ':'')+number.format(cmp.previous)+' '+labels[key].unit} · полных дней: {cmp.previousCompleteDays}</span>
          <span>Разница: {cmp.delta!==null&&(currentEstimated||previousEstimated)?'≈ ':''}{signed(cmp.delta,labels[key].unit)}{cmp.percent!==null?' ('+(cmp.percent>0?'+':'')+number.format(cmp.percent)+'%)':''}</span>
        </div>
      })}</div>
    </ExpansionItem>
  </Card>
}
function currentProductEvidence(event:MealPlanRecord,catalog?:{products:Product[];ingredients:Ingredient[]}){
  if(!event.directProduct&&!event.fromOutsideStock||!catalog)return undefined
  const item=event.snapshot.items[0],product=catalog.products.find(p=>p.id===item?.productId),ingredient=catalog.ingredients.find(i=>i.id===item?.ingredientId)
  if(!product||!ingredient||item?.normalizedQty===undefined||!item.normalizedUnit)return undefined
  const current=previewActualNutritionCorrection(event,product,ingredient)
  if(current?.entries.length)return 'В текущей карточке «'+product.name+'» уже есть подходящие значения. Они не меняют сохранённый факт автоматически.'
  return 'В текущей карточке «'+product.name+'» нет подходящих значений для неизвестных показателей. '+(item.normalizedUnit==='ml'?'Проверьте значения на 100 мл.':item.normalizedUnit==='g'?'Проверьте значения на 100 г.':'Для исторического уточнения нужно исходное количество в граммах или мл.')+' Новая плотность или вес штуки не используются для исторического факта.'
}
function DayDetails({day,records,catalog,goals}:{goals:NutritionGoalAnalytics;day:NutritionAnalytics['days'][number];records:readonly MealPlanRecord[];catalog?:{products:Product[];ingredients:Ingredient[]}}){
  const events=records.filter(meal=>meal.date===day.date||meal.status==='cooked'&&(meal.actualDate??meal.date)===day.date)
  return <section className={styles.dayDetails} aria-label="Подробности выбранного дня">
    <h3>{fullCalendarDate(day.date)}</h3>
    <Badge tone={day.actual.events?'success':'neutral'}>Записей в дневнике: {day.actual.events}</Badge>
    {day.actual.events>0&&day.actual.totals.kcal.status==='unknown'&&<div className={styles.helpHeading}><small>Калории неизвестны</small><InfoBadgePopover variant="question" label="Неизвестные калории">Употребление записано. Калории неизвестны, поэтому на числовой шкале нет точки, а запись отмечена знаком ?.</InfoBadgePopover></div>}
    <div className={styles.dayTotals}>{NUTRIENT_KEYS.map(key=><div key={key}>
      <strong>{labels[key].name}</strong><small>Факт: {formatTotal(day.actual.totals[key],day.actual.events,key)}</small>
      <small>План: {formatGoal(goals.days[day.date]!.target[key],key)}</small>
    </div>)}</div>
    {events.length===0?<p className={styles.muted}>На эту дату нет событий.</p>:<ul className={styles.events}>{events.map(event=><li key={event.id}>
      <div className={styles.heading}><strong>{event.snapshot.title}</strong><Badge tone={event.status==='cooked'?'success':event.status==='skipped'?'neutral':'info'}>{isVoidedConsumption(event)&&event.cookServings===0?'Отменено':event.status==='cooked'?'Подтверждено':event.status==='skipped'?'Пропущено':'Запланировано'}</Badge></div>
      <small>{event.directProduct?'Товар из запасов · '+quantityText(event.directProduct.quantity,event.directProduct.unit):event.fromOutsideStock?'Товар вне запасов · '+(event.scannedConsumption?quantityText(event.scannedConsumption.quantity,event.scannedConsumption.unit):event.snapshot.items[0]?.normalizedQty!==undefined&&event.snapshot.items[0]?.normalizedUnit?quantityText(event.snapshot.items[0].normalizedQty,event.snapshot.items[0].normalizedUnit):'количество неизвестно'):event.eatServings>0&&(event.cookServings===0||event.status==='cooked')?number.format(event.eatServings)+' порц.':'Приготовление без употребления'}{event.slot?' · '+event.slot:''}</small>
      {!isVoidedConsumption(event)&&event.status==='cooked'&&event.eatServings>0&&(event.actualDate??event.date)===day.date&&NUTRIENT_KEYS.some(k=>effectiveActualNutrition(event)[k].status==='unknown')&&<div className={styles.helpHeading}><small>Не все КБЖУ были доступны при записи.</small><InfoBadgePopover variant="question" label={'КБЖУ: '+event.snapshot.title}>{event.scannedConsumption?'Товар записан напрямую, без карточки каталога. ':event.directProduct||event.fromOutsideStock?'Откройте раздел «Продукты» и проверьте карточку товара. ':''}Сохранённый факт не пересчитывается автоматически. {currentProductEvidence(event,catalog)}</InfoBadgePopover></div>}
      {event.status==='cooked'&&(event.actualDate??event.date)===day.date&&<ActualNutritionCorrectionAction meal={event}/>}
      {event.status==='cooked'&&event.actualDate&&event.actualDate!==event.date&&<small>По плану: {dateShort(event.date)} · факт: {dateShort(event.actualDate)}</small>}
    </li>)}</ul>}
  </section>
}
function Completion({goals}:{goals:NutritionGoalAnalytics}){
  const v=goals.variance
  return <Card className={styles.card} aria-label="Выполнение плана">
    <HelpHeading title="Выполнение плана">Сравниваем факт с текущей дневной нормой на соответствующие даты. Учитываются только дни с полными записями по показателю; отсутствие записи не означает нулевое потребление.</HelpHeading>
    {!goals.hasTargets&&<p className={styles.muted}>Задайте нормы КБЖУ в настройках.</p>}
    <div className={styles.compareList}>{NUTRIENT_KEYS.map(key=><div key={key} className={styles.compareRow}>
      <strong>{labels[key].name}</strong>
      {v[key].planned!==null&&v[key].actual!==null&&v[key].planned!>0?<><progress className={styles.progress} aria-label={'Доля нормы: '+labels[key].name} value={Math.min(v[key].actual!,v[key].planned!)} max={v[key].planned!}/><span>{v[key].estimated?'≈ ':''}{number.format(v[key].actual!/v[key].planned!*100)}% нормы</span></>:v[key].planned===0||goals.totals[key]===0?<span>Норма 0 {labels[key].unit}</span>:<span>Недостаточно данных</span>}
      <span>{v[key].estimated&&v[key].delta!==null?'≈ ':''}{signed(v[key].delta,labels[key].unit)}</span>
      <small>Сопоставимых дней: {v[key].comparableDays}</small>
      {v[key].planned!==null&&v[key].actual!==null&&<small>План: {number.format(v[key].planned)} {labels[key].unit} · факт: {number.format(v[key].actual)} {labels[key].unit}</small>}
    </div>)}</div>
  </Card>
}
function MealSchedule({analytics}:{analytics:NutritionAnalytics}){
  const c=analytics.summary.completion
  return <Card className={styles.card} aria-label="Запланированные приёмы пищи">
    <HelpHeading title="Запланированные приёмы пищи">Отдельный учёт запланированных употреблений. Не используется для расчёта норм КБЖУ.</HelpHeading>
    <div className={styles.completionMetrics}>
      <div><span>Запланировано</span><strong>{c.intended}</strong></div>
      <div><span>Подтверждено</span><strong>{c.confirmed}</strong></div>
      <div><span>Пропущено</span><strong>{c.skipped}</strong></div>
      <div><span>Ожидают</span><strong>{c.pending}</strong></div>
    </div>
    {c.intended>0&&<><progress className={styles.progress} aria-label="Доля подтверждённых событий" value={c.confirmed} max={c.intended}/><small>{number.format(c.confirmed/c.intended*100)}% подтверждено</small></>}
  </Card>
}
function TopFoods({analytics,metric}:{analytics:NutritionAnalytics;metric:NutrientKey}){
  const ranked=analytics.groups.foods.filter(group=>group.actual.events>0).sort((a,b)=>{
    const av=valueOf(a.actual.totals[metric]),bv=valueOf(b.actual.totals[metric])
    return (bv??-1)-(av??-1)||a.label.localeCompare(b.label,'ru')||a.key.localeCompare(b.key)
  })
  const known=ranked.filter(group=>valueOf(group.actual.totals[metric])!==null)
  const top=known.slice(0,8)
  return <Card className={styles.card} aria-label="Продукты и блюда">
    <HelpHeading title="Больше всего по факту">Первые 8 блюд или товаров по известному итогу: {labels[metric].name.toLowerCase()}. Неполный итог — лишь известная часть.</HelpHeading>

    {top.length>0?<DistributionChart title={'Топ: '+labels[metric].name.toLowerCase()} unit={labels[metric].unit} items={top.map(group=>({label:(group.kind==='product'?'Товар: ':'Блюдо: ')+group.label,...keyPoint(group.actual,metric)}))}/>:<p className={styles.empty}>Нет данных за этот период.</p>}
    {ranked.length>0&&<ExpansionItem className={styles.details} heading={<>Все съеденные блюда и товары ({ranked.length})</>}>
      <ul className={styles.events}>{ranked.map(group=><li key={group.key}><strong>{group.label}</strong>
        <small>{group.kind==='product'?'Товар':'Блюдо'} · событий: {group.actual.events}</small>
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
  const today=useCurrentLocalDate()
  const initial=getPreset(today,'month')
  const [period,setPeriod]=useState<PeriodKind>('month')
  const [custom,setCustom]=useState<Period>(initial),[draft,setDraft]=useState<Period>(initial),[periodError,setPeriodError]=useState('')
  const [trendKind,setTrendKind]=useState<'actual'|'planned'>('actual'),[rolling,setRolling]=useState(false),[distributionMetric,setDistributionMetric]=useState<NutrientKey>('kcal')
  const [day,setDay]=useState('')
  const dataTrendKind=useDeferredValue(trendKind),dataRolling=useDeferredValue(rolling),dataMetric=useDeferredValue(distributionMetric)
  const trendPending=dataTrendKind!==trendKind||dataRolling!==rolling,metricPending=dataMetric!==distributionMetric
  const [request,setRequest]=useState(0)
  const [confirmed,setConfirmed]=useState<{request:number;period:PeriodKind;custom:Period}|null>(null)
  const [failure,setFailure]=useState<{request:number;message:string}|null>(null),notify=useNotify()
  const requestedRange=period==='custom'?custom:getPreset(today,period)
  const range=requestedRange
  const loaded=useLiveQuery(async()=>{if(!active)return undefined;const period={start:range.start,end:range.end,today,request}
    try{return {...period,meals:await planning.analyticsMeals(period.start,period.end),error:''}}
    catch{return {...period,meals:undefined,error:'Не удалось загрузить записи рациона.'}}
  },[range.start,range.end,today,request,active])
  // Keep the exact already-rendered period when hidden, while unsubscribing
  // the expensive read. On a new selection only its matching generation is valid.
  const [lastLoaded,setLastLoaded]=useState<typeof loaded>()
  if(active&&loaded&&loaded!==lastLoaded)setLastLoaded(loaded)
  const source=active?loaded:lastLoaded
  const result=source?.request===request&&source.start===range.start&&source.end===range.end&&source.today===today?source:undefined
  const calculated=useMemo(()=>{
    if(!result?.meals)return undefined
    try{return {value:buildNutritionAnalytics(result.meals,range.start,range.end),error:''}}
    catch{return {value:undefined,error:'Не удалось рассчитать выбранный период. Проверьте даты.'}}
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
  useEffect(()=>{if(failure)notify(failure.message,'error')},[failure,notify])
  const settings=useLiveQuery(()=>planning.settings(),[])
  const goals=useMemo(()=>analytics&&settings?nutritionGoalAnalytics(analytics,settings.nutritionGoals):undefined,[analytics,settings])
  const catalog=useLiveQuery(async()=>({products:await catalogue.products(),ingredients:await catalogue.ingredients()}),[])
  const popularity=useMemo(()=>result?.meals&&catalog?popularProductsByCategory(result.meals,catalog.products,catalog.ingredients,range.start,range.end):[],[result,catalog,range.start,range.end])
  const focusedDay=day>=range.start&&day<=range.end?day:analytics?.days.filter(d=>d.actual.events>0).at(-1)?.date??analytics?.days.filter(d=>d.planned.events>0).at(-1)?.date??range.end
  const chosen=analytics?.days.find(item=>item.date===focusedDay)
  const noRecords=analytics&&!goals?.hasTargets&&analytics.summary.completion.intended===0&&analytics.summary.actual.events===0&&analytics.summary.planned.events===0
  function choosePeriod(next:PeriodKind){
    if(next==='custom'&&period!=='custom'){setDraft(range);setCustom(range)}
    if(next!==period){setPeriod(next);setRequest(value=>value+1);setPeriodError('');setDay('')}
  }
  function applyCustom(){
    if(!isLocalDate(draft.start)||!isLocalDate(draft.end)||draft.start>draft.end){setPeriodError('Укажите корректные даты. Начало не позже окончания.');return}
    try{dateSeries(draft.start,draft.end)}
    catch{setPeriodError('Выберите период не более '+MAX_ANALYTICS_DAYS+' дней.');return}
    setCustom({...draft});setRequest(value=>value+1);setPeriodError('');setDay('')
  }
  return <section className={styles.screen} aria-label="Графики рациона">
    <Button icon="share" variant="tonal" data-testid="open-period-report" disabled={!reportReady} onClick={()=>{if(!result?.meals||!analytics)return;try{onReport(buildPeriodSummary(result.meals,period,range.start,range.end,today))}catch{notify('Не удалось рассчитать итоги периода.','error')}}}>Итоги периода</Button>
    <Card className={styles.card}>
      <HelpHeading title="Период">Факт из сохранённого дневника, план из текущих настроек КБЖУ. Норма не меняет историю употребления.</HelpHeading>
      <SegmentedControl testId="tour-analytics-period" label="Период графиков" value={period} onChange={choosePeriod} options={[{value:'week',label:'Неделя'},{value:'month',label:'Месяц'},{value:'90',label:'90 дней'},{value:'custom',label:'Свой период'}]}/>
      {period==='custom'&&<form className={styles.periodForm} onSubmit={event=>{event.preventDefault();applyCustom()}} noValidate>
        <FloatingLabel caption={<><RequiredText>С даты</RequiredText></>}><input required type="date" value={draft.start} max={draft.end||undefined} onChange={event=>{setDraft(old=>({...old,start:event.target.value}));setPeriodError('')}} aria-invalid={periodError?true:undefined} aria-describedby={periodError?'analytics-date-error':undefined}/></FloatingLabel>
        <FloatingLabel caption={<><RequiredText>По дату</RequiredText></>}><input required type="date" min={draft.start||undefined} value={draft.end} onChange={event=>{setDraft(old=>({...old,end:event.target.value}));setPeriodError('')}} aria-invalid={periodError?true:undefined} aria-describedby={periodError?'analytics-date-error':undefined}/></FloatingLabel>
        {periodError&&<small id="analytics-date-error" className={styles.error} role="alert">{periodError}</small>}
        <Button icon="check" type="submit" variant="tonal">Применить</Button>
      </form>}
      <strong aria-live="polite">{periodText(range)}</strong>

    </Card>
    {(!result||result.meals&&!calculated)&&<p role="status">Считаем графики…</p>}
    {(result?.error||calculated?.error)&&<p role="alert" className={styles.error}>{result?.error||calculated?.error}</p>}
    {analytics&&goals&&<>
      <Summary analytics={analytics} goals={goals}/>
      {noRecords?<Card className={styles.card}><HelpHeading title="Пока нет данных">Неизвестное количество не показывается как ноль.</HelpHeading><p className={styles.muted}>Добавьте рацион или выберите другой период.</p></Card>:<>
        <Card className={styles.card} aria-label="Энергия по дням">
          <HelpHeading title="Калории · план и факт">Дни без записей и неизвестное значение — не нулевые калории. Для точных значений отдельных дат используйте выбор даты или таблицу.</HelpHeading>
          <TrendChart key={range.start+range.end} title="Калории по дням" unit="ккал" mode="lines" selectedIndex={analytics.days.findIndex(d=>d.date===focusedDay)} points={analytics.days.map(d=>{
            const p=goals.days[d.date]!.target.kcal,a=keyPoint(d.actual,'kcal')
            return {label:d.date,planned:p,actual:a.value,actualPartial:a.partial,actualEstimated:a.estimated,actualEmpty:a.empty,actualEvents:a.events}
          })} onSelect={index=>setDay(analytics.days[index]!.date)}/>

        </Card>
        <Card className={styles.card} aria-label="Динамика КБЖУ">
          <HelpHeading title="Динамика КБЖУ">Среднее по дням с полными записанными значениями за последние 7 дней включительно. Пропуски не добавляют нули.</HelpHeading>
          <SegmentedControl label="Данные динамики" value={trendKind} onChange={setTrendKind} options={[{value:'actual',label:'Факт'},{value:'planned',label:'План'}]}/>
          <SegmentedControl label="Режим динамики" value={rolling?'rolling':'daily'} onChange={value=>setRolling(value==='rolling')} options={[{value:'daily',label:'По дням'},{value:'rolling',label:'Среднее 7 дней'}]}/>
          {trendPending?<p role="status">Обновляем динамику…</p>:<MultiTrendChart key={range.start+range.end} title="КБЖУ по дням" missingValueLabel={dataTrendKind==='planned'?'Норма не задана':undefined} selectedIndex={analytics.days.findIndex(d=>d.date===focusedDay)} onSelect={index=>setDay(analytics.days[index]!.date)} dates={analytics.days.map(d=>d.date)} series={NUTRIENT_KEYS.map(key=>({
            id:key,label:labels[key].name,unit:labels[key].unit==='ккал'?'ккал':'г',values:analytics.days.map(d=>{
              if(dataTrendKind==='planned')return {value:goals.days[d.date]![dataRolling?'rolling7':'target'][key]}
              const avg=d.rolling7.actual[key]
              return dataRolling?{value:avg.average,estimated:avg.estimatedCompleteDays>0,empty:avg.recordedDays===0}:keyPoint(d[dataTrendKind],key)
            })
          }))}/>}

        </Card>
        <Card className={styles.card} aria-label="Соотношение БЖУ">
          <HelpHeading title="Доли энергии из БЖУ">Это приближение из БЖУ, не измеренные калории и не целевые нормы.</HelpHeading>
          {analytics.summary.actual.macroEnergy?<><DistributionChart title="Соотношение энергии из макронутриентов" unit="ккал" donut items={[
            {label:'Белки',value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.proteinPct/100,estimated:true},
            {label:'Жиры',value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.fatPct/100,estimated:true},
            {label:'Углеводы',value:analytics.summary.actual.macroEnergy.kcal*analytics.summary.actual.macroEnergy.carbsPct/100,estimated:true}
          ]}/><p className={styles.muted}>≈ {number.format(analytics.summary.actual.macroEnergy.kcal)} ккал по формуле 4/9/4</p></>:<p className={styles.empty}>Доли недоступны: нет полного набора белков, жиров и углеводов либо их расчётная энергия равна нулю.</p>}
        </Card>
        <Card className={styles.card} aria-label="Календарь питания">
          <h2>Тепловая карта дней</h2>
          <HeatmapChart key={range.start+range.end} title="Калории из дневника, ккал" days={analytics.days.map(d=>({date:d.date,...keyPoint(d.actual,'kcal')}))} selectedDate={focusedDay} onSelect={setDay}/>
          {chosen&&result?.meals&&<DayDetails day={chosen} records={result.meals} catalog={catalog} goals={goals}/>}
        </Card>
        <Card className={styles.card} aria-label="Распределение питания">
          <HelpHeading title="Распределение за период">Сумма известных значений за период, не среднее и не цель.</HelpHeading>
          {metricChoices(distributionMetric,setDistributionMetric,'Показатель распределения')}

          {metricPending?<p role="status">Обновляем распределение…</p>:<><DistributionChart title="По дням недели" firstAtTop unit={labels[dataMetric].unit} items={groupItems(analytics.groups.weekdays,dataMetric)}/>
          <DistributionChart title="По приёмам пищи" unit={labels[dataMetric].unit} items={groupItems(analytics.groups.slots,dataMetric)}/>
          <DistributionChart title="По категориям блюд" unit={labels[dataMetric].unit} items={groupItems(analytics.groups.categories,dataMetric)}/></>}
        </Card>
        <Card className={styles.card} aria-label="Популярные товары по категориям">
          <HelpHeading title="Популярные товары по категориям">По числу подтверждённых употреблений товара, указанного в снимке блюда или съеденного отдельно. Категории — из текущего каталога; история КБЖУ не меняется.</HelpHeading>
          {popularity.length?popularity.map(category=><DistributionChart key={category.label} title={category.label} unit="событий" items={category.products.slice(0,5).map(product=>({label:product.label,value:product.events}))}/>):<p className={styles.empty}>Нет подтверждённых употреблений конкретных товаров.</p>}
        </Card>
        {metricPending?null:<TopFoods analytics={analytics} metric={dataMetric}/>}
        <Completion goals={goals}/>
        {analytics.summary.completion.intended>0&&<MealSchedule analytics={analytics}/>}
        <Completeness analytics={analytics} goals={goals}/>
      </>}
    </>}
  </section>
}
