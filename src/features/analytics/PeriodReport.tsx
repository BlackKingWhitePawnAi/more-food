import {useEffect,useMemo,useRef,useState} from 'react'
import {countWord,dayStatusLabels,reportAverage,reportDateLabel,reportFilename,reportKcal,reportPeriodLabel,reportTitle,type ReportBlocks,type PeriodSummary} from '../../domain/analytics/periodSummary'
import {reportRender} from '../../design/render-tokens'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {createReportSvg,downloadReport,reportPngFile,reportSvgUrl,shareReport} from '../../infrastructure/analytics/reportImage'
import {Button,Card,ExpansionItem,IconButton} from '../../ui/components'
import {useNotify} from '../../ui/notify'
import styles from './PeriodReport.module.css'

const labels=['Калории','Белки','Жиры','Углеводы']
export function ReportDescription({report,blocks}:{report:PeriodSummary;blocks:ReportBlocks}){
 return <ExpansionItem heading="Итоги текстом" className={styles.description}>
  <p>Дневник питания: {report.recordedDays} из {report.elapsedDays} дней с записями. Полные КБЖУ: {report.completeDays} {countWord(report.completeDays,['день','дня','дней'])}.</p>
  {blocks.nutrition&&<><h3>В среднем за день</h3><p>По дням с полными данными показателя.</p>
   <dl>{NUTRIENT_KEYS.map((key,i)=><div key={key}><dt>{labels[i]}</dt><dd>{reportAverage(report,key)} · дней: {report.averages[key].completeDays}</dd></div>)}</dl></>}
  {(report.kind!=='week'||blocks.nutrition)&&<ul className={styles.dayList}>{report.days.map(day=><li key={day.date}><span>{reportDateLabel(day.date)}</span>
   <span>{report.kind==='week'?reportKcal(day):dayStatusLabels[day.status]}</span></li>)}</ul>}
  {blocks.actions&&<p>Действия за период: приготовлений — {report.cookingCount}; записей об употреблении — {report.consumptionCount}.</p>}
 </ExpansionItem>
}

function ReportPreview({report,blocks,busy,setBusy}:{report:PeriodSummary;blocks:ReportBlocks;busy:boolean;setBusy:(value:boolean)=>void}){
 const src=useMemo(()=>reportSvgUrl(createReportSvg(report,blocks)),[report,blocks])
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
   notify(share?'Не удалось поделиться изображением. Попробуйте снова или сохраните PNG.':'Не удалось сохранить изображение. Попробуйте снова.','error')
  }finally{lock.current=false;setBusy(false)}
 }
 return <>
  <figure className={styles.figure}>
   <img key={src+retry} ref={image} src={src} className={styles.preview} alt={reportTitle(report.kind)+'. '+reportPeriodLabel(report)+'. Дневник: '+report.recordedDays+' из '+report.elapsedDays+'; полные КБЖУ: '+report.completeDays+'. Подробности — «Итоги текстом».'}
    width={reportRender.width} height={reportRender.height} data-testid="period-report-preview" onLoad={event=>{try{fileRef.current=reportPngFile(event.currentTarget,reportFilename(report));setLoaded(src);setFailed('')}catch{fileRef.current=null;setFailed(src);notify('Не удалось создать изображение.','error')}}} onError={()=>{setFailed(src);notify('Не удалось показать изображение.','error')}}/>
   {!ready&&failed!==src&&<p role="status">Готовим изображение…</p>}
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

const blocks:ReportBlocks={nutrition:true,actions:true}
export function PeriodReport({report,onBack}:{report:PeriodSummary;onBack:()=>void}){
 const [busy,setBusy]=useState(false)
 return <section className={styles.screen} aria-label="Итоги периода">
  <Card className={styles.card}>
   <div className={styles.heading}><IconButton icon="back" label="Назад к графикам" autoFocus onClick={onBack} disabled={busy}/><h2>Итоги периода</h2></div>
   <ReportPreview report={report} blocks={blocks} busy={busy} setBusy={setBusy}/>
  </Card>
 </section>
}
