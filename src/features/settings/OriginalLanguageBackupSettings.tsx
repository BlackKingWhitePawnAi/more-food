import {useRef,useState,type ChangeEvent} from 'react'
import {useLocale} from '../../i18n/react'
import {message} from '../../i18n/message'
import {originalTextStorage,ORIGINAL_TEXT_ARCHIVE_MAX_BYTES} from '../../i18n/free-text/storage'
import {trackAppOperation,hasBusyAppOperation} from '../../app/updateGuard'
import {downloadJsonFile} from '../../ui/downloadJson'
import {useNotify} from '../../ui/notify'
import {ExpansionItem} from '../../ui/ExpansionItem'
import {Button} from '../../ui/components'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import styles from './BackupSettings.module.css'

/** Separate durable annotations export. Never enters the culinary V1–17
 * backup/restore transaction; conflicting local metadata is preserved. */
export function OriginalLanguageBackupSettings({disabled=false,onBusyChange}:{disabled?:boolean;onBusyChange?:(busy:boolean)=>void}){
 const {t}=useLocale(),notify=useNotify(),input=useRef<HTMLInputElement>(null),inFlight=useRef(false)
 const [busy,setBusy]=useState(false)
 const locked=busy||disabled
 async function run(operation:()=>Promise<void>){
  if(disabled||inFlight.current||hasBusyAppOperation())return
  inFlight.current=true;setBusy(true);onBusyChange?.(true)
  try{await trackAppOperation(operation)}
  catch{notify(message('sourceLanguage.archiveFailed'),'error')}
  finally{inFlight.current=false;setBusy(false);onBusyChange?.(false)}
 }
 function download(){void run(async()=>{
  const archive=await originalTextStorage.exportAnnotations()
  if(!archive){notify(message('sourceLanguage.archiveFailed'),'error');return}
  downloadJsonFile(JSON.stringify(archive,null,2),'more-food-original-languages-'+new Date().toISOString().replaceAll(':','-').replace(/\.\d{3}Z$/,'Z')+'.json')
  notify(message('sourceLanguage.archiveDownloaded'))
 })}
 function importFile(event:ChangeEvent<HTMLInputElement>){
  const file=event.currentTarget.files?.[0];event.currentTarget.value=''
  if(!file)return
  void run(async()=>{
   if(file.size>ORIGINAL_TEXT_ARCHIVE_MAX_BYTES){notify(message('sourceLanguage.archiveTooLarge'),'error');return}
   let parsed:unknown
   try{parsed=JSON.parse(await file.text())}catch{notify(message('sourceLanguage.archiveInvalid'),'error');return}
   const result=await originalTextStorage.importAnnotations(parsed)
   if(!result){notify(message('sourceLanguage.archiveInvalid'),'error');return}
   notify(message('sourceLanguage.archiveImported',result))
  })
 }
 return <ExpansionItem heading={t('sourceLanguage.archiveTitle')} data-testid="original-language-backup">
  <div className={styles.header}><InfoBadgePopover variant="question" label={t('sourceLanguage.archiveTitle')}>{t('sourceLanguage.archiveHelp')}</InfoBadgePopover></div>
  <div className={styles.actions}>
   <Button data-testid="settings.originalLanguageBackupSettings.archiveDownload" variant="tonal" icon="download" disabled={locked} onClick={download}>{t('sourceLanguage.archiveDownload')}</Button>
   <Button data-testid="settings.originalLanguageBackupSettings.archiveImport" variant="secondary" icon="upload" disabled={locked} onClick={()=>input.current?.click()}>{t('sourceLanguage.archiveImport')}</Button>
   <input hidden ref={input} type="file" accept=".json,application/json" disabled={locked} aria-label={t('sourceLanguage.archiveImport')} data-testid="original-language-import-file" onChange={importFile}/>
  </div>
 </ExpansionItem>
}
