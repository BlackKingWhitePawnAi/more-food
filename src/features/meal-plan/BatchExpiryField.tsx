import {planningFailureMessage} from '../../i18n/planningFailure'
import {useLocale} from '../../i18n/react'
import {formatCivilDate} from '../../i18n/translate'
import {message} from '../../i18n/message'
import {useEffect,useRef,useState,type ChangeEvent} from 'react'
import {trackAppOperation} from '../../app/updateGuard'
import {isLocalDate} from '../../domain/forecast'
import {planning} from '../../infrastructure/planning/repository'
import type {CookedBatchRecord} from '../../infrastructure/planning/types'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'

/** Native date inputs can temporarily have badInput with an empty value
 * while editing segments. Only complete dates or explicit clearing commit. */
export function BatchExpiryField({batch,disabled}:{batch:CookedBatchRecord;disabled?:boolean}){
  const {locale,t}=useLocale()
  const input=useRef<HTMLInputElement>(null),committed=useRef(batch.expiresOn??''),lock=useRef(false),pending=useRef<string|undefined>(undefined)
  const [busy,setBusy]=useState(false)
  const {notify,notifyError}=useReportNotify()
  useEffect(()=>{
    committed.current=batch.expiresOn??''
    if(input.current&&!lock.current)input.current.value=committed.current
  },[batch.expiresOn])
  const restore=(field:HTMLInputElement)=>{field.value=committed.current}
  async function save(event:ChangeEvent<HTMLInputElement>){
    const field=event.currentTarget,value=field.value
    if(lock.current){field.value=pending.current??committed.current;return}
    if(field.validity.badInput)return
    if(value&&(!isLocalDate(value)||value<batch.cookedDate)){
      restore(field);notify(message('expiry.beforeCooking'),'error');return
    }
    if(value===committed.current)return
    lock.current=true;pending.current=value;setBusy(true)
    try{
      await trackAppOperation(()=>planning.setBatchExpiry({batchId:batch.id,expiresOn:value||undefined}))
      committed.current=value
      notify(message('expiry.updated'),'success')
    }catch(error){
      restore(field)
      notifyError(planningFailureMessage(error)??message('expiry.saveFailed'),error)
    }finally{restore(field);pending.current=undefined;lock.current=false;setBusy(false)}
  }
  return <FloatingLabel caption={t('expiry.goodUntil')}><input data-testid="mealPlan.batchExpiryField.field" ref={input} name="batchExpiry" id={'batch-expiry-'+batch.id}
    aria-label={t('expiry.field',{name:batch.snapshot.title,date:formatCivilDate(locale,batch.cookedDate,{weekday:'short',day:'numeric',month:'short'})})} type="date"
    min={batch.cookedDate} defaultValue={batch.expiresOn??''} disabled={disabled||busy} aria-busy={busy||undefined}
    onChange={event=>void save(event)} onBlur={event=>{if(event.currentTarget.validity.badInput){restore(event.currentTarget);notify(message('expiry.fullDate'),'error')}}}/></FloatingLabel>
}
