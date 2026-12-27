import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isLocalDate } from '../../domain/forecast'
import { planning } from '../../infrastructure/planning/repository'
import type { DirectStockOption } from '../../infrastructure/planning/types'
import { Button } from '../../ui/components'
import { SearchSelect } from '../../ui/SearchSelect'
import { RequiredText } from '../../ui/RequiredText'
import { markFieldError, refreshFieldError, validateRequiredFields } from '../../ui/formValidation'
import { amountInput, displayDate, quantityText, unitLabel } from '../planning/common'
import styles from '../planning/Planning.module.css'

type RunAction=(action:()=>Promise<unknown>,message?:string)=>Promise<void>
export function DirectEatingForm({date,selected,busy,run,onDate,onSaved}:{
  date:string;selected:string;busy:boolean;run:RunAction;
  onDate:(date:string)=>void;onSaved:(date:string)=>void
}){
  const result=useLiveQuery(async()=>({date,options:isLocalDate(date)?await planning.directStock(date):[]}),[date])
  const options=result?.date===date?result.options:[]
  const loading=result?.date!==date
  const [lotId,setLotId]=useState('')
  const [amount,setAmount]=useState('')
  const [slot,setSlot]=useState('')
  const amountRef=useRef<HTMLInputElement>(null)
  const current:DirectStockOption|undefined=options.find(option=>option.lot.id===lotId)
  function changeDate(next:string){setLotId('');onDate(next)}
  const choices=options.map(({lot,product,ingredient,availableQty})=>({
    value:lot.id,label:[product.brand,product.name,displayDate(lot.purchasedOn),lot.expiresOn?'годен до '+displayDate(lot.expiresOn):'срок не указан',quantityText(availableQty,lot.unit)].filter(Boolean).join(' · '),
    keywords:[ingredient.name,...ingredient.aliases],
  }))
  const names={date:'дату',quantity:'количество товара'}
  return <form className={styles.screen} noValidate onChange={event=>{if(event.target instanceof HTMLElement)refreshFieldError(event.currentTarget,event.target,names)}} onSubmit={event=>{
    event.preventDefault()
    if(busy||!current)return
    const invalid=validateRequiredFields(event.currentTarget,{names})
    if(invalid){void run(async()=>{throw new Error(invalid)});return}
    let quantity:number
    try{quantity=amountInput(amount);if(quantity<=0||quantity>current.availableQty)throw new Error('Укажите количество больше нуля и не больше доступного запаса.')}
    catch(problem){const message=problem instanceof Error?problem.message:'Проверьте количество.';if(amountRef.current)markFieldError(event.currentTarget,amountRef.current,message);void run(async()=>{throw new Error(message)});return}
    void run(async()=>{
      await planning.scheduleDirectEating({id:crypto.randomUUID(),lotId:current.lot.id,date,quantity,unit:current.lot.unit,slot:slot.trim()||undefined})
      onSaved(date)
    },'Употребление товара добавлено.')
  }}>
    <p className={styles.muted}>Выберите имеющуюся партию и количество. Запас спишется только после подтверждения «Съедено».</p>
    {date&&date!==selected&&<div className={styles.warning}><p>Форма сохраняет дату {displayDate(date)}. В календаре выбрана другая дата.</p><Button variant="tonal" onClick={()=>changeDate(selected)}>Использовать выбранную дату</Button></div>}
    <label><RequiredText>Дата</RequiredText><input name="date" required type="date" value={date} onChange={event=>changeDate(event.target.value)}/></label>
    <SearchSelect label="Партия товара" required value={lotId} options={choices} disabled={busy}
      placeholder="Выберите партию товара" error={lotId&&!current?'Выбранный запас больше недоступен. Выберите другой.':undefined}
      onChange={id=>{setLotId(id);setAmount('')}}/>
    {loading?<p role="status">Проверяем запасы…</p>:!choices.length&&<p className={styles.muted}>Нет доступных товаров на выбранную дату. Проверьте запасы, сроки хранения или выберите другую дату.</p>}
    {current&&<p className={styles.muted}>Доступно: {quantityText(current.availableQty,current.lot.unit)}</p>}
    <div className={styles.grid}>
      <label><RequiredText>Количество товара{current?', '+unitLabel(current.lot.unit):''}</RequiredText><input name="quantity" ref={amountRef} required type="number" min="0.001" max={current?current.availableQty/1000:undefined} step="0.001" value={amount} onChange={event=>setAmount(event.target.value)}/></label>
      <label>Приём пищи (необязательно)<input value={slot} onChange={event=>setSlot(event.target.value)}/></label>
    </div>
    <Button icon="add" type="submit" disabled={busy||!current}>Добавить употребление товара</Button>
  </form>
}
