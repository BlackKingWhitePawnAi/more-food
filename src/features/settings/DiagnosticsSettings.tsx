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
 const notify=useNotify(),ask=useQuestion(),report=useErrorReport()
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
   finish('success');notify('Журнал скачан. Проверьте загрузки браузера.')
  }catch{finish('error','unavailable');notify('Не удалось скачать журнал.','error')}
  finally{anchor?.remove();if(href){const url=href;setTimeout(()=>URL.revokeObjectURL(url),60_000)}}
 }
 async function clear(){
  if(!await ask({title:'Очистить диагностический журнал?',message:'Действия и ошибки из журнала будут удалены. Рецепты и другие данные приложения не изменятся.',confirmLabel:'Очистить',cancelLabel:'Отмена'}))return
  setLastCount(undefined)
  if(journal.clear()){setIncidents([]);notify('Журнал очищен.')}
  else notify('Не удалось полностью очистить журнал.','error')
 }
 return <Card variant="outlined" className={styles.section} aria-labelledby="diagnostics-heading">
  <div className={styles.header}><h3 id="diagnostics-heading">Диагностический журнал</h3></div>
  <FloatingLabel caption="Уровень диагностики"><select value={mode} onChange={e=>{const value=e.target.value as DiagnosticMode;journal.setMode(value);setMode(value)}}><option value="basic">Основной</option><option value="debug">Подробный</option><option value="performance">Производительность (до закрытия)</option></select></FloatingLabel>
  <FloatingLabel caption="Период выгрузки"><select value={hours} onChange={e=>{setHours(Number(e.target.value) as WindowHours);setLastCount(undefined)}}><option value="1">1 час</option><option value="24">24 часа</option><option value="168">7 суток</option></select></FloatingLabel>
  <Button icon="download" onClick={download}>Скачать журнал</Button>
  <Button variant="text" onClick={()=>void clear()}>Очистить журнал</Button>
  {lastCount!==undefined&&<small role="status">В последней выгрузке: {lastCount} событий.</small>}
  <small>Файл остаётся на устройстве. Это не резервная копия.</small>
  <Button icon="info" variant="tonal" onClick={()=>report?.openManual()}>Сообщить об ошибке</Button>
  {latest&&<Button variant="text" onClick={()=>report?.openIncident(latest)}>Последняя техническая ошибка</Button>}
  {incidents.length>1&&<ExpansionItem heading="Другие недавние ошибки">{incidents.slice(1).map(ref=><Button key={ref.id} variant="text" onClick={()=>report?.openIncident(ref)}>{ref.at} UTC · {ref.code}</Button>)}</ExpansionItem>}
  <ExpansionItem heading="Поддержка и пользовательское соглашение">
   <p>{SUPPORT_AGREEMENT}</p><p>Для обращений, обратной связи и сообщений о технических ошибках: <a href={'mailto:'+SUPPORT_EMAIL}>{SUPPORT_EMAIL}</a>.</p><p>{SUPPORT_AGREEMENT_EMAIL_END}</p>
  </ExpansionItem>
 </Card>
}
