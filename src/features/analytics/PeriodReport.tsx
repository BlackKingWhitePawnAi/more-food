import {message} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {reportPresentation} from '../../i18n/reportPresentation'
import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {buildPeriodSummary,reportFilename,type ReportBlocks,type ReportKind,type PeriodSummary} from '../../domain/analytics/periodSummary'
import {reportRender} from '../../design/render-tokens'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {createReportSvg,downloadReport,reportPngFile,reportSvgUrl,shareReport} from '../../infrastructure/analytics/reportImage'
import {planning} from '../../infrastructure/planning/repository'
import {Button,Card,ExpansionItem,IconButton} from '../../ui/components'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {useNotify} from '../../ui/notify'
import {calendarSpan,shiftCalendarDate} from '../planning/calendar'
import {useCurrentLocalDate} from '../planning/common'
import styles from './PeriodReport.module.css'

export function ReportDescription({report,blocks}:{report:PeriodSummary;blocks:ReportBlocks}){
 const {locale,t}=useLocale(),p=reportPresentation(locale)
 return <ExpansionItem heading={t('report.textSummary')} className={styles.description}>
  <p>{t('report.coverageText',{recorded:report.recordedDays,elapsed:report.elapsedDays,days:p.days(report.completeDays)})}</p>
  {blocks.nutrition&&<><h3>{t('report.average')}</h3><p>{t('report.averageText')}</p>
   <dl>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{p.label(key)}</dt><dd>{t('report.averageDays',{value:p.average(report,key),count:report.averages[key].completeDays})}</dd></div>)}</dl></>}
  {(report.kind==='month'||blocks.nutrition)&&<ul className={styles.dayList}>{report.days.map(day=><li key={day.date}><span>{p.dateLabel(day.date)}</span>
   <span>{report.kind==='week'?p.kcal(day):p.status(day.status)}</span></li>)}</ul>}
  {blocks.actions&&<p>{t('report.actionsText',{cooking:report.cookingCount,consumption:report.consumptionCount})}</p>}
 </ExpansionItem>
}

function ReportPreview({report,blocks,busy,setBusy}:{report:PeriodSummary;blocks:ReportBlocks;busy:boolean;setBusy:(value:boolean)=>void}){
 const {locale,t}=useLocale(),p=reportPresentation(locale)
 const src=useMemo(()=>reportSvgUrl(createReportSvg(report,blocks,locale)),[report,blocks,locale])
 const image=useRef<HTMLImageElement>(null),lock=useRef(false),download=useRef<(()=>void)|null>(null)
 const [loaded,setLoaded]=useState(''),[failed,setFailed]=useState(''),[retry,setRetry]=useState(0)
 const notify=useNotify()
 useEffect(()=>()=>{download.current?.();download.current=null},[src])
 const ready=loaded===src&&failed!==src
 async function output(share:boolean){
  if(lock.current||!ready||!image.current)return
  lock.current=true;setBusy(true)
  try{
   // Never await before the native share call: user activation is required.
   const file=reportPngFile(image.current,reportFilename(report))
   if(share){
    const result=await shareReport(file)
    if(result==='shared'||result==='cancelled')return
   }
   download.current?.()
   download.current=downloadReport(file)
  }catch{
   notify(message(share?'report.shareFailed':'report.saveFailed'),'error')
  }finally{lock.current=false;setBusy(false)}
 }
 return <>
  <figure className={styles.figure}>
   <img key={src+retry} ref={image} src={src} className={styles.preview} alt={t('report.previewAlt',{title:p.title(report.kind),period:p.period(report),recorded:report.recordedDays,elapsed:report.elapsedDays,complete:report.completeDays})}
    width={reportRender.width} height={reportRender.height} data-testid="period-report-preview" onLoad={()=>{setLoaded(src);setFailed('')}} onError={()=>{setFailed(src);notify(message('report.imageFailed'),'error')}}/>
   <figcaption>{t('report.previewDimensions',{width:String(reportRender.width),height:String(reportRender.height)})}</figcaption>
  </figure>
  {failed===src&&<><p role="alert">{t('report.imageFailed')}</p><Button variant="outlined" onClick={()=>{setLoaded('');setFailed('');setRetry(n=>n+1)}}>{t('report.retryPreview')}</Button></>}
  <ReportDescription report={report} blocks={blocks}/>
  <div className={styles.buttons}>
   <Button icon="share" disabled={!ready||busy} onClick={()=>void output(true)}>{t('report.share')}</Button>
   <Button icon="download" variant="outlined" disabled={!ready||busy} onClick={()=>void output(false)}>{t('report.saveImage')}</Button>
  </div>
 </>
}

