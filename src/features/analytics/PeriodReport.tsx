import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {buildPeriodSummary,countWord,dayStatusLabels,reportAverage,reportDateLabel,reportFilename,reportKcal,reportPeriodLabel,reportTitle,type ReportBlocks,type ReportKind,type PeriodSummary} from '../../domain/analytics/periodSummary'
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

const labels=['Калории','Белки','Жиры','Углеводы']
export function ReportDescription({report,blocks}:{report:PeriodSummary;blocks:ReportBlocks}){
 return <ExpansionItem heading="Итоги текстом" className={styles.description}>
  <p>Дневник питания: {report.recordedDays} из {report.elapsedDays} дней с записями. Полные КБЖУ: {report.completeDays} {countWord(report.completeDays,['день','дня','дней'])}.</p>
  {blocks.nutrition&&<><h3>В среднем за день</h3><p>По дням с полными данными показателя.</p>
   <dl>{NUTRIENT_KEYS.map((key,i)=><div key={key}><dt>{labels[i]}</dt><dd>{reportAverage(report,key)} · дней: {report.averages[key].completeDays}</dd></div>)}</dl></>}
  {(report.kind==='month'||blocks.nutrition)&&<ul className={styles.dayList}>{report.days.map(day=><li key={day.date}><span>{reportDateLabel(day.date)}</span>
   <span>{report.kind==='week'?reportKcal(day):dayStatusLabels[day.status]}</span></li>)}</ul>}
  {blocks.actions&&<p>Действия за период: приготовлений — {report.cookingCount}; записей об употреблении — {report.consumptionCount}.</p>}
 </ExpansionItem>
}

function ReportPreview({report,blocks,busy,setBusy}:{report:PeriodSummary;blocks:ReportBlocks;busy:boolean;setBusy:(value:boolean)=>void}){
 const src=useMemo(()=>reportSvgUrl(createReportSvg(report,blocks)),[report,blocks])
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
   notify(share?'Не удалось поделиться изображением. Попробуйте снова или сохраните PNG.':'Не удалось сохранить изображение. Попробуйте снова.','error')
  }finally{lock.current=false;setBusy(false)}
 }
 return <>
  <figure className={styles.figure}>
   <img key={src+retry} ref={image} src={src} className={styles.preview} alt={reportTitle(report.kind)+'. '+reportPeriodLabel(report)+'. Дневник: '+report.recordedDays+' из '+report.elapsedDays+'; полные КБЖУ: '+report.completeDays+'. Подробности — «Итоги текстом».'}
    width={reportRender.width} height={reportRender.height} data-testid="period-report-preview" onLoad={()=>{setLoaded(src);setFailed('')}} onError={()=>{setFailed(src);notify('Не удалось показать изображение.','error')}}/>
   <figcaption>Предпросмотр PNG · {reportRender.width} × {reportRender.height}</figcaption>
  </figure>
  {failed===src&&<><p role="alert">Не удалось показать изображение.</p><Button variant="outlined" onClick={()=>{setLoaded('');setFailed('');setRetry(n=>n+1)}}>Повторить предпросмотр</Button></>}
  <ReportDescription report={report} blocks={blocks}/>
  <div className={styles.buttons}>
   <Button icon="share" disabled={!ready||busy} onClick={()=>void output(true)}>Поделиться</Button>
   <Button icon="download" variant="outlined" disabled={!ready||busy} onClick={()=>void output(false)}>Сохранить изображение</Button>
  </div>
 </>
}

export function PeriodReport({onBack}:{onBack:()=>void}){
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
 useEffect(()=>{if(failure!==null)notify('Не удалось рассчитать итоги периода.','error')},[failure,notify])
 function chooseKind(next:ReportKind){if(next!==kind){setKind(next);setRevision(value=>value+1)}}
 function navigate(direction:-1|1){
  const date=direction===1?next:previous
  setAnchor(calendarSpan(date,kind).start>=current.start?null:date);setRevision(value=>value+1)
 }
 return <section className={styles.screen} aria-label="Итоги периода">
  <Card className={styles.card}>
   <div className={styles.heading}><IconButton icon="back" label="Назад к графикам" autoFocus onClick={onBack} disabled={busy}/><h2>Итоги периода</h2></div>
   <SegmentedControl label="Период итогов" value={kind} onChange={chooseKind} disabled={busy} options={[{value:'week',label:'Неделя'},{value:'month',label:'Месяц'}]}/>
   <div className={styles.navigation}>
    <IconButton icon="back" label="Предыдущий период" disabled={busy||previous===selected} onClick={()=>navigate(-1)}/>
    <div aria-live="polite"><strong>{reportPeriodLabel({start:span.start,through:today<span.end?today:span.end})}</strong>
     {today<span.end&&<small>Период ещё продолжается</small>}</div>
    <IconButton icon="chevron" label="Следующий период" disabled={busy||span.start>=current.start} onClick={()=>navigate(1)}/>
   </div>
   <div className={styles.options} role="group" aria-label="Блоки изображения">
    <label><input type="checkbox" checked={blocks.nutrition} disabled={busy} onChange={event=>setBlocks(old=>({...old,nutrition:event.target.checked}))}/>КБЖУ</label>
    <label><input type="checkbox" checked={blocks.actions} disabled={busy} onChange={event=>setBlocks(old=>({...old,actions:event.target.checked}))}/>Действия</label>
   </div>
   {(!meals||pending)&&<p role="status">Готовим итоги…</p>}
   {reportError&&<p role="alert">Не удалось рассчитать итоги периода.</p>}
   {!pending&&report&&<ReportPreview report={report} blocks={reportBlocks} busy={busy} setBusy={setBusy}/>}
  </Card>
 </section>
}
