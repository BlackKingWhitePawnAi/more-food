import {useRef,useState} from 'react'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import type {PlanningRepository,ProductNutritionCorrectionRow} from '../../infrastructure/planning/repository'
import {correctionLabels,correctionEvidenceText,correctionTotalText} from './ActualNutritionCorrection'
import {displayDate,quantityText,useAction} from './common'
import styles from './Planning.module.css'

/** An offer, not a write. Only the visible rows and explicit confirmation are applied. */
export function ProductHistoryCorrectionDialog({repository,productId,title,initial,onCancel,returnFocusRef,fallbackFocusRef}:{
  repository:PlanningRepository;productId:string;title:string;initial:ProductNutritionCorrectionRow[];
  onCancel:()=>void;returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}){
  const [rows,setRows]=useState(initial),[stale,setStale]=useState(false)
  const [loading,setLoading]=useState(false),[loadError,setLoadError]=useState('')
  const lock=useRef(false),action=useAction()
  async function refresh(){
    if(lock.current||action.busy)return
    lock.current=true;setLoading(true);setLoadError('')
    try{setRows(await repository.previewProductNutritionCorrections(productId));setStale(false)}
    catch{setLoadError('Не удалось проверить записи.');setStale(true)}
    finally{lock.current=false;setLoading(false)}
  }
  return <EntityDialogShell title="Уточнить прошлые употребления?" returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    onCancel={onCancel} dirtyOnClose={false} operation={{dirty:false,status:action.busy?'running':'ready'}} beforeClose={()=>!loading}
    initialFocusSelector="[data-history-safe]">{dismiss=><div className={styles.screen}>
      <div className={styles.panel}><strong>{title}</strong><span>Записей для уточнения: {rows.length}</span>
        <small>Только неизвестные КБЖУ по текущей карточке. Проверьте, что она подходит к прошлому употреблению.</small>
        <small>Количество, известные КБЖУ и запасы не изменятся.</small>
      </div>
      <div className={styles.groupList} aria-label="Предпросмотр уточнений">
        {rows.map(({mealId,preview})=><div key={mealId} className={styles.panel}>
          <strong>{displayDate(preview.context.actualDate)} {preview.context.actualDate.slice(0,4)} · {quantityText(preview.context.quantity,preview.context.unit)}</strong>
          {preview.entries.map(entry=><div key={entry.nutrient}><span>{correctionLabels[entry.nutrient]}: {correctionTotalText(preview.before[entry.nutrient])} → {correctionTotalText(preview.after[entry.nutrient])}</span><small>{correctionEvidenceText(entry)}</small></div>)}
        </div>)}
      </div>
      {loading&&<p role="status">Проверяем записи…</p>}
      {loadError&&<p className={styles.error}>{loadError}</p>}
      {stale&&!loadError&&<p className={styles.error}>Данные изменились. Обновите просмотр.</p>}
      <div className={styles.actions}>
        <Button data-history-safe variant="secondary" disabled={action.busy||loading} onClick={dismiss}>Не сейчас</Button>
        {stale?<Button variant="tonal" disabled={action.busy||loading} onClick={()=>void refresh()}>Обновить просмотр</Button>:
          <Button icon="check" disabled={action.busy||loading||!rows.length} onClick={()=>void action.run(async()=>{await repository.applyProductNutritionCorrections(productId,rows);onCancel()},'КБЖУ прошлых употреблений уточнены.',()=>{setStale(true);return true})}>Уточнить все</Button>}
      </div>
    </div>}</EntityDialogShell>
}
