import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import {consumptionPast} from '../planning/consumptionLabels'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {ProductNutritionPreview} from '../planning/ProductNutritionPreview'
import { useId, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { isLocalDate } from '../../domain/forecast'
import { catalogue } from '../../infrastructure/catalogue/repository'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import { planning } from '../../infrastructure/planning/repository'
import type { DirectStockOption } from '../../infrastructure/planning/types'
import { Button } from '../../ui/components'
import {useNotify} from '../../ui/notify'
import {StockReceiptDialog} from '../planning/StockReceiptDialog'
import { SearchSelect } from '../../ui/SearchSelect'
import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, refreshFieldError, validateRequiredFields } from '../../ui/formValidation'
import { amountInput, displayDate, quantityText, unitLabel,useCurrentLocalDate } from '../planning/common'
import styles from '../planning/Planning.module.css'

type RunAction=(action:()=>Promise<unknown>,message?:string,onFailure?:(message:string)=>boolean|void,undoId?:string)=>Promise<void>
type FailAction=(message:string,scope?:HTMLElement,target?:HTMLElement)=>void
export function DirectEatingForm({actual,date,selected,busy,run,fail,onDate,onSaved}:{
  actual:boolean;date:string;selected:string;busy:boolean;run:RunAction;fail:FailAction;
  onDate:(date:string)=>void;onSaved:(date:string)=>void
}){
  const result=useLiveQuery(async()=>({date,options:isLocalDate(date)?await planning.directStock(date):[]}),[date])
  const options=result?.date===date?result.options.filter(option=>!actual||!option.lot.openedOn||option.lot.openedOn<=date):[]
  const today=useCurrentLocalDate(),actualTime=useActualTime(date,today),[id]=useState(()=>crypto.randomUUID())
  const loading=result?.date!==date
  const notify=useNotify(),[create,setCreate]=useState(false),createTrigger=useRef<HTMLButtonElement|null>(null)
  const [editing,setEditing]=useState<DirectStockOption>(),editTrigger=useRef<HTMLButtonElement|null>(null)
  const [lotId,setLotId]=useState('')
  const [amount,setAmount]=useState('')
  const [slot,setSlot]=useState('')
  const amountRef=useRef<HTMLInputElement>(null),formRef=useRef<HTMLFormElement>(null)
  const lotControlId=useId()
  const current:DirectStockOption|undefined=options.find(option=>option.lot.id===lotId)
  function clearLotError(){const field=document.getElementById(lotControlId);if(formRef.current&&field)clearFieldError(formRef.current,field)}
  function changeDate(next:string){clearLotError();setLotId('');setAmount('');actualTime.forDate(next,today);onDate(next)}
  const choices=options.map(({lot,product,ingredient,availableQty})=>({
    value:lot.id,label:[product.brand,product.name,displayDate(lot.purchasedOn),lot.expiresOn?'годен до '+displayDate(lot.expiresOn):'срок не указан',quantityText(availableQty,lot.unit)].filter(Boolean).join(' · '),
    keywords:[ingredient.name,...ingredient.aliases],
  }))
  let previewQuantity:number|undefined;try{previewQuantity=amountInput(amount)}catch{/* incomplete quantity */}
  const names={date:'дату',quantity:'количество товара'}
  return <><form ref={formRef} className={styles.screen} noValidate onChange={event=>{if(event.target instanceof HTMLElement)refreshFieldError(event.currentTarget,event.target,names)}} onSubmit={event=>{
    event.preventDefault()
    if(busy)return
    const form=event.currentTarget
    const invalid=validateRequiredFields(form,{names,focus:Boolean(current)})
    if(!current){fail('Выберите доступную партию товара.',form,document.getElementById(lotControlId)??undefined);return}
    if(invalid){fail(invalid);return}
    let quantity:number
    try{quantity=amountInput(amount);if(quantity<=0||quantity>current.availableQty)throw new Error('Укажите количество больше нуля и не больше доступного запаса.')}
    catch(problem){const message=problem instanceof Error?problem.message:'Проверьте количество.';fail(message,form,amountRef.current??undefined);return}
    void run(async()=>{
      const input={id,lotId:current.lot.id,date,quantity,unit:current.lot.unit,slot:slot.trim()||undefined}
      if(actual)await planning.recordStockEating({...input,actualTime:actualTime.time||undefined});else await planning.scheduleDirectEating(input)
      onSaved(date)
    },actual?'Употребление записано.':'Употребление товара добавлено.',undefined,actual?id:undefined)
  }}>
    <p className={styles.muted}>{actual?'Выбранное количество спишется из запасов при записи в дневник.':<>Выберите имеющуюся партию и количество. Запас спишется только после подтверждения{current?' «'+consumptionPast(current.lot.unit)+'»':''}.</>}</p>
    {date&&date!==selected&&<div className={styles.warning}><p>Форма сохраняет дату {displayDate(date)}. В календаре выбрана другая дата.</p><Button variant="tonal" disabled={busy||actual&&selected>today} onClick={()=>changeDate(selected)}>Использовать выбранную дату</Button></div>}
    <FloatingLabel caption={<><RequiredText>Дата</RequiredText></>}><input name="date" required type="date" max={actual?today:undefined} disabled={busy} value={date} onChange={event=>changeDate(event.target.value)}/></FloatingLabel>
    {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={busy}/>}
    <SearchSelect id={lotControlId} label="Партия товара" required value={lotId} options={choices} disabled={busy}
      placeholder="Выберите партию товара" error={lotId&&!current?'Выбранный запас больше недоступен. Выберите другой.':undefined}
      onChange={id=>{clearLotError();setLotId(id);setAmount('')}} onCreate={trigger=>{createTrigger.current=trigger;setCreate(true)}} createLabel="Добавить партию товара"/>
    {loading?<p role="status">Проверяем запасы…</p>:!choices.length&&<p className={styles.muted}>Нет доступных товаров на выбранную дату. Проверьте запасы, сроки хранения или выберите другую дату.</p>}
    {current&&<p className={styles.muted}>Доступно: {quantityText(current.availableQty,current.lot.unit)}</p>}
    <div className={styles.grid}>
      <FloatingLabel caption={<><RequiredText>Количество товара{current?', '+unitLabel(current.lot.unit):''}</RequiredText></>}><input name="quantity" ref={amountRef} required type="number" disabled={busy} min="0.001" max={current?current.availableQty/1000:undefined} step="0.001" value={amount} onChange={event=>setAmount(event.target.value)}/></FloatingLabel>
      <FloatingLabel caption={<>Приём пищи (необязательно)</>}><input disabled={busy} value={slot} onChange={event=>setSlot(event.target.value)}/></FloatingLabel>
    </div>
    {current&&<ProductNutritionPreview product={current.product} ingredient={current.ingredient} quantity={previewQuantity} unit={current.lot.unit} onEdit={busy?undefined:trigger=>{editTrigger.current=trigger;setEditing(current)}}/>}
    <Button icon="add" type="submit" disabled={busy||loading}>{actual?'Записать в дневник':'Запланировать употребление товара'}</Button>
  </form>{create&&<StockReceiptDialog allowKindChange returnFocusRef={createTrigger} onCancel={()=>setCreate(false)} onSaved={lotId=>{
    setCreate(false)
    void (async()=>{try{
      const eligible=(await planning.directStock(date)).find(option=>option.lot.id===lotId)
      if(eligible){clearLotError();setLotId(lotId);setAmount('')}
      else notify('Запас добавлен, но на выбранную дату эта партия недоступна.','info')
    }catch{notify('Запас добавлен. Выберите доступную партию.','info')}})()
  }}/>}
  {editing&&<ProductFormDialog title="Исправить данные товара" initial={editing.product} ingredients={[editing.ingredient]} allowIngredientCreate={false} returnFocusRef={editTrigger} fallbackFocusRef={amountRef}
    cancel={()=>setEditing(undefined)} save={async(draft,photo)=>{await catalogue.saveProduct(draft,photo);setEditing(undefined);notify('Товар сохранён. КБЖУ черновика обновятся.')}}/>}
  </>
}
