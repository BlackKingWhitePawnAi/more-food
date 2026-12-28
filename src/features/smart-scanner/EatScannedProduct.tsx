import { useState } from 'react'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { planning } from '../../infrastructure/planning/repository'
import { Button } from '../../ui/components'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { RequiredText } from '../../ui/RequiredText'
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
  const [quantity, setQuantity] = useState(() => onePurchaseUnit(product, ingredient))

  return <EntityDialogShell title="Съесть сейчас" onCancel={onDone} operation={{ status:action.busy ? 'running' : 'draft' }}>
    {close => <form className={styles.screen} noValidate aria-busy={action.busy} onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      if (!action.validate(form)) return
      let amount: number
      try {
        amount = amountInput(quantity)
        if (!amount) throw new Error('Укажите положительное количество.')
      } catch (error) {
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
      <div className={styles.grid}>
        <label><RequiredText>Количество, {unitLabel(ingredient.baseUnit)}</RequiredText>
          <input name="quantity" required inputMode="decimal" value={quantity} disabled={action.busy} onChange={event => setQuantity(event.target.value)} />
        </label>
        <label><RequiredText>Дата употребления</RequiredText>
          <input name="date" type="date" max={today} required value={date} disabled={action.busy} onChange={event => setDate(event.target.value)} />
        </label>
      </div>
      {action.error && <p className={styles.error}>{action.error}</p>}
      <div className={styles.actions}>
        <Button icon="check" type="submit" disabled={action.busy}>Записать в дневник</Button>
        <Button variant="text" disabled={action.busy} onClick={close}>Отмена</Button>
      </div>
    </form>}
  </EntityDialogShell>
}
