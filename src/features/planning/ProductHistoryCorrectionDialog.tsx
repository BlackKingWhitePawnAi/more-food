import {useRef,useState} from 'react'
import {useLocale} from '../../i18n/react'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import type {PlanningRepository,ProductNutritionCorrectionRow} from '../../infrastructure/planning/repository'
import {correctionLabel,correctionDate,correctionQuantity,correctionEvidenceText,correctionTotalText} from './ActualNutritionCorrection'
import {useAction} from './common'
import styles from './Planning.module.css'

/** An offer, not a write. Only the visible rows and explicit confirmation are applied. */
export function ProductHistoryCorrectionDialog({repository,productId,title,initial,onCancel,returnFocusRef,fallbackFocusRef}:{
  repository:PlanningRepository;productId:string;title:string;initial:ProductNutritionCorrectionRow[];
  onCancel:()=>void;returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}){
  const {t,locale}=useLocale()
  const [rows,setRows]=useState(initial),[stale,setStale]=useState(false)
  const [loading,setLoading]=useState(false),[loadError,setLoadError]=useState<MessageInput>('')
  const lock=useRef(false),action=useAction()
  async function refresh(){
    if(lock.current||action.busy)return
    lock.current=true;setLoading(true);setLoadError('')
    try{setRows(await repository.previewProductNutritionCorrections(productId));setStale(false)}
    catch{setLoadError(message('correction.bulkLoadFailed'));setStale(true)}
    finally{lock.current=false;setLoading(false)}
  }
  return <EntityDialogShell title={t('correction.bulkTitle')} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    onCancel={onCancel} dirtyOnClose={false} operation={{dirty:false,status:action.busy?'running':'ready'}} beforeClose={()=>!loading}
    initialFocusSelector="[data-history-safe]">{dismiss=><div className={styles.screen}>
      <div className={styles.panel}><strong>{title}</strong><span>{t('correction.bulkCount',{count:rows.length})}</span>
        <small>{t('correction.bulkHelp')}</small>
        <small>{t('correction.bulkUnchanged')}</small>
      </div>
      <div className={styles.groupList} aria-label={t('correction.bulkPreview')}>
        {rows.map(({mealId,preview})=><div key={mealId} className={styles.panel}>
          <strong>{correctionDate(locale,preview.context.actualDate)} {preview.context.actualDate.slice(0,4)} · {correctionQuantity(t,locale,preview.context.quantity,preview.context.unit)}</strong>
          {preview.entries.map(entry=><div key={entry.nutrient}><span>{correctionLabel(t,entry.nutrient)}: {correctionTotalText(t,locale,preview.before[entry.nutrient])} → {correctionTotalText(t,locale,preview.after[entry.nutrient])}</span><small>{correctionEvidenceText(t,locale,entry)}</small></div>)}
        </div>)}
      </div>
      {loading&&<p role="status">{t('correction.bulkLoading')}</p>}
      {loadError&&<p className={styles.error}>{renderMessage(t,loadError)}</p>}
      {stale&&!loadError&&<p className={styles.error}>{t('correction.bulkStale')}</p>}
      <div className={styles.actions}>
        <Button data-testid="planning.productHistoryCorrectionDialog.bulkNotNow" data-history-safe variant="secondary" disabled={action.busy||loading} onClick={dismiss}>{t('correction.bulkNotNow')}</Button>
        {stale?<Button data-testid="planning.productHistoryCorrectionDialog.refresh" variant="tonal" disabled={action.busy||loading} onClick={()=>void refresh()}>{t('correction.refresh')}</Button>:
          <Button data-testid="planning.productHistoryCorrectionDialog.bulkApply" icon="check" disabled={action.busy||loading||!rows.length} onClick={()=>void action.run(async()=>{await repository.applyProductNutritionCorrections(productId,rows);onCancel()},message('correction.bulkApplied'),()=>{setStale(true);return true})}>{t('correction.bulkApply')}</Button>}
      </div>
    </div>}</EntityDialogShell>
}
