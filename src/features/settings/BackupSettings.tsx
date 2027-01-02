import {downloadJsonFile} from '../../ui/downloadJson'
import type {MessageKey} from '../../i18n/types'
import {useLocale} from '../../i18n/react'
import {formatBackupScheduleDateTime} from '../../i18n/backupSchedule'
import {backupFailureMessage} from '../../i18n/backupFailure'
import {notificationFailureMessage} from '../../i18n/notificationFailure'
import {message as describeMessage,renderMessage,type MessageInput} from '../../i18n/message'
import {i18nPreviewEnabled} from '../../i18n/locale'
import {beginDiagnostic} from '../../infrastructure/diagnostics/journal'
import { useId, useState, type ChangeEvent } from 'react'
import type Dexie from 'dexie'
import {useLiveQuery} from 'dexie-react-hooks'
import {NotificationRepository} from '../../infrastructure/notifications/repository'
import type {MoreFoodDatabase} from '../../infrastructure/catalogue/repository'
import {defaultBackupSchedule,type BackupSchedule} from '../../domain/notifications'
import {FloatingLabel} from '../../ui/FloatingLabel'
import { MAX_BACKUP_BYTES, BackupError } from '../../infrastructure/backup/format'
import { exportPlanningBackup, inspectPlanningBackup, restorePlanningBackup } from '../../infrastructure/backup/planningBackup'
import styles from './BackupSettings.module.css'
import { Badge, Button, Card } from '../../ui/components'
import { RequiredText } from '../../ui/RequiredText'
import { trackAppOperation } from '../../app/updateGuard'
import { useNotify } from '../../ui/notify'

interface Preview {
  text: string
  name: string
  sourceVersion: number
  exportedAt: string
  counts: readonly { messageKey: Extract<MessageKey, `backup.count.${string}`>; count: number }[]
}

function downloadJson(text:string):void{
  downloadJsonFile(text,'more-food-backup-' + new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, 'Z') + '.json')
}


