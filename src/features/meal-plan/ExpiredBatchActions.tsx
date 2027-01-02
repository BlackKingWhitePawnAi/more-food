import {useLocale} from '../../i18n/react'
import {message} from '../../i18n/message'
import {useRef,useState} from 'react'
import {Button} from '../../ui/components'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {useQuestion} from '../../ui/QuestionDialog'
import {planning} from '../../infrastructure/planning/repository'
import type {CookedBatchRecord,MealPlanRecord} from '../../infrastructure/planning/types'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {useAction} from '../planning/common'
import styles from '../planning/Planning.module.css'

/** Only in the management list, never in the quick-eat recommendation. */
export function ExpiredBatchActions({batch,meals,today}:{batch:CookedBatchRecord;meals:MealPlanRecord[];today:string}){
  const {t}=useLocale()
  const [raw,setRaw]=useState('1'),[pending,setPending]=useState(false),lock=useRef(false)
  const ask=useQuestion(),a=useAction(),expiry=batch.expiresOn
  if(!expiry||expiry>=today||batch.remainingServings<=0)return null
  const free=freeCookedServings(batch,meals),quantity=Number(raw.replace(',','.'))
  const valid=Number.isFinite(quantity)&&quantity>0&&Math.round(quantity*1000)/1000===quantity&&quantity<=free
  async function commit(kind:'eat'|'discard'){
    if(lock.current||!expiry||kind==='eat'&&!valid||kind==='discard'&&free!==batch.remainingServings)return
    lock.current=true;setPending(true)
    try{
      const id=crypto.randomUUID()
      if(kind==='eat'){
        if(!await ask({title:message('expiry.eatTitle'),message:message('expiry.eatQuestion',{count:quantity}),confirmLabel:message('expiry.eatConfirm')}))return
        await a.run(()=>planning.eatCookedBatchNow({id,batchId:batch.id,servings:quantity,date:today,confirmedExpiredOn:expiry}),message('expiry.eatRecorded'),undefined,id)
      }else{
        if(!await ask({title:message('expiry.discardTitle'),message:message('expiry.discardQuestion',{count:batch.remainingServings}),confirmLabel:message('expiry.discard')}))return
        await a.run(()=>planning.discardExpiredBatch({id,batchId:batch.id,servings:batch.remainingServings,confirmedExpiredOn:expiry}),message('expiry.discarded'))
      }
    }finally{lock.current=false;setPending(false)}
  }
  return <div className={styles.panel} data-testid="expired-batch-actions">
    <p className={styles.error} role="status">{t('expiry.warning')}</p>
    {free<batch.remainingServings&&<small>{t('expiry.reserved')}</small>}
    {free>0&&<FloatingLabel caption={t('common.servings')}><input data-testid="mealPlan.expiredBatchActions.alreadyEaten" aria-label={t('expiry.alreadyEaten')} type="number" min="0.001" max={free} step="0.001" value={raw} disabled={pending||a.busy} onChange={e=>setRaw(e.target.value)}/></FloatingLabel>}
    <div className={styles.actions}><Button data-testid="mealPlan.expiredBatchActions.eatConfirm" variant="tonal" disabled={pending||a.busy||!valid} onClick={()=>void commit('eat')}>{t('expiry.eatConfirm')}</Button><Button data-testid="mealPlan.expiredBatchActions.discard" variant="danger" disabled={pending||a.busy||free!==batch.remainingServings} onClick={()=>void commit('discard')}>{t('expiry.discard')}</Button></div>
  </div>
}
