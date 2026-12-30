import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {consumptionAction} from '../planning/consumptionLabels'
import {useState} from 'react'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {planning} from '../../infrastructure/planning/repository'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {RequiredText} from '../../ui/RequiredText'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import {ProductNutritionPreview} from '../planning/ProductNutritionPreview'
import {amountInput,unitLabel,useAction,useCurrentLocalDate} from '../planning/common'
import styles from '../planning/Planning.module.css'

/** The generic loose reference is transactional, not a fabricated branded SKU.
 * No persistent data is written by opening the scanner or this form. */
export function IngredientScanActionDialog({ingredient,kind,onDone,onCancel=onDone,diagnosticTrace}:{ingredient:Ingredient;kind:'buy'|'eat';onDone:()=>void;onCancel?:()=>void;diagnosticTrace?:DiagnosticTrace}){
 const today=useCurrentLocalDate(),a=useAction(),[key]=useState(()=>crypto.randomUUID())
 const [quantity,setQuantity]=useState(''),[date,setDate]=useState(today),[expiry,setExpiry]=useState('')
 const actualTime=useActualTime(today,today)
 const buy=kind==='buy'
 let previewQuantity:number|undefined
 try{previewQuantity=amountInput(quantity)}catch{/* incomplete amount */}
 const genericPreview:Product={id:'generic-ingredient:'+ingredient.id,ingredientId:ingredient.id,name:ingredient.name+' · Без марки',purchaseMode:'loose',packageUnit:ingredient.baseUnit,source:'manual',updatedAt:''}
 return <EntityDialogShell title={buy?'Добавить покупку':consumptionAction(ingredient.baseUnit)+' сейчас'} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
  {close=><form className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target)} onSubmit={e=>{
   e.preventDefault();const form=e.currentTarget
   if(!a.validate(form))return
   let amount:number
   try{amount=amountInput(quantity);if(!amount)throw Error('Укажите положительное количество.')}
   catch(error){a.fail(error instanceof Error?error.message:'Проверьте количество.',form,form.elements.namedItem('quantity') as HTMLElement);return}
   void a.run(async()=>{
    if(buy)await planning.purchaseIngredient({key,ingredientId:ingredient.id,quantity:amount,unit:ingredient.baseUnit,purchasedOn:date,expiresOn:expiry||undefined},diagnosticTrace)
    else await planning.recordIngredientEating({id:key,ingredientId:ingredient.id,date,quantity:amount,unit:ingredient.baseUnit,actualTime:actualTime.time||undefined},diagnosticTrace)
    onDone()
   },buy?'Покупка добавлена в запасы.':'Употребление записано в дневник.',undefined,buy?undefined:key)
  }}>
   <strong>{ingredient.name} · Без марки</strong>
   <p className={styles.muted}>{buy?'Подтвердите количество. Покупка без марки пополнит запасы.':'КБЖУ — справочная оценка ингредиента. Запись появится в дневнике; остатки не изменятся.'}</p>
   <div className={styles.grid}>
    <FloatingLabel caption={<><RequiredText>Количество, {unitLabel(ingredient.baseUnit)}</RequiredText></>}><input name="quantity" inputMode="decimal" required value={quantity} disabled={a.busy} onChange={e=>setQuantity(e.currentTarget.value)}/></FloatingLabel>
    <FloatingLabel caption={<><RequiredText>{buy?'Дата покупки':'Дата употребления'}</RequiredText></>}><input name="date" type="date" max={today} required value={date} disabled={a.busy} onChange={e=>{setDate(e.currentTarget.value);actualTime.forDate(e.currentTarget.value,today)}}/></FloatingLabel>
    {!buy&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
    {buy&&<FloatingLabel caption={<>Годен до</>}><input name="expires" type="date" min={date} value={expiry} disabled={a.busy} onChange={e=>setExpiry(e.currentTarget.value)}/></FloatingLabel>}
   </div>
   {!buy&&<ProductNutritionPreview product={genericPreview} ingredient={ingredient} quantity={previewQuantity} unit={ingredient.baseUnit}/>}
   {a.error&&<p className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button icon="check" type="submit" disabled={a.busy}>{buy?'Подтвердить покупку':'Записать в дневник'}</Button><Button variant="text" disabled={a.busy} onClick={close}>Отмена</Button></div>
  </form>}
 </EntityDialogShell>
}
