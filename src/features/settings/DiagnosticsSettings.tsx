import {Card,Button} from '../../ui/components'
import {useNotify} from '../../ui/notify'
import {beginDiagnostic,journal} from '../../infrastructure/diagnostics/journal'
import styles from './BackupSettings.module.css'

export function DiagnosticsSettings(){
 const notify=useNotify()
 function download(){
  const finish=beginDiagnostic('settings','exportJournal')
  let href:string|undefined,anchor:HTMLAnchorElement|undefined
  try{
   const data=journal.export()
   href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}))
   anchor=document.createElement('a');anchor.href=href
   anchor.download='more-food-diagnostics-'+data.exportedAt.replaceAll(':','-').replace(/\.\d{3}Z$/,'Z')+'.json'
   document.body.append(anchor);anchor.click()
   finish('success');notify('Журнал скачан. Проверьте загрузки браузера.')
  }catch{finish('error','unavailable');notify('Не удалось скачать журнал.','error')}
  finally{anchor?.remove();if(href){const url=href;setTimeout(()=>URL.revokeObjectURL(url),60_000)}}
 }
 return <Card variant="outlined" className={styles.section} aria-labelledby="diagnostics-heading">
  <div className={styles.header}><h3 id="diagnostics-heading">Диагностический журнал</h3></div>
  <p>Последние 24 часа: действия и ошибки для поиска неполадок. Без содержимого рецептов, фотографий и других личных данных.</p>
  <Button icon="download" onClick={download}>Скачать журнал</Button>
  <small>Файл остаётся на устройстве. Это не резервная копия.</small>
 </Card>
}
