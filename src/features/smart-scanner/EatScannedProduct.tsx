import {useActualTime} from '../planning/ActualTimeField'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {consumptionAction} from '../planning/consumptionLabels'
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
import { amountInput, unitLabel, useAction, useCurrentLocalDate } from '../planning/common'
import { onePurchaseUnit } from '../planning/receiptQuantity'
import styles from '../planning/Planning.module.css'

export function EatScannedProduct({ product:initialProduct, ingredient, onDone,onCancel,diagnosticTrace }: {
  diagnosticTrace?:DiagnosticTrace;product: Product; ingredient: Ingredient; onDone: (product?:Product) => void;onCancel?:()=>void
}) {
  const [product,setProduct]=useState(initialProduct),[editing,setEditing]=useState(false)
  const editTrigger=useRef<HTMLButtonElement|null>(null),amountRef=useRef<HTMLInputElement|null>(null),notify=useNotify()
  const today = useCurrentLocalDate()
  const action = useAction()
  const [id] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(today)
  const actualTime=useActualTime(today,today)
  const packageAmount=onePurchaseUnit(product,ingredient)
  const [quantity, setQuantity] = useState(() => packageAmount)
  const [quantityNote,setQuantityNote]=useState('')

  function readQuantity(){
    const amount=amountInput(quantity)
    if(!amount)throw new Error('Укажите положительное количество.')
    return amount
  }
  let previewQuantity:number|undefined;try{previewQuantity=readQuantity()}catch{/* incomplete input */}
  return <EntityDialogShell title={consumptionAction(ingredient.baseUnit)+" сейчас"} onCancel={()=>onCancel?onCancel():onDone(product)} operation={{ status:action.busy ? 'running' : 'draft' }}>
    {close => <><form className={styles.screen} noValidate aria-busy={action.busy} onChange={event=>action.refresh(event.currentTarget,event.target)} onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      if (!action.validate(form)) return
      let amount: number
      try{amount=readQuantity()}
      catch (error) {
        action.fail(error instanceof Error ? error.message : 'Проверьте количество.', form,
          form.elements.namedItem('quantity') as HTMLElement)
        return
      }
      void action.run(async () => {
        await planning.recordProductEating({ id, productId:product.id, date, quantity:amount, unit:ingredient.baseUnit,actualTime:actualTime.time||undefined },diagnosticTrace)
        onDone(product)
      }, 'Употребление записано в дневник.',undefined,id)
    }}>
      <strong>{product.name}</strong>
      <p className={styles.muted}>Запись появится в дневнике питания за выбранную дату. Остатки не изменятся.</p>
      <ConsumptionAmountFields quantity={quantity} onQuantity={value=>{setQuantity(value);setQuantityNote('')}} packageMilli={packageAmount?amountInput(packageAmount):undefined} unitLabel={unitLabel(ingredient.baseUnit)} date={date} today={today} onDate={value=>{setDate(value);actualTime.forDate(value,today)}} time={actualTime.time} onTime={actualTime.setTime} busy={action.busy} amountRef={amountRef}/>
      {quantityNote&&<p className={styles.muted} role="status">{quantityNote}</p>}
      <ProductNutritionPreview product={product} ingredient={ingredient} quantity={previewQuantity} unit={ingredient.baseUnit} onEdit={action.busy?undefined:trigger=>{editTrigger.current=trigger;setEditing(true)}}/>
      {action.error && <p className={styles.error}>{action.error}</p>}
      <div className={styles.actions}>
        <Button icon="check" type="submit" disabled={action.busy}>Записать в дневник</Button>
        <Button variant="text" disabled={action.busy} onClick={close}>Отмена</Button>
      </div>
    </form>{editing&&<ProductFormDialog diagnosticTrace={diagnosticTrace} title="Исправить данные товара" initial={product} ingredients={[ingredient]} allowIngredientCreate={false} returnFocusRef={editTrigger} fallbackFocusRef={amountRef}
     cancel={()=>setEditing(false)} save={async(draft,photo)=>{
       let previousAmount:number|undefined
       try{previousAmount=readQuantity()}catch{/* keep incomplete input as a visible hint if basis changes */}
       const saved=await catalogue.saveProduct(draft,photo,diagnosticTrace)
       // The existing product cannot change its linked ingredient and its
       // ingredient's base unit is immutable. A changed package is not the
       // same physical amount: preserve the old normalized consumption.
       if(saved.packageQty!==product.packageQty||saved.packageUnit!==product.packageUnit||saved.purchaseMode!==product.purchaseMode){
         setQuantity(previousAmount===undefined?'':String(previousAmount/1000))
         setQuantityNote(previousAmount===undefined?'Фасовка изменилась. Введите количество заново. Прежний ввод: '+(quantity||'пусто')+'.':'Фасовка изменилась. Сохранено прежнее количество в '+unitLabel(ingredient.baseUnit)+'.')
       }
       setProduct(saved);setEditing(false);notify('Товар сохранён. КБЖУ черновика обновлены.')
     }}/>}</>}
  </EntityDialogShell>
}
