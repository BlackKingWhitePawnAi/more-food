import {catalogueFailureMessage} from '../../i18n/catalogueFailure'
import {receiptFailureMessage} from '../../i18n/receiptFailure'
import type {BuiltInLocale} from '../../i18n/locale'
import {createTranslator,formatCivilDate,formatNumber} from '../../i18n/translate'
import {PlanningDetailError} from '../../infrastructure/planning/failures'
import {message as describeMessage,renderMessage,type MessageInput} from '../../i18n/message'
import {planningFailureMessage} from '../../i18n/planningFailure'
import {useLocale} from '../../i18n/react'
import {journal} from '../../infrastructure/diagnostics/journal'
import { markFieldError, refreshFieldError,type NativeValidationMessage, validateRequiredFieldsMessage } from '../../ui/formValidation'
import { trackAppOperation } from '../../app/updateGuard'
import { useEffect, useRef, useState } from 'react'
import { localToday,planning } from '../../infrastructure/planning/repository'
import type { NoticeAction,NotificationTone } from '../../ui/notify'
import { useReportNotify } from '../diagnostics/ErrorReportProvider'
import type { Weekday } from '../../domain/forecast'
export const weekdays:{id:Weekday;label:string}[]=[{id:1,label:'Пн'},{id:2,label:'Вт'},{id:3,label:'Ср'},{id:4,label:'Чт'},{id:5,label:'Пт'},{id:6,label:'Сб'},{id:7,label:'Вс'}]
export const displayDate=(date:string,locale:BuiltInLocale='ru')=>formatCivilDate(locale,date,{weekday:'short',day:'numeric',month:'short'})
export const fmt=(n:number,locale:BuiltInLocale='ru')=>formatNumber(locale,n,{maximumFractionDigits:3})
export const unitLabel=(unit:string,locale:BuiltInLocale='ru')=>unit==='g'||unit==='ml'||unit==='pcs'?createTranslator(locale)(`common.unit.${unit}`):unit
export const quantityText=(qty:number,unit:string,locale:BuiltInLocale='ru')=>`${fmt(qty/1000,locale)} ${unitLabel(unit,locale)}`
export function amountInput(raw:string):number {const n=Number(raw.replace(',','.')); if(!Number.isFinite(n)||Math.round(n*1000)/1000!==n||!Number.isSafeInteger(Math.round(n*1000))||n<0)throw new PlanningDetailError('Введите неотрицательное количество (до трёх знаков после запятой).',describeMessage('directMeal.amountFormat'));return Math.round(n*1000)}
export function consumptionUndoAction(id:string,notify:(message:MessageInput,tone?:NotificationTone,action?:NoticeAction)=>void,notifyError:(message:MessageInput,error:unknown)=>void):NoticeAction{
 return {label:describeMessage('notice.undo'),icon:'undo',actionKey:id,dismissOnSelect:true,onSelect:async()=>{
  try{await trackAppOperation(()=>planning.voidConsumption(id));notify(describeMessage('meal.consumptionCancelled'),'success')}
  catch(error){notifyError(planningFailureMessage(error)??catalogueFailureMessage(error)??receiptFailureMessage(error)??describeMessage('notice.undoConsumptionFailed'),error);return false as const}
 }}
}
export function useAction(describeError?:(error:unknown)=>MessageInput,describeContextError?:(error:unknown)=>MessageInput|undefined) {
  const {t}=useLocale()
  const [busy,setBusy]=useState(false),[errorDescription,setError]=useState<MessageInput>('')
  const {notify,notifyError}=useReportNotify(),lock=useRef(false)
  const run=async(action:()=>Promise<unknown>,message:MessageInput=describeMessage('notice.saved'),onFailure?:(message:string,error?:unknown,legacyText?:string,description?:MessageInput)=>boolean|void,undoId?:string)=>{
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{await trackAppOperation(action);notify(message,'success',undoId?consumptionUndoAction(undoId,notify,notifyError):undefined)}
    catch(e){const legacyText=e instanceof Error?e.message:undefined,semantic=planningFailureMessage(e)??catalogueFailureMessage(e)??receiptFailureMessage(e);let description:MessageInput=semantic??describeMessage('notice.saveFailed');try{description=describeContextError?.(e)??(semantic?description:describeError?.(e)??description)}catch{/* report the original error even if presentation fails */}const text=renderMessage(t,description);let handled=false;try{handled=onFailure?.(text,e,legacyText,description)===true}catch{/* a dismissed field cannot hide the operation error */}if(!handled)setError(description);notifyError(description,e)}
    finally{lock.current=false;setBusy(false)}
  }
  const fail=(message:MessageInput,scope?:HTMLElement,target?:HTMLElement)=>{
    setError('')
    if(scope&&target){journal.record('ui','validation','rejected',undefined,'invalid');markFieldError(scope,target,message)}
    notify(message,'error')
  }
  const validate=(form:HTMLFormElement,names:Record<string,string>={})=>{
    const message=validateRequiredFieldsMessage(form,{names})
    if(message){fail(message);return false}
    return true
  }
  const refresh=(scope:HTMLElement,target:EventTarget,names:Record<string,string>={},messageFor?:NativeValidationMessage)=>{
    if(target instanceof HTMLElement)queueMicrotask(()=>{if(scope.contains(target))refreshFieldError(scope,target,names,messageFor)})
  }
  return {busy,error:renderMessage(t,errorDescription),run,fail,validate,refresh}
}


export function useCurrentLocalDate(){const [today,setToday]=useState(localToday);useEffect(()=>{const refresh=()=>setToday(localToday());const interval=window.setInterval(refresh,30_000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.clearInterval(interval);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)}},[]);return today}