export function BackupSettings({ db, onRestored, onBusyChange,restoreBlocked,canRestore }: { db: Dexie; onRestored?: () => void; onBusyChange?: (busy: boolean) => void; restoreBlocked?:boolean; canRestore?:()=>boolean }) {
  const notify = useNotify()
  const {preference,changePreference,t,locale}=useLocale()
  const reminders=new NotificationRepository(db as MoreFoodDatabase)
  const settings=useLiveQuery(()=>reminders.settings(),[db])
  const schedule=settings?.backupSchedule??defaultBackupSchedule()
  const [preview, setPreview] = useState<Preview>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusyState] = useState(false)
  function setBusy(value: boolean) { setBusyState(value); onBusyChange?.(value) }
  const [notice, setBackupNoticeKey] = useState<''|'backup.downloadNotice'|'backup.restored'>('')
  const [error, setError] = useState<MessageInput>('')
  const [fileError,setFileError]=useState<MessageInput>('')
  const fileErrorId=useId()
  
  async function exportFile() {
    setBusy(true)
    setBackupNoticeKey('')
    setError('')
    try {
      const exportedAt=new Date().toISOString()
      downloadJson(await trackAppOperation(()=>exportPlanningBackup(db,exportedAt,true,i18nPreviewEnabled?preference:undefined)))
      try{await trackAppOperation(()=>reminders.markBackupExported(exportedAt))}catch{notify(describeMessage('backup.schedule.exportDateFailed'),'error')}
      setBackupNoticeKey('backup.downloadNotice')
      notify(describeMessage('backup.downloadToast'))
    } catch (cause) {
      const message = backupFailureMessage(cause)
      setError(message); notify(message, 'error')
    } finally { setBusy(false) }
  }
  
  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    setPreview(undefined)
    setConfirmed(false)
    setBackupNoticeKey('')
    setError('')
    setFileError('')
    if (!file) return
    const finish=beginDiagnostic('settings','inspectBackup')
    setBusy(true)
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new BackupError(t('backup.tooLarge'),{kind:'tooLarge'})
      const text = await trackAppOperation(()=>file.text())
      const { sourceVersion, exportedAt, data } = inspectPlanningBackup(text)
      setPreview({
        text, name: file.name, sourceVersion, exportedAt,
        counts: [
          { messageKey: 'backup.count.ingredients', count: data.ingredients.length },
          { messageKey: 'backup.count.products', count: data.products.length },
          { messageKey: 'backup.count.photos', count: data.photos.length },
          { messageKey: 'backup.count.recipes', count: data.recipes.length },
          { messageKey: 'backup.count.recipeItems', count: data.recipeItems.length },
          {messageKey:'backup.count.venues',count:data.venues.length},
          {messageKey:'backup.count.menuImports',count:data.menuImports.length},
          { messageKey: 'backup.count.mealPlans', count: data.mealPlans.length },
          { messageKey: 'backup.count.cookedBatches', count: data.cookedBatches.length },
          { messageKey: 'backup.count.stockLots', count: data.stockLots.length },
          { messageKey: 'backup.count.stockOperations', count: data.stockOperations.length },
          { messageKey: 'backup.count.receiptImports', count: data.receiptImports.length },
          { messageKey: 'backup.count.receiptAliases', count: data.receiptAliases.length },
          {messageKey:'backup.count.cookingSeries',count:data.cookingSeries.length},
          { messageKey: 'backup.count.settings', count: data.settings.length },
          { messageKey: 'backup.count.shareTransfers', count: data.shareTransfers.length },
          {messageKey:'backup.count.notifications',count:data.notifications.length},
        ],
      });finish('success')
    } catch (cause) {
      finish('error','invalid')
      const message = backupFailureMessage(cause,'file')
      setFileError(message); notify(message, 'error')
    } finally { setBusy(false) }
  }
  
  async function restore() {
    if (!preview || !confirmed || busy) return
    if(restoreBlocked||canRestore?.()===false){notify(describeMessage('backup.busyOperations'),"info");return}
    setBusy(true)
    setError('')
    setBackupNoticeKey('')
    try {
      // The exact selected file is revalidated by restore before the IDB transaction.
      const restoredLocale=await trackAppOperation(()=>restorePlanningBackup(db, preview.text))
      if(restoredLocale&&!changePreference(restoredLocale))notify(describeMessage('backup.localeUnsaved'),'info')
    } catch (cause) {
      const message = backupFailureMessage(cause,'restore')
      setError(message); notify(message, 'error')
      setBusy(false)
      return
    }
    setPreview(undefined)
    setConfirmed(false)
    setBackupNoticeKey('backup.restored')
    notify(describeMessage('backup.restored'))
    setBusy(false)
    onRestored?.()
  }
  
  function cancelPreview() {
    setPreview(undefined)
    setConfirmed(false)
    setError('')
    setBackupNoticeKey('')
  }
  
  return <Card variant="outlined" className={styles.section} aria-labelledby="backup-heading" aria-busy={busy}>
    <div className={styles.header}><h3 id="backup-heading">{t('backup.title')}</h3></div>
    <p>{t('backup.storageHint')}</p>
    <Button data-testid="settings.backup.download" icon="download" disabled={busy} onClick={() => void exportFile()}>{t('backup.download')}</Button>
    {settings&&<BackupScheduleEditor key={JSON.stringify([schedule.enabled,schedule.days,schedule.time])} schedule={schedule} remindersEnabled={settings.enabled} disabled={busy} onSave={value=>reminders.saveBackupSchedule(value)}/>}
    <label className={styles.fileLabel}>
      {t('backup.choose')}
      <input data-testid="settings.backup.choose" type="file" accept=".json,application/json" disabled={busy} aria-invalid={Boolean(fileError)} aria-describedby={fileError?fileErrorId:undefined} onChange={event => void selectFile(event)} />
      {fileError&&<small id={fileErrorId} data-testid="backup-error" className="mf-field-error" aria-hidden="true">{renderMessage(t,fileError)}</small>}
    </label>
    {preview && <div className={styles.preview}>
      <Badge tone="success" icon="check">{t('backup.verified')}</Badge><strong>{t('backup.verifiedFile',{name:preview.name})}</strong>
      <p>{t('backup.date',{date:new Date(preview.exportedAt).toLocaleString(locale)})}</p>
      <dl className={styles.counts}>
        {preview.counts.map(({ messageKey, count }) => <div key={messageKey}><dt>{t(messageKey)}</dt><dd>{new Intl.NumberFormat(locale).format(count)}</dd></div>)}
      </dl>
      {preview.sourceVersion < 7 && <p>{t('backup.old')}</p>}
      <p className={styles.warning}>{t('backup.warning')}</p>
      <label className={styles.confirm}>
        <input data-testid="settings.backup.confirm" type="checkbox" required checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
        <RequiredText>{t('backup.confirm')}</RequiredText>
      </label>
      {restoreBlocked&&<p role="status">{t('backup.restoreBlocked')}</p>}
      <div className={styles.actions}>
        <Button data-testid="settings.backup.restore" variant="danger" icon="upload" disabled={!confirmed || busy || restoreBlocked} onClick={() => void restore()}>{t('backup.replace')}</Button>
        <Button data-testid="settings.backupSettings.cancel" variant="text" disabled={busy} onClick={cancelPreview}>{t('common.cancel')}</Button>
      </div>
    </div>}
    {busy && <p role="status">{t('backup.processing')}</p>}
    {notice && <p className={styles.notice} data-testid="backup-outcome">{t(notice)}</p>}
    {error && <p className={styles.error} data-testid="backup-error">{renderMessage(t,error)}</p>}
    <small>{t('backup.privacy')}</small>
  </Card>
}

