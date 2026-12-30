import type {MessageKey} from '../../i18n/types'
import {useLocale} from '../../i18n/react'
import {i18nPreviewEnabled} from '../../i18n/locale'
import {beginDiagnostic} from '../../infrastructure/diagnostics/journal'
import { useId, useState, type ChangeEvent } from 'react'
import type Dexie from 'dexie'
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

function downloadJson(text: string): void {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = 'more-food-backup-' + new Date().toISOString().replaceAll(':', '-').replace(/\.\d{3}Z$/, 'Z') + '.json'
  document.body.append(anchor)
  try { anchor.click() } finally {
    anchor.remove()
    // Safari may not have finished opening the download immediately.
    setTimeout(() => URL.revokeObjectURL(href), 60_000)
  }
}


export function BackupSettings({ db, onRestored, onBusyChange,restoreBlocked,canRestore }: { db: Dexie; onRestored?: () => void; onBusyChange?: (busy: boolean) => void; restoreBlocked?:boolean; canRestore?:()=>boolean }) {
  const notify = useNotify()
  const {preference,changePreference,t,locale}=useLocale()
  const getErrorMessage=(error:unknown)=>error instanceof Error?error.message:t('backup.unknownError')
  const [preview, setPreview] = useState<Preview>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusyState] = useState(false)
  function setBusy(value: boolean) { setBusyState(value); onBusyChange?.(value) }
  const [notice, setBackupNoticeKey] = useState<''|'backup.downloadNotice'|'backup.restored'>('')
  const [error, setError] = useState('')
  const [fileError,setFileError]=useState('')
  const fileErrorId=useId()
  
  async function exportFile() {
    setBusy(true)
    setBackupNoticeKey('')
    setError('')
    try {
      downloadJson(await trackAppOperation(()=>exportPlanningBackup(db,undefined,i18nPreviewEnabled?preference:undefined)))
      setBackupNoticeKey('backup.downloadNotice')
      notify(t('backup.downloadToast'))
    } catch (cause) {
      const message = getErrorMessage(cause)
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
      if (file.size > MAX_BACKUP_BYTES) throw new BackupError(t('backup.tooLarge'))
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
      const message = t('backup.fileRejected',{error:getErrorMessage(cause)})
      setFileError(message); notify(message, 'error')
    } finally { setBusy(false) }
  }
  
  async function restore() {
    if (!preview || !confirmed || busy) return
    if(restoreBlocked||canRestore?.()===false){notify(t('backup.busyOperations'),"info");return}
    setBusy(true)
    setError('')
    setBackupNoticeKey('')
    try {
      // The exact selected file is revalidated by restore before the IDB transaction.
      const restoredLocale=await trackAppOperation(()=>restorePlanningBackup(db, preview.text))
      if(restoredLocale&&!changePreference(restoredLocale))notify(t('backup.localeUnsaved'),'info')
    } catch (cause) {
      const message = t('backup.restoreFailed',{error:getErrorMessage(cause)})
      setError(message); notify(message, 'error')
      setBusy(false)
      return
    }
    setPreview(undefined)
    setConfirmed(false)
    setBackupNoticeKey('backup.restored')
    notify(t('backup.restored'))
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
    <Button icon="download" disabled={busy} onClick={() => void exportFile()}>{t('backup.download')}</Button>
    <label className={styles.fileLabel}>
      {t('backup.choose')}
      <input type="file" accept=".json,application/json" disabled={busy} aria-invalid={Boolean(fileError)} aria-describedby={fileError?fileErrorId:undefined} onChange={event => void selectFile(event)} />
      {fileError&&<small id={fileErrorId} data-testid="backup-error" className="mf-field-error" aria-hidden="true">{fileError}</small>}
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
        <input type="checkbox" required checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
        <RequiredText>{t('backup.confirm')}</RequiredText>
      </label>
      {restoreBlocked&&<p role="status">{t('backup.restoreBlocked')}</p>}
      <div className={styles.actions}>
        <Button variant="danger" icon="upload" disabled={!confirmed || busy || restoreBlocked} onClick={() => void restore()}>{t('backup.replace')}</Button>
        <Button variant="text" disabled={busy} onClick={cancelPreview}>{t('common.cancel')}</Button>
      </div>
    </div>}
    {busy && <p role="status">{t('backup.processing')}</p>}
    {notice && <p className={styles.notice} data-testid="backup-outcome">{t(notice)}</p>}
    {error && <p className={styles.error} data-testid="backup-error">{error}</p>}
    <small>{t('backup.privacy')}</small>
  </Card>
}
