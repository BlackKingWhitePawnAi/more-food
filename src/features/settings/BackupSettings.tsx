import { useState, type ChangeEvent } from 'react'
import type Dexie from 'dexie'
import { MAX_BACKUP_BYTES, BackupError } from '../../infrastructure/backup/format'
import { exportPlanningBackup, inspectPlanningBackup, restorePlanningBackup } from '../../infrastructure/backup/planningBackup'
import styles from './BackupSettings.module.css'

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

export function BackupSettings({ db, onRestored }: { db: Dexie; onRestored?: () => void }) {
  const [preview, setPreview] = useState<Preview>()
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  
  async function exportFile() {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      downloadJson(await exportPlanningBackup(db))
      setNotice('Резервная копия сформирована. Проверьте файл в загрузках браузера.')
    } catch (cause) {
      setError(getErrorMessage(cause))
    } finally { setBusy(false) }
  }
  
  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    setPreview(undefined)
    setConfirmed(false)
    setNotice('')
    setError('')
    if (!file) return
    setBusy(true)
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new BackupError('Резервная копия превышает 100 МБ.')
      const text = await file.text()
      const { sourceVersion, exportedAt, data } = inspectPlanningBackup(text)
      setPreview({
        text, name: file.name, sourceVersion, exportedAt,
        counts: [
          { label: 'Ингредиенты', count: data.ingredients.length },
          { label: 'Товары', count: data.products.length },
          { label: 'Фото', count: data.photos.length },
          { label: 'Рецепты', count: data.recipes.length },
          { label: 'Пункты рецептов', count: data.recipeItems.length },
          { label: 'События рациона', count: data.mealPlans.length },
          { label: 'Партии готовых блюд', count: data.cookedBatches.length },
          { label: 'Партии продуктов', count: data.stockLots.length },
          { label: 'Записи журнала', count: data.stockOperations.length },
          { label: 'Настройки закупок', count: data.settings.length },
        ],
      })
    } catch (cause) {
      setError('Файл не принят: ' + getErrorMessage(cause) + ' Данные приложения не изменены.')
    } finally { setBusy(false) }
  }
  
  async function restore() {
    if (!preview || !confirmed || busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      // The exact selected file is revalidated by restore before the IDB transaction.
      await restorePlanningBackup(db, preview.text)
    } catch (cause) {
      setError('Восстановление не выполнено: ' + getErrorMessage(cause) + ' Предыдущие данные сохранены.')
      setBusy(false)
      return
    }
    setPreview(undefined)
    setConfirmed(false)
    setNotice('Резервная копия восстановлена. Локальные данные обновлены.')
    setBusy(false)
    onRestored?.()
  }
  
  function cancelPreview() {
    setPreview(undefined)
    setConfirmed(false)
    setError('')
    setNotice('')
  }
  
  return <section className={styles.section} aria-labelledby="backup-heading" aria-busy={busy}>
    <h3 id="backup-heading">Резервная копия</h3>
    <p>Данные хранятся в этом браузере и могут исчезнуть при очистке хранилища. Сохраните копию в отдельный файл.</p>
    <button type="button" className={styles.primary} disabled={busy} onClick={() => void exportFile()}>
      Скачать копию (JSON)
    </button>
    <label className={styles.fileLabel}>
      Выбрать резервную копию для восстановления
      <input type="file" accept=".json,application/json" disabled={busy} onChange={event => void selectFile(event)} />
    </label>
    {preview && <div className={styles.preview}>
      <strong>Проверенный файл: {preview.name}</strong>
      <p>Версия: {preview.sourceVersion}; создан {new Date(preview.exportedAt).toLocaleString('ru-RU')}</p>
      <dl className={styles.counts}>
        {preview.counts.map(({ label, count }) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
      </dl>
      {preview.sourceVersion < 3 && <p>Это старая версия. Таблицы, которых не было в файле, будут восстановлены пустыми.</p>}
      <p className={styles.warning}>Восстановление полностью заменит текущие локальные данные, включая фото и историю. Сначала скачайте текущую копию, если она нужна.</p>
      <label className={styles.confirm}>
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
        Подтверждаю замену всех локальных данных
      </label>
      <div className={styles.actions}>
        <button type="button" className={styles.danger} disabled={!confirmed || busy} onClick={() => void restore()}>
          Заменить данные
        </button>
        <button type="button" disabled={busy} className={styles.secondary} onClick={cancelPreview}>Отмена</button>
      </div>
    </div>}
    {busy && <p role="status">Обработка резервной копии…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    <small>Никакие данные не отправляются на сервер. Файл содержит ваши рецепты, запасы и фотографии.</small>
  </section>
}
