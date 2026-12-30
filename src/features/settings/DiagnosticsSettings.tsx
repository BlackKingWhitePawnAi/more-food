import {message} from '../../i18n/message'
import {useLocale} from '../../i18n/react'
import {useEffect,useState} from 'react'
import {useErrorReport} from '../diagnostics/ErrorReportProvider'
import {SUPPORT_EMAIL,SUPPORT_AGREEMENT,SUPPORT_AGREEMENT_EMAIL_END} from '../../infrastructure/diagnostics/errorReport'
import {Card,Button,ExpansionItem} from '../../ui/components'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {useNotify} from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import {beginDiagnostic,journal,type DiagnosticMode,type WindowHours} from '../../infrastructure/diagnostics/journal'
import styles from './BackupSettings.module.css'

export function DiagnosticsSettings(){
 const notify=useNotify(),ask=useQuestion(),report=useErrorReport(),{locale,t}=useLocale()
 const [incidents,setIncidents]=useState(()=>journal.recentIncidents()),latest=incidents[0]
 useEffect(()=>{
  const refresh=()=>setIncidents(journal.recentIncidents()),unsubscribe=journal.subscribeIncidents(refresh)
  window.addEventListener('storage',refresh);window.addEventListener('focus',refresh)
  return ()=>{unsubscribe();window.removeEventListener('storage',refresh);window.removeEventListener('focus',refresh)}
 },[])
 const [mode,setMode]=useState(journal.mode),[hours,setHours]=useState<WindowHours>(24)
 const [lastCount,setLastCount]=useState<number>()
 function download(){
  const finish=beginDiagnostic('settings','exportJournal')
  let href:string|undefined,anchor:HTMLAnchorElement|undefined
  try{
   const data=journal.export(hours);setLastCount(data.bounds.count)
   href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}))
   anchor=document.createElement('a');anchor.href=href
   anchor.download='more-food-diagnostics-'+data.exportedAt.replaceAll(':','-').replace(/\.\d{3}Z$/,'Z')+'.json'
   document.body.append(anchor);anchor.click()
   finish('success');notify(message('diagnostics.downloaded'))
  }catch{finish('error','unavailable');notify(message('diagnostics.downloadFailed'),'error')}
  finally{anchor?.remove();if(href){const url=href;setTimeout(()=>URL.revokeObjectURL(url),60_000)}}
 }
 async function clear(){
  if(!await ask({title:t('diagnostics.clearQuestion'),message:t('diagnostics.clearMessage'),confirmLabel:t('common.clear'),cancelLabel:t('common.cancel')}))return
  setLastCount(undefined)
  if(journal.clear()){setIncidents([]);notify(message('diagnostics.cleared'))}
  else notify(message('diagnostics.clearFailed'),'error')
 }
 return <Card variant="outlined" className={styles.section} aria-labelledby="diagnostics-heading">
  <div className={styles.header}><h3 id="diagnostics-heading">{t('diagnostics.title')}</h3></div>
  <FloatingLabel caption={t('diagnostics.level')}><select value={mode} onChange={e=>{const value=e.target.value as DiagnosticMode;journal.setMode(value);setMode(value)}}><option value="basic">{t('diagnostics.basic')}</option><option value="debug">{t('diagnostics.debug')}</option><option value="performance">{t('diagnostics.performance')}</option></select></FloatingLabel>
  <FloatingLabel caption={t('diagnostics.period')}><select value={hours} onChange={e=>{setHours(Number(e.target.value) as WindowHours);setLastCount(undefined)}}><option value="1">{t('diagnostics.hour')}</option><option value="24">{t('diagnostics.day')}</option><option value="168">{t('diagnostics.week')}</option></select></FloatingLabel>
  <Button icon="download" onClick={download}>{t('diagnostics.download')}</Button>
  <Button variant="text" onClick={()=>void clear()}>{t('diagnostics.clear')}</Button>
  {lastCount!==undefined&&<small role="status">{t('diagnostics.lastCount',{count:lastCount})}</small>}
  <small>{t('diagnostics.local')}</small>
  <Button icon="info" variant="tonal" onClick={()=>report?.openManual()}>{t('diagnostics.reportError')}</Button>
  {latest&&<Button variant="text" onClick={()=>report?.openIncident(latest)}>{t('diagnostics.latestError')}</Button>}
  {incidents.length>1&&<ExpansionItem heading={t('diagnostics.recentErrors')}>{incidents.slice(1).map(ref=><Button key={ref.id} variant="text" onClick={()=>report?.openIncident(ref)}>{ref.at} UTC · {ref.code}</Button>)}</ExpansionItem>}
  <ExpansionItem heading={t('diagnostics.supportHeading')}>
   <p>{locale==='ru'?SUPPORT_AGREEMENT:t('diagnostics.supportAgreement')}</p><p>{t('diagnostics.supportContact')} <a href={'mailto:'+SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a>.</p><p>{locale==='ru'?SUPPORT_AGREEMENT_EMAIL_END:t('diagnostics.supportAgreementEnd')}</p>
  </ExpansionItem>
 </Card>
}
