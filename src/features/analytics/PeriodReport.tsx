import {message} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {reportPresentation} from '../../i18n/reportPresentation'
import {useEffect,useMemo,useRef,useState} from 'react'
import {reportFilename,type ReportBlocks,type PeriodSummary} from '../../domain/analytics/periodSummary'
import {reportRender} from '../../design/render-tokens'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {createReportSvg,downloadReport,reportPngFile,reportSvgUrl,shareReport} from '../../infrastructure/analytics/reportImage'
import {Button,Card,ExpansionItem,IconButton} from '../../ui/components'
import {useNotify} from '../../ui/notify'
import styles from './PeriodReport.module.css'

export function ReportDescription({report,blocks}:{report:PeriodSummary;blocks:ReportBlocks}){
 const {locale,t}=useLocale(),p=reportPresentation(locale)
 return <ExpansionItem data-testid="analytics.periodReport.textSummary" heading={t('report.textSummary')} className={styles.description}>
  <p>{t('report.coverageText',{recorded:report.recordedDays,elapsed:report.elapsedDays,days:p.days(report.completeDays)})}</p>
  {blocks.nutrition&&<><h3>{t('report.average')}</h3><p>{t('report.averageText')}</p>
   <dl>{NUTRIENT_KEYS.map(key=><div key={key}><dt>{p.label(key)}</dt><dd>{t('report.averageDays',{value:p.average(report,key),count:report.averages[key].completeDays})}</dd></div>)}</dl></>}
  {(report.kind!=='week'||blocks.nutrition)&&<ul className={styles.dayList}>{report.days.map(day=><li key={day.date}><span>{p.dateLabel(day.date)}</span>
   <span>{report.kind==='week'?p.kcal(day):p.status(day.status)}</span></li>)}</ul>}
  {blocks.actions&&<p>{t('report.actionsText',{cooking:report.cookingCount,consumption:report.consumptionCount})}</p>}
 </ExpansionItem>
}

function ReportPreview({report,blocks,busy,setBusy}:{report:PeriodSummary;blocks:ReportBlocks;busy:boolean;setBusy:(value:boolean)=>void}){
 const {locale,t}=useLocale(),p=reportPresentation(locale)
 const src=useMemo(()=>reportSvgUrl(createReportSvg(report,blocks,locale)),[report,blocks,locale])
 const image=useRef<HTMLImageElement>(null),fileRef=useRef<File|null>(null),lock=useRef(false),download=useRef<(()=>void)|null>(null)
 const [loaded,setLoaded]=useState(''),[failed,setFailed]=useState(''),[retry,setRetry]=useState(0)
 const notify=useNotify()
 useEffect(()=>()=>{download.current?.();download.current=null},[src])
 const ready=loaded===src&&failed!==src
 async function output(share:boolean){
  if(lock.current||!ready||!image.current)return
  lock.current=true;setBusy(true)
  try{
   // Never await before the native share call: user activation is required.
   const file=fileRef.current
   if(!file)return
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
    width={reportRender.width} height={reportRender.height} data-testid="period-report-preview" onLoad={event=>{try{fileRef.current=reportPngFile(event.currentTarget,reportFilename(report));setLoaded(src);setFailed('')}catch{fileRef.current=null;setFailed(src);notify(message('report.imageEncodingFailed'),'error')}}} onError={()=>{fileRef.current=null;setFailed(src);notify(message('report.imageFailed'),'error')}}/>
   {!ready&&failed!==src&&<p role="status">{t('report.imagePreparing')}</p>}
   <figcaption>{t('report.previewDimensions',{width:String(reportRender.width),height:String(reportRender.height)})}</figcaption>
  </figure>
  {failed===src&&<><p role="alert">{t('report.imageFailed')}</p><Button data-testid="analytics.periodReport.retryPreview" variant="outlined" onClick={()=>{setLoaded('');setFailed('');setRetry(n=>n+1)}}>{t('report.retryPreview')}</Button></>}
  <ReportDescription report={report} blocks={blocks}/>
  <div className={styles.buttons}>
   <Button data-testid="analytics.report.share" icon="share" disabled={!ready||busy} onClick={()=>void output(true)}>{t('report.share')}</Button>
   <Button data-testid="analytics.report.save" icon="download" variant="outlined" disabled={!ready||busy} onClick={()=>void output(false)}>{t('report.saveImage')}</Button>
  </div>
 </>
}

const blocks:ReportBlocks={nutrition:true,actions:true}
export function PeriodReport({report,onBack}:{report:PeriodSummary;onBack:()=>void}){
 const {t}=useLocale()
 const [busy,setBusy]=useState(false)
 return <section data-section-content data-section-ready="true" data-testid="analytics.report.screen" className={styles.screen} aria-label={t('report.periodTitle')}>
  <Card className={styles.card}>
   <div className={styles.heading}><IconButton data-testid="analytics.report.back" icon="back" label={t('report.backCharts')} autoFocus onClick={onBack} disabled={busy}/><h2>{t('report.periodTitle')}</h2></div>
   <ReportPreview report={report} blocks={blocks} busy={busy} setBusy={setBusy}/>
  </Card>
 </section>
}