function BackupScheduleEditor({schedule,remindersEnabled,disabled,onSave}:{schedule:BackupSchedule;remindersEnabled:boolean;disabled:boolean;onSave:(value:Pick<BackupSchedule,'enabled'|'days'|'time'>)=>Promise<void>}){
 const [enabled,setEnabled]=useState(schedule.enabled),[days,setDays]=useState(String(schedule.days)),[time,setTime]=useState(schedule.time),[saving,setSaving]=useState(false)
 const notify=useNotify()
 const {t,locale}=useLocale()
 const locked=disabled||saving
 async function save(){
  if(locked)return
  setSaving(true)
  try{await trackAppOperation(()=>onSave({enabled,days:Number(days),time}));notify(describeMessage('backup.schedule.saved'))}
  catch(e){notify(notificationFailureMessage(e)??backupFailureMessage(e),'error')}
  finally{setSaving(false)}
 }
 return <section className={styles.preview} aria-label={t('backup.schedule.title')} aria-busy={saving}>
   <label className={styles.confirm}><input data-testid="settings.backup.scheduleEnabled" type="checkbox" checked={enabled} disabled={locked} onChange={e=>setEnabled(e.target.checked)}/><span>{t('backup.schedule.enabled')}</span></label>
   {enabled&&<><FloatingLabel caption={t('backup.schedule.everyDays')}><input data-testid="settings.backupSettings.everyDays" type="number" min="1" max="365" step="1" value={days} disabled={locked} onChange={e=>setDays(e.target.value)}/></FloatingLabel><FloatingLabel caption={t('backup.schedule.time')}><input data-testid="settings.backupSettings.time" type="time" value={time} disabled={locked} onChange={e=>setTime(e.target.value)}/></FloatingLabel></>}
   <Button data-testid="settings.backupSettings.save" variant="tonal" disabled={locked} onClick={()=>void save()}>{t('backup.schedule.save')}</Button>
   {!remindersEnabled&&schedule.enabled&&<small>{t('backup.schedule.remindersDisabled')}</small>}
   <p>{t('backup.schedule.next',{when:schedule.enabled&&schedule.nextDate?formatBackupScheduleDateTime(locale,schedule.nextDate,schedule.time):t('backup.schedule.disabled')})}</p>
   <p>{t('backup.schedule.last',{when:schedule.lastExportAt?new Date(schedule.lastExportAt).toLocaleString(locale):t('backup.schedule.never')})}</p>
   <small>{t('backup.schedule.hint')}</small>
 </section>
}
