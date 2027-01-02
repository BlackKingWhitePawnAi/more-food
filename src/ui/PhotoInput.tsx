import {useLocale} from '../i18n/react'
import { useRef, type ChangeEvent } from 'react'
import { Button } from './components'
import styles from './PhotoInput.module.css'

interface PhotoInputProps {
  /** Current selection belongs to the caller, including validation and preview. */
  file?: File
  onSelect: (file: File) => void
  disabled?: boolean
  accept?: string
}

/** Two explicit native pickers, one selected image. No stream or upload is started
 * by this component; capture is a browser hint and desktop may use a file picker. */
export function PhotoInput({ file, onSelect, disabled = false, accept = 'image/jpeg,image/png,image/webp' }: PhotoInputProps) {
  const {t}=useLocale()
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  function selected(event: ChangeEvent<HTMLInputElement>) {
    const next = event.currentTarget.files?.[0]
    // Reset the native picker, not the caller's selection. This permits choosing
    // the same file again and ensures cancelling either picker changes nothing.
    event.currentTarget.value = ''
    if (next && !disabled) onSelect(next)
  }

  return <div className={styles.picker} data-draft-dirty={file?true:undefined}>
    <input ref={gallery} type="file" accept={accept} hidden disabled={disabled} onChange={selected} />
    <input ref={camera} type="file" accept={accept} capture="environment" hidden disabled={disabled} onChange={selected} />
    <div className={styles.actions}>
      <Button data-testid="shared.photo.choose" className={styles.photoAction} icon="upload" variant="tonal" disabled={disabled} onClick={()=>gallery.current?.click()}>{t('photo.choose')}</Button>
      <Button data-testid="shared.photo.capture" className={styles.photoAction} icon="camera" variant="secondary" disabled={disabled} onClick={()=>camera.current?.click()}>{t('photo.capture')}</Button>
    </div>
    <small className={styles.filename} aria-live="polite">{file?t('photo.selected',{filename:file.name}):t('photo.none')}</small>
  </div>
}
