import {ProductNutritionPreview} from '../planning/ProductNutritionPreview'
import { useState } from 'react'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { planning } from '../../infrastructure/planning/repository'
import { Button } from '../../ui/components'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { RequiredText } from '../../ui/RequiredText'
import {ChoiceGroup} from '../../ui/ChoiceGroup'
import {normalizeQuantity} from '../../domain/quantities'
import { amountInput, unitLabel, useAction, useCurrentLocalDate } from '../planning/common'
import { onePurchaseUnit } from '../planning/receiptQuantity'
import styles from '../planning/Planning.module.css'

export function EatScannedProduct({ product, ingredient, onDone }: {
  product: Product; ingredient: Ingredient; onDone: () => void
}) {
  const today = useCurrentLocalDate()
  const action = useAction()
  const [id] = useState(() => crypto.randomUUID())
  const [date, setDate] = useState(today)
  const packageAmount=onePurchaseUnit(product,ingredient)
  const [mode,setMode]=useState<'base'|'package'>('base')
  const [quantity, setQuantity] = useState(() => packageAmount)

  function readQuantity(){
    let amount:number
    if(mode==='package'){
      const result=normalizeQuantity({amount:quantity,unit:'package'},{baseUnit:ingredient.baseUnit,densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG,packageBasis:{productId:product.id,quantity:{milli:product.packageQty??0,unit:product.packageUnit}}})
      if(!result.ok)throw new Error(result.error.message)
      amount=result.value.milli
    }else amount=amountInput(quantity)
    if(!amount)throw new Error('Укажите положительное количество.')
    return amount
  }
  let previewQuantity:number|undefined;try{previewQuantity=readQuantity()}catch{/* incomplete input */}
  return <EntityDialogShell title="Съесть сейчас" onCancel={onDone} operation={{ status:action.busy ? 'running' : 'draft' }}>
    {close => <form className={styles.screen} noValidate aria-busy={action.busy} onChange={event=>action.refresh(event.currentTarget,event.target)} onSubmit={event => {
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
        await planning.recordProductEating({ id, productId:product.id, date, quantity:amount, unit:ingredient.baseUnit })
        onDone()
      }, 'Употребление записано в дневник.')
    }}>
      <strong>{product.name}</strong>
      <p className={styles.muted}>Запись появится в дневнике питания за выбранную дату. Остатки не изменятся.</p>
      {packageAmount&&<ChoiceGroup label="Способ указания количества" name="amountMode" value={mode} disabled={action.busy} options={[{value:'base',label:unitLabel(ingredient.baseUnit)},{value:'package',label:'Доля упаковки'}]} onChange={value=>{setMode(value==='package'?'package':'base');setQuantity(value==='package'?'1':packageAmount)}}/>}
      <div className={styles.grid}>
        <label><RequiredText>Количество, {mode==='package'?'доля упаковки':unitLabel(ingredient.baseUnit)}</RequiredText>
          <input name="quantity" required inputMode={mode==='package'?'text':'decimal'} placeholder={mode==='package'?'Например, 1/2':undefined} value={quantity} disabled={action.busy} onChange={event => setQuantity(event.target.value)} />
        </label>
        <label><RequiredText>Дата употребления</RequiredText>
          <input name="date" type="date" max={today} required value={date} disabled={action.busy} onChange={event => setDate(event.target.value)} />
        </label>
      </div>
      <ProductNutritionPreview product={product} ingredient={ingredient} quantity={previewQuantity} unit={ingredient.baseUnit}/>
      {action.error && <p className={styles.error}>{action.error}</p>}
      <div className={styles.actions}>
        <Button icon="check" type="submit" disabled={action.busy}>Записать в дневник</Button>
        <Button variant="text" disabled={action.busy} onClick={close}>Отмена</Button>
      </div>
    </form>}
  </EntityDialogShell>
}
