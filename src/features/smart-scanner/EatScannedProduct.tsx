import {productPresentation} from '../../i18n/content/products'
import {useLocale} from '../../i18n/react'
import {message as describeMessage} from '../../i18n/message'
import {useActualTime} from '../planning/ActualTimeField'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {ConsumptionAmountFields} from './ConsumptionAmountFields'
import {ProductNutritionPreview} from '../planning/ProductNutritionPreview'
import { useRef,useState } from 'react'
import {useNotify} from '../../ui/notify'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { planning } from '../../infrastructure/planning/repository'
import { Button } from '../../ui/components'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { amountInput, useAction, useCurrentLocalDate } from '../planning/common'
import { onePurchaseUnit } from '../planning/receiptQuantity'
import styles from '../planning/Planning.module.css'

export function EatScannedProduct({ product:initialProduct, ingredient, onDone,onCancel,diagnosticTrace }: {
  diagnosticTrace?:DiagnosticTrace;product: Product; ingredient: Ingredient; onDone: (product?:Product) => void;onCancel?:()=>void
}) {
  const {t,locale}=useLocale()
  const unitLabel=ingredient.baseUnit==='g'?t('common.unit.g'):ingredient.baseUnit==='ml'?t('common.unit.ml'):t('common.unit.pcs')
  const [product,setProduct]=useState(initialProduct),[editing,setEditing]=useState(false)
  const editTrigger=useRef<HTMLButtonElement|null>(null),amountRef=useRef<HTMLInputElement|null>(null),notify=useNotify()
  const today = useCurrentLocalDate()
  const action = useAction()
  const [id] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(today)
  const actualTime=useActualTime(today,today)
  const packageAmount=onePurchaseUnit(product,ingredient)
  const [quantity, setQuantity] = useState(() => packageAmount)
  const [quantityNote,setQuantityNote]=useState<{kind:'reset';previous:string}|{kind:'preserve'}>()

  function readQuantity(){
    const amount=amountInput(quantity)
    if(!amount)throw new RangeError('nonpositive')
    return amount
  }
  let previewQuantity:number|undefined;try{previewQuantity=readQuantity()}catch{/* incomplete input */}
  return <EntityDialogShell testId="scanner.known.eat" title={ingredient.baseUnit==='ml'?t('scanEat.drinkNow'):t('scanEat.eatNow')} onCancel={()=>onCancel?onCancel():onDone(product)} operation={{ status:action.busy ? 'running' : 'draft' }}>
    {close => <><form className={styles.screen} noValidate aria-busy={action.busy} onChange={event=>action.refresh(event.currentTarget,event.target)} onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      if (!action.validate(form)) return
      let amount: number
      try{amount=readQuantity()}
      catch (error) {
        action.fail(describeMessage(error instanceof RangeError?'scanEat.positiveQuantity':'scanEat.checkQuantity'), form,
          form.elements.namedItem('quantity') as HTMLElement)
        return
      }
      void action.run(async () => {
        await planning.recordProductEating({ id, productId:product.id, date, quantity:amount, unit:ingredient.baseUnit,actualTime:actualTime.time||undefined },diagnosticTrace)
        onDone(product)
      }, describeMessage('scanEat.recorded'),undefined,id)
    }}>
      <strong>{productPresentation(product,ingredient,locale).name}</strong>
      <p className={styles.muted}>{t('scanEat.diaryNoStock')}</p>
      <ConsumptionAmountFields quantity={quantity} onQuantity={value=>{setQuantity(value);setQuantityNote(undefined)}} packageMilli={packageAmount?amountInput(packageAmount):undefined} unitLabel={unitLabel} date={date} today={today} onDate={value=>{setDate(value);actualTime.forDate(value,today)}} time={actualTime.time} onTime={actualTime.setTime} busy={action.busy} amountRef={amountRef}/>
      {quantityNote&&<p className={styles.muted} role="status">{quantityNote.kind==='reset'?t('scanEat.packageChangedReset',{previous:quantityNote.previous||t('scanEat.empty')}):t('scanEat.packageChangedPreserve',{unit:unitLabel})}</p>}
      <ProductNutritionPreview product={product} ingredient={ingredient} quantity={previewQuantity} unit={ingredient.baseUnit} onEdit={action.busy?undefined:trigger=>{editTrigger.current=trigger;setEditing(true)}}/>
      {action.error && <p className={styles.error}>{action.error}</p>}
      <div className={styles.actions}>
        <Button data-testid="smartScanner.eatScannedProduct.recordDiary" icon="check" type="submit" disabled={action.busy}>{t('scanEat.recordDiary')}</Button>
        <Button data-testid="smartScanner.eatScannedProduct.cancel" variant="text" disabled={action.busy} onClick={close}>{t('common.cancel')}</Button>
      </div>
    </form>{editing&&<ProductFormDialog diagnosticTrace={diagnosticTrace} title={t('scanEat.correctProduct')} initial={product} ingredients={[ingredient]} allowIngredientCreate={false} returnFocusRef={editTrigger} fallbackFocusRef={amountRef}
     cancel={()=>setEditing(false)} save={async(draft,photo)=>{
       let previousAmount:number|undefined
       try{previousAmount=readQuantity()}catch{/* keep incomplete input as a visible hint if basis changes */}
       const saved=await catalogue.saveProduct(draft,photo,diagnosticTrace)
       // The existing product cannot change its linked ingredient and its
       // ingredient's base unit is immutable. A changed package is not the
       // same physical amount: preserve the old normalized consumption.
       if(saved.packageQty!==product.packageQty||saved.packageUnit!==product.packageUnit||saved.purchaseMode!==product.purchaseMode){
         setQuantity(previousAmount===undefined?'':String(previousAmount/1000))
         setQuantityNote(previousAmount===undefined?{kind:'reset',previous:quantity}:{kind:'preserve'})
       }
       setProduct(saved);setEditing(false);notify(describeMessage('scanEat.productSaved'))
     }}/>}</>}
  </EntityDialogShell>
}
