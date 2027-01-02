import {productPresentation} from '../../i18n/content/products'
import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import {useLocale} from '../../i18n/react'
import {createTranslator} from '../../i18n/translate'
import type {BaseUnit} from '../../domain/quantities'
import {message as describeMessage,type MessageInput} from '../../i18n/message'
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
import { clearFieldError, refreshFieldError, validateRequiredFieldsMessage } from '../../ui/formValidation'
import { amountInput,useCurrentLocalDate,displayDate as formatPlanningDate,unitLabel as planningUnitLabel,quantityText as formatPlanningQuantity } from '../planning/common'
import styles from '../planning/Planning.module.css'

type RunAction=(action:()=>Promise<unknown>,message?:import('../../i18n/message').MessageInput,onFailure?:(message:string)=>boolean|void,undoId?:string)=>Promise<void>
type FailAction=(message:MessageInput,scope?:HTMLElement,target?:HTMLElement)=>void
export function DirectEatingForm({actual,date,selected,busy,run,fail,onDate,onSaved}:{
  actual:boolean;date:string;selected:string;busy:boolean;run:RunAction;fail:FailAction;
  onDate:(date:string)=>void;onSaved:(date:string)=>void
}){
  const {t,locale}=useLocale()
  const displayDate=(date:string)=>formatPlanningDate(date,locale)
  const unitLabel=(unit:BaseUnit)=>planningUnitLabel(unit,locale)
  const quantityText=(qty:number,unit:BaseUnit)=>formatPlanningQuantity(qty,unit,locale)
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
    value:lot.id,label:[product.brand,productPresentation(product,ingredient,locale).name,displayDate(lot.purchasedOn),lot.expiresOn?t('directMeal.expiry',{date:displayDate(lot.expiresOn)}):t('directMeal.noExpiry'),quantityText(availableQty,lot.unit)].filter(Boolean).join(' · '),
    keywords:[ingredient.name,...ingredient.aliases],
  }))
  let previewQuantity:number|undefined;try{previewQuantity=amountInput(amount)}catch{/* incomplete quantity */}
  const legacyT=createTranslator('ru')
  const names={date:legacyT('directMeal.dateField'),quantity:legacyT('directMeal.quantityField')}
  return <><form ref={formRef} className={styles.screen} noValidate onChange={event=>{if(event.target instanceof HTMLElement)refreshFieldError(event.currentTarget,event.target,names)}} onSubmit={event=>{
    event.preventDefault()
    if(busy)return
    const form=event.currentTarget
    const invalid=validateRequiredFieldsMessage(form,{names,focus:Boolean(current)})
    if(!current){fail(describeMessage('directMeal.lotRequired'),form,document.getElementById(lotControlId)??undefined);return}
    if(invalid){fail(invalid);return}
    let quantity:number
    try{quantity=amountInput(amount)}
    catch{fail(describeMessage('directMeal.amountFormat'),form,amountRef.current??undefined);return}
    if(quantity<=0||quantity>current.availableQty){fail(describeMessage('directMeal.quantityInvalid'),form,amountRef.current??undefined);return}
    void run(async()=>{
      const input={id,lotId:current.lot.id,date,quantity,unit:current.lot.unit,slot:slot.trim()||undefined}
      if(actual)await planning.recordStockEating({...input,actualTime:actualTime.time||undefined});else await planning.scheduleDirectEating(input)
      onSaved(date)
    },actual?describeMessage('directMeal.savedActual'):describeMessage('directMeal.savedPlan'),undefined,actual?id:undefined)
  }}>
    <p className={styles.muted}>{actual?t('directMeal.actualHelp'):current?t(current.lot.unit==='ml'?'directMeal.planDrinkHelp':'directMeal.planEatHelp'):t('directMeal.planHelp')}</p>
    {date&&date!==selected&&<div className={styles.warning}><p>{t('directMeal.otherDate',{date:displayDate(date)})}</p><Button data-testid="mealPlan.directEatingForm.dateChange" variant="tonal" disabled={busy||actual&&selected>today} onClick={()=>changeDate(selected)}>{t('directMeal.dateChange')}</Button></div>}
    <FloatingLabel caption={<><RequiredText>{t('directMeal.date')}</RequiredText></>}><input data-testid="meal.stock.date" name="date" required type="date" max={actual?today:undefined} disabled={busy} value={date} onChange={event=>changeDate(event.target.value)}/></FloatingLabel>
    {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={busy}/>}
    <SearchSelect testId="meal.stock.lot" id={lotControlId} label={t('directMeal.lot')} required value={lotId} options={choices} disabled={busy}
      placeholder={t('directMeal.chooseLot')} error={lotId&&!current?t('directMeal.lotGone'):undefined}
      onChange={id=>{clearLotError();setLotId(id);setAmount('')}} onCreate={trigger=>{createTrigger.current=trigger;setCreate(true)}} createLabel={t('directMeal.addLot')} createTestId="meal.stock.createLot"/>
    {loading?<p role="status">{t('directMeal.checking')}</p>:!choices.length&&<p className={styles.muted}>{t('directMeal.empty')}</p>}
    {current&&<p className={styles.muted}>{t('directMeal.available',{quantity:quantityText(current.availableQty,current.lot.unit)})}</p>}
    <div className={styles.grid}>
      <FloatingLabel caption={<><RequiredText>{t('directMeal.quantity')}{current?', '+unitLabel(current.lot.unit):''}</RequiredText></>}><input data-testid="meal.stock.quantity" name="quantity" ref={amountRef} required type="number" disabled={busy} min="0.001" max={current?current.availableQty/1000:undefined} step="0.001" value={amount} onChange={event=>setAmount(event.target.value)}/></FloatingLabel>
      <FloatingLabel caption={<>{t('directMeal.slot')}</>}><input data-testid="mealPlan.directEatingForm.slot" disabled={busy} value={slot} onChange={event=>setSlot(event.target.value)}/></FloatingLabel>
    </div>
    {current&&<ProductNutritionPreview product={current.product} ingredient={current.ingredient} quantity={previewQuantity} unit={current.lot.unit} onEdit={busy?undefined:trigger=>{editTrigger.current=trigger;setEditing(current)}}/>}
    <Button data-testid="meal.stock.submit" icon="add" type="submit" disabled={busy||loading}>{actual?t('directMeal.record'):t('directMeal.schedule')}</Button>
  </form>{create&&<StockReceiptDialog allowKindChange returnFocusRef={createTrigger} onCancel={()=>setCreate(false)} onSaved={lotId=>{
    setCreate(false)
    void (async()=>{try{
      const eligible=(await planning.directStock(date)).find(option=>option.lot.id===lotId)
      if(eligible){clearLotError();setLotId(lotId);setAmount('')}
      else notify(describeMessage('directMeal.lotUnavailableAfter'),'info')
    }catch{notify(describeMessage('directMeal.lotAdded'),'info')}})()
  }}/>}
  {editing&&<ProductFormDialog title={t('directMeal.editProduct')} initial={editing.product} ingredients={[editing.ingredient]} allowIngredientCreate={false} returnFocusRef={editTrigger} fallbackFocusRef={amountRef}
    cancel={()=>setEditing(undefined)} save={async(draft,photo)=>{await catalogue.saveProduct(draft,photo);setEditing(undefined);notify(describeMessage('directMeal.productSaved'))}}/>}
  </>
}
