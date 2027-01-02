import {useLocale} from '../../i18n/react'
import {message as describeMessage} from '../../i18n/message'
import {ingredientPresentation} from '../../i18n/content/ingredients'
import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {useState} from 'react'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {planning} from '../../infrastructure/planning/repository'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {RequiredText} from '../../ui/RequiredText'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import {ProductNutritionPreview} from '../planning/ProductNutritionPreview'
import {amountInput,useAction,useCurrentLocalDate} from '../planning/common'
import styles from '../planning/Planning.module.css'

/** The generic loose reference is transactional, not a fabricated branded SKU.
 * No persistent data is written by opening the scanner or this form. */
export function IngredientScanActionDialog({ingredient,kind,onDone,onCancel=onDone,diagnosticTrace}:{ingredient:Ingredient;kind:'buy'|'eat';onDone:()=>void;onCancel?:()=>void;diagnosticTrace?:DiagnosticTrace}){
 const {locale,t}=useLocale()
 const unitLabel=ingredient.baseUnit==='g'?t('common.unit.g'):ingredient.baseUnit==='ml'?t('common.unit.ml'):t('common.unit.pcs')
 const today=useCurrentLocalDate(),a=useAction(),[key]=useState(()=>crypto.randomUUID())
 const [quantity,setQuantity]=useState(''),[date,setDate]=useState(today),[expiry,setExpiry]=useState('')
 const actualTime=useActualTime(today,today)
 const buy=kind==='buy'
 let previewQuantity:number|undefined
 try{previewQuantity=amountInput(quantity)}catch{/* incomplete amount */}
 const genericPreview:Product={id:'generic-ingredient:'+ingredient.id,ingredientId:ingredient.id,name:t('scanEat.unbranded',{name:ingredientPresentation(ingredient,locale).name}),purchaseMode:'loose',packageUnit:ingredient.baseUnit,source:'manual',updatedAt:''}
 return <EntityDialogShell title={buy?t('shopping.addPurchase'):ingredient.baseUnit==='ml'?t('scanEat.drinkNow'):t('scanEat.eatNow')} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
  {close=><form className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target)} onSubmit={e=>{
   e.preventDefault();const form=e.currentTarget
   if(!a.validate(form))return
   let amount:number
   try{amount=amountInput(quantity);if(!amount)throw new RangeError('nonpositive')}
   catch(error){a.fail(describeMessage(error instanceof RangeError?'scanEat.positiveQuantity':'scanEat.checkQuantity'),form,form.elements.namedItem('quantity') as HTMLElement);return}
   void a.run(async()=>{
    if(buy)await planning.purchaseIngredient({key,ingredientId:ingredient.id,quantity:amount,unit:ingredient.baseUnit,purchasedOn:date,expiresOn:expiry||undefined},diagnosticTrace)
    else await planning.recordIngredientEating({id:key,ingredientId:ingredient.id,date,quantity:amount,unit:ingredient.baseUnit,actualTime:actualTime.time||undefined},diagnosticTrace)
    onDone()
   },buy?describeMessage('scanEat.purchaseAdded'):describeMessage('scanEat.recorded'),undefined,buy?undefined:key)
  }}>
   <strong>{t('scanEat.unbranded',{name:ingredientPresentation(ingredient,locale).name})}</strong>
   <p className={styles.muted}>{buy?t('scanEat.confirmUnbrandedPurchase'):t('scanEat.ingredientEstimate')}</p>
   <div className={styles.grid}>
    <FloatingLabel caption={<><RequiredText>{t('scanEat.quantityWithUnit',{unit:unitLabel})}</RequiredText></>}><input data-testid="smartScanner.ingredientScanActionDialog.quantityWithUnit" name="quantity" inputMode="decimal" required value={quantity} disabled={a.busy} onChange={e=>setQuantity(e.currentTarget.value)}/></FloatingLabel>
    <FloatingLabel caption={<><RequiredText>{buy?t('scanEat.purchaseDate'):t('scanEat.consumptionDate')}</RequiredText></>}><input data-testid="scanner.ingredient.actionDate" name="date" type="date" max={today} required value={date} disabled={a.busy} onChange={e=>{setDate(e.currentTarget.value);actualTime.forDate(e.currentTarget.value,today)}}/></FloatingLabel>
    {!buy&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
    {buy&&<FloatingLabel caption={t('scanEat.bestBefore')}><input data-testid="smartScanner.ingredientScanActionDialog.bestBefore" name="expires" type="date" min={date} value={expiry} disabled={a.busy} onChange={e=>setExpiry(e.currentTarget.value)}/></FloatingLabel>}
   </div>
   {!buy&&<ProductNutritionPreview product={genericPreview} ingredient={ingredient} quantity={previewQuantity} unit={ingredient.baseUnit}/>}
   {a.error&&<p className={styles.error}>{a.error}</p>}
   <div className={styles.actions}><Button data-testid="smartScanner.ingredientScanActionDialog.recordDiary" icon="check" type="submit" disabled={a.busy}>{buy?t('scanEat.confirmPurchase'):t('scanEat.recordDiary')}</Button><Button data-testid="smartScanner.ingredientScanActionDialog.cancel" variant="text" disabled={a.busy} onClick={close}>{t('common.cancel')}</Button></div>
  </form>}
 </EntityDialogShell>
}
