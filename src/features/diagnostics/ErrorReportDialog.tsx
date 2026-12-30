import {useEffect,useId,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {IncidentRef} from '../../infrastructure/diagnostics/journal'
import {downloadErrorReport,errorReportMessage,prepareErrorReport,SUPPORT_EMAIL} from '../../infrastructure/diagnostics/errorReport'
import {Button,ExpansionItem,Field} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import styles from './ErrorReportDialog.module.css'

/** No provider dependencies in the shared content: the same safe report can
 * be opened by the outer React error boundary even if App failed to render. */
function ErrorReportContent({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 const [report,setReport]=useState(()=>prepareErrorReport(incident)),[note,setNote]=useState('')
 const [feedback,setFeedback]=useState(''),[failed,setFailed]=useState(false),[mailOpen,setMailOpen]=useState(false)
 const release=useRef<(()=>void)|null>(null),message=errorReportMessage(report,note)
 useEffect(()=>{
  const clear=(event:StorageEvent)=>{if(event.key===null||event.key==='more-food:diagnostics:clear-generation:v2'){release.current?.();release.current=null;setReport(prepareErrorReport(incident))}}
  window.addEventListener('storage',clear)
  return ()=>{window.removeEventListener('storage',clear);release.current?.();release.current=null}
 },[incident])
 function download(){
  try{release.current?.();release.current=downloadErrorReport(report);setFailed(false);setFeedback('Файл подготовлен: '+report.filename+'. Проверьте загрузки браузера и прикрепите его к письму вручную.')}
  catch{setFailed(true);setFeedback('Не удалось скачать отчёт. Повторите попытку или откройте почту без файла.')}
 }
 async function copy(value:string,label:string){
  try{await navigator.clipboard.writeText(value);setFailed(false);setFeedback('Скопировано: '+label+'.')}
  catch{setFailed(true);setFeedback('Не удалось скопировать. Выделите текст письма вручную.')}
 }
 return <div className={styles.content}>
  <div className={styles.summary}>
   <strong>{report.description}</strong>
   <small>{report.incidentAt?'Инцидент (UTC): '+report.incidentAt:'Ручное обращение (UTC): '+report.generatedAt}</small>
   {report.available?<><span>Событий: {report.count} · 1 час</span><small>{report.windowStart} — {report.windowEnd}</small>
    {(!report.storageAvailable||report.truncatedCount>0)&&<small>Журнал может быть неполным. {report.truncatedCount>0?'Усечено событий: '+report.truncatedCount+'.':''}</small>}</>:<p role="status">Диагностический отчёт недоступен. Можно написать письмо без файла.</p>}
  </div>
  <p>Отчёт остаётся на устройстве, пока вы не решите передать его разработчику. Почтовый клиент не прикрепляет файл автоматически и не отправляет письмо без вашего действия.</p>
  {report.text&&<ExpansionItem heading="Посмотреть отчёт"><pre className={styles.preview} tabIndex={0} aria-label="Содержимое TXT-отчёта">{report.text}</pre></ExpansionItem>}
  <Field label="Что происходило" hint="Можно оставить пустым. Текст попадёт только в заготовку письма."><textarea value={note} maxLength={800} rows={3} onChange={event=>setNote(event.target.value)}/></Field>
  <div className={styles.address}><span>Получатель: <a href={'mailto:'+SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a></span><Button variant="text" icon="copy" onClick={()=>void copy(SUPPORT_EMAIL,'Адрес')}>Копировать адрес</Button></div>
  <div className={styles.actions}>
   {report.available&&<Button icon="download" variant="tonal" onClick={download}>1. Скачать отчёт</Button>}
   <a className={styles.mail} href={message.mailto} onClick={()=>{setMailOpen(true);setFailed(false);setFeedback('Если почтовый клиент не открылся, скопируйте адрес, тему и текст ниже. Прикрепите TXT вручную, если он доступен.')}}>{report.available?'2. Открыть почту':'Открыть почту'}</a>
  </div>
  {feedback&&<p className={failed?styles.error:styles.feedback} role={failed?'alert':'status'}>{feedback}</p>}
  <ExpansionItem heading="Тема и текст письма" open={mailOpen} onToggle={event=>setMailOpen(event.currentTarget.open)}>
   <Field label="Тема"><textarea readOnly value={message.subject} rows={2}/></Field>
   <Button icon="copy" variant="text" onClick={()=>void copy(message.subject,'Тема')}>Копировать тему</Button>
   <Field label="Текст письма"><textarea readOnly value={message.body} rows={8}/></Field>
   <Button icon="copy" variant="text" onClick={()=>void copy(message.body,'Текст')}>Копировать текст</Button>
  </ExpansionItem>
  <Button variant="text" onClick={onClose}>Отмена</Button>
 </div>
}
export function ErrorReportDialog({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 return <EntityDialogShell title="Сообщить об ошибке" onCancel={onClose} dirtyOnClose={false} operation={{enabled:false}}><ErrorReportContent incident={incident} onClose={onClose}/></EntityDialogShell>
}
/** Native emergency dialog: no App, Question, Notify or Operation provider. */
export function EmergencyErrorReportDialog({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 const ref=useRef<HTMLDialogElement>(null),titleId=useId()
 useEffect(()=>{
  const dialog=ref.current,active=document.activeElement
  if(dialog&&!dialog.open)dialog.showModal()
  return ()=>{if(dialog?.open)dialog.close();if(active instanceof HTMLElement&&active.isConnected)active.focus({preventScroll:true})}
 },[])
 return createPortal(<dialog ref={ref} className={styles.emergency} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();onClose()}}>
  <h2 id={titleId}>Сообщить об ошибке</h2><ErrorReportContent incident={incident} onClose={onClose}/>
 </dialog>,document.body)
}
