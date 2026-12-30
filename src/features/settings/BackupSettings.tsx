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
  counts: readonly { label: string; count: number }[]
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

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Неизвестная ошибка резервного копирования.'
}

export function BackupSettings({ db, onRestored, onBusyChange,restoreBlocked,canRestore }: { db: Dexie; onRestored?: () => void; onBusyChange?: (busy: boolean) => void; restoreBlocked?:boolean; canRestore?:()=>boolean }) {
  const notify = useNotify()
  const reminders=new NotificationRepository(db as MoreFoodDatabase)
  const settings=useLiveQuery(()=>reminders.settings(),[db])
  const schedule=settings?.backupSchedule??defaultBackupSchedule()
  const [preview, setPreview] = useState<Preview>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusyState] = useState(false)
  function setBusy(value: boolean) { setBusyState(value); onBusyChange?.(value) }
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [fileError,setFileError]=useState('')
  const fileErrorId=useId()
  
  async function exportFile() {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const exportedAt=new Date().toISOString()
      downloadJson(await trackAppOperation(()=>exportPlanningBackup(db,exportedAt,true)))
      try{await trackAppOperation(()=>reminders.markBackupExported(exportedAt))}catch{notify('Копия сформирована, но дата сохранения не записана.','error')}
      setNotice('Резервная копия сформирована. Проверьте файл в загрузках браузера.')
      notify('Резервная копия сформирована. Проверьте загрузки.')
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
    setNotice('')
    setError('')
    setFileError('')
    if (!file) return
    const finish=beginDiagnostic('settings','inspectBackup')
    setBusy(true)
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new BackupError('Резервная копия превышает 100 МБ.')
      const text = await trackAppOperation(()=>file.text())
      const { sourceVersion, exportedAt, data } = inspectPlanningBackup(text)
      setPreview({
        text, name: file.name, sourceVersion, exportedAt,
        counts: [
          { label: 'Ингредиенты', count: data.ingredients.length },
          { label: 'Товары', count: data.products.length },
          { label: 'Фото', count: data.photos.length },
          { label: 'Рецепты', count: data.recipes.length },
          { label: 'Пункты рецептов', count: data.recipeItems.length },
          {label:'Заведения',count:data.venues.length},
          {label:'Импорты меню',count:data.menuImports.length},
          { label: 'События рациона', count: data.mealPlans.length },
          { label: 'Партии готовых блюд', count: data.cookedBatches.length },
          { label: 'Партии продуктов', count: data.stockLots.length },
          { label: 'Записи журнала', count: data.stockOperations.length },
          { label: 'Импортированные позиции чеков', count: data.receiptImports.length },
          { label: 'Соответствия товаров из чеков', count: data.receiptAliases.length },
          {label:'Серии приготовлений',count:data.cookingSeries.length},
          { label: 'Настройки закупок', count: data.settings.length },
          { label: 'Передачи QR', count: data.shareTransfers.length },
          {label:'Уведомления',count:data.notifications.length},
        ],
      });finish('success')
    } catch (cause) {
      finish('error','invalid')
      const message = 'Файл не принят: ' + getErrorMessage(cause) + ' Данные приложения не изменены.'
      setFileError(message); notify(message, 'error')
    } finally { setBusy(false) }
  }
  
  async function restore() {
    if (!preview || !confirmed || busy) return
    if(restoreBlocked||canRestore?.()===false){notify("Сначала завершите незавершённые операции.","info");return}
    setBusy(true)
    setError('')
    setNotice('')
    try {
      // The exact selected file is revalidated by restore before the IDB transaction.
      await trackAppOperation(()=>restorePlanningBackup(db, preview.text))
    } catch (cause) {
      const message = 'Восстановление не выполнено: ' + getErrorMessage(cause) + ' Предыдущие данные сохранены.'
      setError(message); notify(message, 'error')
      setBusy(false)
      return
    }
    setPreview(undefined)
    setConfirmed(false)
    setNotice('Резервная копия восстановлена.')
    notify('Резервная копия восстановлена.')
    setBusy(false)
    onRestored?.()
  }
  
  function cancelPreview() {
    setPreview(undefined)
    setConfirmed(false)
    setError('')
    setNotice('')
  }
  
  return <Card variant="outlined" className={styles.section} aria-labelledby="backup-heading" aria-busy={busy}>
    <div className={styles.header}><h3 id="backup-heading">Резервная копия</h3></div>
    <p>Данные хранятся в этом браузере и могут исчезнуть при очистке данных сайта. Регулярно скачивайте резервную копию.</p>
    <Button icon="download" disabled={busy} onClick={() => void exportFile()}>Скачать копию</Button>
    {settings&&<BackupScheduleEditor key={JSON.stringify([schedule.enabled,schedule.days,schedule.time])} schedule={schedule} remindersEnabled={settings.enabled} disabled={busy} onSave={value=>reminders.saveBackupSchedule(value)}/>}
    <label className={styles.fileLabel}>
      Выбрать резервную копию для восстановления
      <input type="file" accept=".json,application/json" disabled={busy} aria-invalid={Boolean(fileError)} aria-describedby={fileError?fileErrorId:undefined} onChange={event => void selectFile(event)} />
      {fileError&&<small id={fileErrorId} data-testid="backup-error" className="mf-field-error" aria-hidden="true">{fileError}</small>}
    </label>
    {preview && <div className={styles.preview}>
      <Badge tone="success" icon="check">Файл проверен</Badge><strong>Проверенный файл: {preview.name}</strong>
      <p>Дата копии: {new Date(preview.exportedAt).toLocaleString('ru-RU')}</p>
      <dl className={styles.counts}>
        {preview.counts.map(({ label, count }) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
      </dl>
      {preview.sourceVersion < 7 && <p>В старой копии могут отсутствовать некоторые разделы. При восстановлении эти разделы останутся пустыми.</p>}
      <p className={styles.warning}>Восстановление заменит текущие данные, включая фото. История уведомлений объединится, чтобы не отправить напоминания повторно. Системные уведомления потребуется включить снова. Сначала скачайте резервную копию.</p>
      <label className={styles.confirm}>
        <input type="checkbox" required checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
        <RequiredText>Подтверждаю замену всех данных</RequiredText>
      </label>
      {restoreBlocked&&<p role="status">Сначала завершите или отмените незавершённые операции.</p>}
      <div className={styles.actions}>
        <Button variant="danger" icon="upload" disabled={!confirmed || busy || restoreBlocked} onClick={() => void restore()}>Заменить данные</Button>
        <Button variant="text" disabled={busy} onClick={cancelPreview}>Отмена</Button>
      </div>
    </div>}
    {busy && <p role="status">Обработка резервной копии…</p>}
    {notice && <p className={styles.notice} data-testid="backup-outcome">{notice}</p>}
    {error && <p className={styles.error} data-testid="backup-error">{error}</p>}
    <small>Копия не отправляется в интернет. Файл содержит ваши рецепты, запасы и фото — храните его в надёжном месте.</small>
  </Card>
}

function BackupScheduleEditor({schedule,remindersEnabled,disabled,onSave}:{schedule:BackupSchedule;remindersEnabled:boolean;disabled:boolean;onSave:(value:Pick<BackupSchedule,'enabled'|'days'|'time'>)=>Promise<void>}){
 const [enabled,setEnabled]=useState(schedule.enabled),[days,setDays]=useState(String(schedule.days)),[time,setTime]=useState(schedule.time),[saving,setSaving]=useState(false)
 const notify=useNotify()
 const locked=disabled||saving
 async function save(){
  if(locked)return
  setSaving(true)
  try{await trackAppOperation(()=>onSave({enabled,days:Number(days),time}));notify('Расписание резервных копий сохранено.')}
  catch(e){notify(getErrorMessage(e),'error')}
  finally{setSaving(false)}
 }
 return <section className={styles.preview} aria-label="Расписание резервных копий" aria-busy={saving}>
   <label className={styles.confirm}><input type="checkbox" checked={enabled} disabled={locked} onChange={e=>setEnabled(e.target.checked)}/><span>Напоминать о резервной копии</span></label>
   {enabled&&<><FloatingLabel caption="Каждые (дней)"><input type="number" min="1" max="365" step="1" value={days} disabled={locked} onChange={e=>setDays(e.target.value)}/></FloatingLabel><FloatingLabel caption="Время"><input type="time" value={time} disabled={locked} onChange={e=>setTime(e.target.value)}/></FloatingLabel></>}
   <Button variant="tonal" disabled={locked} onClick={()=>void save()}>Сохранить расписание</Button>
   {!remindersEnabled&&schedule.enabled&&<small>Общие напоминания отключены.</small>}
   <p>Следующее напоминание: {schedule.enabled&&schedule.nextDate?schedule.nextDate.split('-').reverse().join('.')+' · '+schedule.time:'выключено'}.</p>
   <p>Последняя копия: {schedule.lastExportAt?new Date(schedule.lastExportAt).toLocaleString('ru-RU'):'ещё не создана'}.</p>
   <small>Напоминания проверяются при открытии приложения. В закрытом приложении доставка не гарантируется, скачивание только вручную.</small>
 </section>
}