export function PeriodReport({onBack}:{onBack:()=>void}){
 const {locale,t}=useLocale(),p=reportPresentation(locale)
 const today=useCurrentLocalDate(),[kind,setKind]=useState<ReportKind>('week'),[anchor,setAnchor]=useState<string|null>(null)
 const [revision,setRevision]=useState(0)
 const [confirmed,setConfirmed]=useState<{revision:number;kind:ReportKind;anchor:string|null}|null>(null)
 const [failure,setFailure]=useState<number|null>(null),notify=useNotify()
 const [blocks,setBlocks]=useState<ReportBlocks>({nutrition:true,actions:true}),[busy,setBusy]=useState(false)
 const reportKind=useDeferredValue(kind),reportAnchor=useDeferredValue(anchor),reportBlocks=useDeferredValue(blocks)
 const reportRevision=useDeferredValue(revision)
 const pending=reportRevision!==revision||reportKind!==kind||reportAnchor!==anchor||reportBlocks!==blocks
 const reportSelected=reportAnchor&&reportAnchor<today?reportAnchor:today
 const reportSpan=calendarSpan(reportSelected,reportKind)
 const selected=anchor&&anchor<today?anchor:today
 const span=calendarSpan(selected,kind),current=calendarSpan(today,kind)
 const next=shiftCalendarDate(selected,kind,1),previous=shiftCalendarDate(selected,kind,-1)
 const meals=useLiveQuery(async()=>{try{return {value:await planning.meals()}}catch{return {error:true}}},[])
 const calculated=useMemo(()=>{
  if(!meals?.value)return undefined
  try{return {value:buildPeriodSummary(meals.value,reportKind,reportSpan.start,reportSpan.end,today)}}catch{return {error:true}}
 },[meals,reportKind,reportSpan.start,reportSpan.end,today])
 const report=calculated?.value
 const reportError=!pending&&Boolean(meals?.error||calculated?.error)
 if(!pending&&report&&confirmed?.revision!==revision)setConfirmed({revision,kind,anchor})
 if(reportError&&failure!==revision){
  setFailure(revision)
  if(confirmed&&(confirmed.kind!==kind||confirmed.anchor!==anchor)){
   setKind(confirmed.kind);setAnchor(confirmed.anchor)
  }
 }
 useEffect(()=>{if(failure!==null)notify(message('report.calcFailed'),'error')},[failure,notify])
 function chooseKind(next:ReportKind){if(next!==kind){setKind(next);setRevision(value=>value+1)}}
 function navigate(direction:-1|1){
  const date=direction===1?next:previous
  setAnchor(calendarSpan(date,kind).start>=current.start?null:date);setRevision(value=>value+1)
 }
 return <section className={styles.screen} aria-label={t('report.periodTitle')}>
  <Card className={styles.card}>
   <div className={styles.heading}><IconButton icon="back" label={t('report.backCharts')} autoFocus onClick={onBack} disabled={busy}/><h2>{t('report.periodTitle')}</h2></div>
   <SegmentedControl label={t('report.choosePeriod')} value={kind} onChange={chooseKind} disabled={busy} options={[{value:'week',label:t('analytics.week')},{value:'month',label:t('analytics.month')}]}/>
   <div className={styles.navigation}>
    <IconButton icon="back" label={t('report.previousPeriod')} disabled={busy||previous===selected} onClick={()=>navigate(-1)}/>
    <div aria-live="polite"><strong>{p.period({start:span.start,through:today<span.end?today:span.end})}</strong>
     {today<span.end&&<small>{t('report.periodOngoing')}</small>}</div>
    <IconButton icon="chevron" label={t('report.nextPeriod')} disabled={busy||span.start>=current.start} onClick={()=>navigate(1)}/>
   </div>
   <div className={styles.options} role="group" aria-label={t('report.imageBlocks')}>
    <label><input type="checkbox" checked={blocks.nutrition} disabled={busy} onChange={event=>setBlocks(old=>({...old,nutrition:event.target.checked}))}/>{t('report.nutritionBlock')}</label>
    <label><input type="checkbox" checked={blocks.actions} disabled={busy} onChange={event=>setBlocks(old=>({...old,actions:event.target.checked}))}/>{t('report.actionsBlock')}</label>
   </div>
   {(!meals||pending)&&<p role="status">{t('report.loading')}</p>}
   {reportError&&<p role="alert">{t('report.calcFailed')}</p>}
   {!pending&&report&&<ReportPreview report={report} blocks={reportBlocks} busy={busy} setBusy={setBusy}/>}
  </Card>
 </section>
}
