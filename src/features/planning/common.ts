import { trackAppOperation } from '../../app/updateGuard'
import { useEffect, useRef, useState } from 'react'
import { localToday } from '../../infrastructure/planning/repository'
import { useNotify } from '../../ui/notify'
import type { Weekday } from '../../domain/forecast'
export const weekdays:{id:Weekday;label:string}[]=[{id:1,label:'Пн'},{id:2,label:'Вт'},{id:3,label:'Ср'},{id:4,label:'Чт'},{id:5,label:'Пт'},{id:6,label:'Сб'},{id:7,label:'Вс'}]
export const displayDate=(date:string)=>new Intl.DateTimeFormat('ru-RU',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z'))
export const fmt=(n:number)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3}).format(n)
export const unitLabel=(unit:string)=>({g:'г',ml:'мл',pcs:'шт.'}[unit]??unit)
export const quantityText=(qty:number,unit:string)=>`${fmt(qty/1000)} ${unitLabel(unit)}`
export function amountInput(raw:string):number {const n=Number(raw.replace(',','.')); if(!Number.isFinite(n)||Math.round(n*1000)/1000!==n||!Number.isSafeInteger(Math.round(n*1000))||n<0)throw new Error('Введите неотрицательное количество (до трёх знаков после запятой).');return Math.round(n*1000)}
export function useAction() {
  const [busy,setBusy]=useState(false), [error,setError]=useState('')
  const notify=useNotify(),lock=useRef(false)
  const run=async(action:()=>Promise<unknown>,message='Сохранено локально.')=>{
    if(lock.current)return
    lock.current=true;setBusy(true);setError('')
    try{await trackAppOperation(action);notify(message,'success')}
    catch(e){const text=e instanceof Error?e.message:'Не удалось сохранить данные.';setError(text);notify(text,'error')}
    finally{lock.current=false;setBusy(false)}
  }
  return {busy,error,run}
}


export function useCurrentLocalDate(){const [today,setToday]=useState(localToday);useEffect(()=>{const refresh=()=>setToday(localToday());const interval=window.setInterval(refresh,30_000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.clearInterval(interval);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh)}},[]);return today}
