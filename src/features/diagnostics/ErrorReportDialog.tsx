import {useLocale} from '../../i18n/react'
import {message as describeMessage,renderMessage,type MessageInput} from '../../i18n/message'
import {useEffect,useId,useMemo,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import type {IncidentRef} from '../../infrastructure/diagnostics/journal'
import {downloadErrorReport,errorReportMessage,formatDiagnosticUtc,localizeErrorReport,prepareErrorReport,SUPPORT_EMAIL} from '../../infrastructure/diagnostics/errorReport'
import {Button,ExpansionItem,Field} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import styles from './ErrorReportDialog.module.css'

/** No required App providers in the shared content: the same safe report can
 * be opened by the outer React error boundary even if App failed to render. */
function ErrorReportContent({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 const {locale,t}=useLocale()
 const [snapshot,setReport]=useState(()=>prepareErrorReport(incident)),[note,setNote]=useState('')
 const report=useMemo(()=>localizeErrorReport(snapshot,locale),[snapshot,locale])
 const [feedback,setFeedback]=useState<MessageInput>(''),[failed,setFailed]=useState(false),[mailOpen,setMailOpen]=useState(false)
 const release=useRef<(()=>void)|null>(null),message=errorReportMessage(report,note,locale)
 useEffect(()=>{
  const clear=(event:StorageEvent)=>{if(event.key===null||event.key==='more-food:diagnostics:clear-generation:v2'){release.current?.();release.current=null;setReport(prepareErrorReport(incident))}}
  window.addEventListener('storage',clear)
  return ()=>{window.removeEventListener('storage',clear);release.current?.();release.current=null}
 },[incident])
 function download(){
  try{release.current?.();release.current=downloadErrorReport(report);setFailed(false);setFeedback(describeMessage('errorReport.downloaded',{name:report.filename??''}))}
  catch{setFailed(true);setFeedback(describeMessage('errorReport.downloadFailed'))}
 }
 async function copy(value:string,field:'address'|'subject'|'body'){
  try{await navigator.clipboard.writeText(value);setFailed(false);setFeedback(describeMessage(`errorReport.copied.${field}`))}
  catch{setFailed(true);setFeedback(describeMessage('errorReport.copyFailed'))}
 }
 return <div className={styles.content}>
  <div className={styles.summary}>
   <strong>{report.code?t(`errorReport.code.${report.code}`):t('errorReport.manual')}</strong>
   <small>{report.incidentAt?t('errorReport.incidentAt',{date:formatDiagnosticUtc(locale,report.incidentAt)}):t('errorReport.manualAt',{date:formatDiagnosticUtc(locale,report.generatedAt)})}</small>
   {report.available?<><span>{t('errorReport.events',{count:report.count})}</span><small>{report.windowStart&&formatDiagnosticUtc(locale,report.windowStart)} — {report.windowEnd&&formatDiagnosticUtc(locale,report.windowEnd)} UTC</small>
    {(!report.storageAvailable||report.truncatedCount>0)&&<small>{report.truncatedCount>0?t('errorReport.truncated',{count:report.truncatedCount}):t('errorReport.partial')}</small>}</>:<p role="status">{t('errorReport.unavailable')}</p>}
  </div>
  <p>{t('errorReport.privacy')}</p>
  {report.text&&<ExpansionItem data-testid="diagnostics.errorReportDialog.view" heading={t('errorReport.view')}><pre className={styles.preview} tabIndex={0} aria-label={t('errorReport.preview')}>{report.text}</pre></ExpansionItem>}
  <Field label={t('errorReport.whatHappened')} hint={t('errorReport.noteHint')}><textarea data-testid="diagnostics.errorReport.note" value={note} maxLength={800} rows={3} onChange={event=>setNote(event.target.value)}/></Field>
  <div className={styles.address}><span>{t('errorReport.recipient')} <a data-testid="diagnostics.errorReport.email" href={'mailto:'+SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a></span><Button data-testid="diagnostics.errorReportDialog.copyAddress" variant="text" icon="copy" onClick={()=>void copy(SUPPORT_EMAIL,'address')}>{t('errorReport.copyAddress')}</Button></div>
  <div className={styles.actions}>
   {report.available&&<Button data-testid="diagnostics.errorReportDialog.download" icon="download" variant="tonal" onClick={download}>{t('errorReport.download')}</Button>}
   <a data-testid="diagnostics.errorReportDialog.openMail" className={styles.mail} href={message.mailto} onClick={()=>{setMailOpen(true);setFailed(false);setFeedback(describeMessage('errorReport.mailHint'))}}>{t(report.available?'errorReport.openMailFile':'errorReport.openMail')}</a>
  </div>
  {feedback&&<p className={failed?styles.error:styles.feedback} role={failed?'alert':'status'}>{renderMessage(t,feedback)}</p>}
  <ExpansionItem data-testid="diagnostics.errorReportDialog.emailDetails" heading={t('errorReport.emailDetails')} open={mailOpen} onToggle={event=>setMailOpen(event.currentTarget.open)}>
   <Field label={t('errorReport.subject')}><textarea data-testid="diagnostics.errorReportDialog.subject" readOnly value={message.subject} rows={2}/></Field>
   <Button data-testid="diagnostics.errorReportDialog.copySubject" icon="copy" variant="text" onClick={()=>void copy(message.subject,'subject')}>{t('errorReport.copySubject')}</Button>
   <Field label={t('errorReport.body')}><textarea data-testid="diagnostics.errorReportDialog.body" readOnly value={message.body} rows={8}/></Field>
   <Button data-testid="diagnostics.errorReportDialog.copyBody" icon="copy" variant="text" onClick={()=>void copy(message.body,'body')}>{t('errorReport.copyBody')}</Button>
  </ExpansionItem>
  <Button data-testid="diagnostics.errorReportDialog.cancel" variant="text" onClick={onClose}>{t('common.cancel')}</Button>
 </div>
}
export function ErrorReportDialog({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 const {t}=useLocale()
 return <EntityDialogShell testId="settings.diagnostics.dialog" title={t('diagnostics.reportError')} onCancel={onClose} dirtyOnClose={false} operation={{enabled:false}}><ErrorReportContent incident={incident} onClose={onClose}/></EntityDialogShell>
}
/** Native emergency dialog: no App, Question, Notify or Operation provider. */
export function EmergencyErrorReportDialog({incident,onClose}:{incident?:IncidentRef;onClose:()=>void}){
 const {t}=useLocale()
 const ref=useRef<HTMLDialogElement>(null),titleId=useId()
 useEffect(()=>{
  const dialog=ref.current,active=document.activeElement
  if(dialog&&!dialog.open)dialog.showModal()
  return ()=>{if(dialog?.open)dialog.close();if(active instanceof HTMLElement&&active.isConnected)active.focus({preventScroll:true})}
 },[])
 return createPortal(<dialog ref={ref} className={styles.emergency} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();onClose()}}>
  <h2 id={titleId}>{t('diagnostics.reportError')}</h2><ErrorReportContent incident={incident} onClose={onClose}/>
 </dialog>,document.body)
}
