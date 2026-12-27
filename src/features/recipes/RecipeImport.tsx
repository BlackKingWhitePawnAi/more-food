import { useEffect, useRef, useState } from 'react'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { InputUnit } from '../../domain/quantities'
import type { ResolvedRecipe } from '../../domain/recipes'
import {
  parseRecipeText, reviewImportedDraft,
  type ExtractedItem, type ImportedRecipeDraft, type ImportedRowDecision,
} from '../../infrastructure/import'
import styles from './RecipeImport.module.css'
import { Badge, Button } from '../../ui/components'

const units: Record<InputUnit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.', package: 'Доля упаковки', percent: '% упаковки',
}

interface RowState {
  ingredientId: string
  productId: string
  amount: string
  unit: InputUnit | ''
  confirmed: boolean
  excluded: boolean
  reason: string
  confirmPackageSizeCorrection: boolean
  /** Only the decision fields are changed by one-tap removal; undo restores them. */
  quickRemoval?: Pick<RowState,'confirmed'|'excluded'|'reason'>
}

function initialRow(source: ExtractedItem): RowState {
  // For an unsupported measure or multiple quantities, a new value must be
  // typed explicitly. Otherwise selecting ml could accidentally turn 1 spoon
  // into 1 ml even though no conversion was established.
  const requiresNewAmount = source.unit === 'tbsp' || source.unit === 'tsp' || source.unit === 'glass'
    || source.unit === 'unknown' || source.issues.some(issue => issue.code === 'ambiguous-amount')
  return {
    ingredientId: source.ingredientId ?? '',
    productId: source.productId ?? '',
    amount: requiresNewAmount ? '' : source.amountText ?? '',
    unit: !requiresNewAmount && source.unit !== null && source.unit in units ? source.unit as InputUnit : '',
    confirmed: false,
    excluded: false,
    reason: '',
    confirmPackageSizeCorrection: false,
  }
}

function productLabel(product: Product): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? `${product.packageQty / 1000} ${units[product.packageUnit]}` : 'На развес / поштучно'
  return [product.name, product.brand, size].filter(Boolean).join(' · ')
}

function parsePositive(value: string): number {
  const text = value.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN
}

function ReviewRow({
  source, row, index, ingredients, products, change,
}: {
  source: ExtractedItem
  row: RowState
  index: number
  ingredients: readonly Ingredient[]
  products: readonly Product[]
  change: (row: RowState) => void
}) {
  const number = index + 1
  const fieldset=useRef<HTMLFieldSetElement>(null)
  const restoreFocus=useRef(false)
  const removed=Boolean(row.quickRemoval)
  useEffect(()=>{
    if(restoreFocus.current){restoreFocus.current=false;fieldset.current?.querySelector<HTMLButtonElement>('[data-quick-action]')?.focus({preventScroll:true})}
  },[removed])
  const proposed = ingredients.filter(ingredient => source.candidateIds.includes(ingredient.id))
  const other = ingredients.filter(ingredient => !source.candidateIds.includes(ingredient.id))
  const applicableProducts = products.filter(product => product.ingredientId === row.ingredientId)
  const proposedProducts = applicableProducts.filter(product => source.productCandidateIds.includes(product.id))
  const otherProducts = applicableProducts.filter(product => !source.productCandidateIds.includes(product.id))
  const packageMode = row.unit === 'package' || row.unit === 'percent'
  const selectedProduct = applicableProducts.find(product => product.id === row.productId)
  const hasPackage = selectedProduct?.purchaseMode === 'packaged' && selectedProduct.packageQty !== undefined
  function edit(patch: Partial<RowState>) {
    change({ ...row, ...patch, confirmed: false })
  }
  function removeRow() {
    restoreFocus.current=true
    change({...row,quickRemoval:{confirmed:row.confirmed,excluded:row.excluded,reason:row.reason},
      excluded:true,confirmed:true,reason:'Неверно распознано'})
  }
  function restoreRow() {
    const {quickRemoval,...previous}=row
    if(quickRemoval){restoreFocus.current=true;change({...previous,...quickRemoval})}
  }
  if(row.quickRemoval) return <fieldset ref={fieldset} className={styles.removedRow}>
    <legend>Строка {number}</legend>
    <div className={styles.removedContent}><Badge tone="info">Исключено</Badge><p className={styles.raw}>{source.rawText}</p><p className={styles.hint}>Неверно распознано · останется в заметках, не в ингредиентах.</p></div>
    <Button data-quick-action variant="tonal" icon="repeat" onClick={restoreRow} aria-label={'Вернуть строку '+number}>Вернуть</Button>
  </fieldset>
  return <fieldset ref={fieldset} className={styles.row}>
    <legend>Строка {number} · исходник</legend>
    <div className={styles.rowHeader}><p className={styles.raw}>{source.rawText}</p>
      <Button data-quick-action variant="text" icon="delete" className={styles.removeRow} onClick={removeRow}>Удалить строку {number}</Button>
    </div>
    <p className={styles.match}>
      {source.matchStatus === 'exact' ? 'Найден ингредиент' : source.matchStatus === 'suggested'
        ? 'Предложено соответствие' : source.matchStatus === 'ambiguous'
          ? 'Несколько возможных ингредиентов' : 'Ингредиент не найден'}
      {source.brand && ` · Марка: ${source.brand}`}
      {source.range && ` · Диапазон: ${source.range.min}–${source.range.max}`}
      {source.packageSize && ` · В исходнике упаковка ${source.packageSize.amount} ${units[source.packageSize.unit]}`}
    </p>
    {source.issues.length > 0 && <ul className={styles.issues}>
      {source.issues.map(issue => <li key={issue.code}>{issue.message}</li>)}
    </ul>}
    <label className={styles.check}>
      <input type="checkbox" checked={row.excluded} onChange={event => edit({ excluded: event.target.checked })} />
      Исключить строку {number} из количественного рецепта
    </label>
    {row.excluded
      ? <label>Причина исключения {number}
        <input value={row.reason} onChange={event => edit({ reason: event.target.value })} placeholder="Например, по вкусу" />
      </label>
      : <>
        <div className={styles.rowGrid}>
          <label>Ингредиент строки {number}
            <select value={row.ingredientId} onChange={event => edit({
              ingredientId: event.target.value, productId: '', confirmPackageSizeCorrection: false,
            })}>
              <option value="">Выберите ингредиент</option>
              {proposed.length > 0 && <optgroup label="Кандидаты из текста">
                {proposed.map(ingredient => <option key={ingredient.id} value={ingredient.id}>{ingredient.name}</option>)}
              </optgroup>}
              <optgroup label="Остальной каталог">
                {other.map(ingredient => <option key={ingredient.id} value={ingredient.id}>{ingredient.name}</option>)}
              </optgroup>
            </select>
          </label>
          <label>Товар строки {number}
            <select disabled={!row.ingredientId} value={row.productId} onChange={event => edit({
              productId: event.target.value, confirmPackageSizeCorrection: false,
            })}>
              <option value="">Без конкретного товара</option>
              {proposedProducts.length > 0 && <optgroup label="Кандидаты из текста">
                {proposedProducts.map(product => <option key={product.id} value={product.id}>{productLabel(product)}</option>)}
              </optgroup>}
              <optgroup label="Другие товары этого ингредиента">
                {otherProducts.map(product => <option key={product.id} value={product.id}>{productLabel(product)}</option>)}
              </optgroup>
            </select>
          </label>
          <label>Количество строки {number}
            <input value={row.amount} onChange={event => edit({ amount: event.target.value })} autoComplete="off" placeholder="Например, 100 или 1/2" />
          </label>
          <label>Единица строки {number}
            <select value={row.unit} onChange={event => edit({ unit: event.target.value as InputUnit | '', confirmPackageSizeCorrection: false })}>
              <option value="">Уточните единицу</option>
              {Object.entries(units).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        </div>
        {source.unit === 'tbsp' || source.unit === 'tsp' || source.unit === 'glass'
          ? <p className={styles.hint}>Введите подтверждённый итоговый объём в мл или массу в граммах; ложка/стакан не переводятся автоматически.</p> : null}
        {packageMode && !hasPackage && <p className={styles.hint}>Для доли упаковки необходимо выбрать товар с заданной фасовкой.</p>}
        {packageMode && selectedProduct && source.packageSize && <label className={styles.check}>
          <input type="checkbox" checked={row.confirmPackageSizeCorrection}
            onChange={event => edit({ confirmPackageSizeCorrection: event.target.checked })} />
          Я подтверждаю изменение фасовки строки {number}, если она отличается от указанной в исходнике
        </label>}
      </>}
    <label className={styles.check}>
      <input type="checkbox" checked={row.confirmed} onChange={event => change({ ...row, confirmed: event.target.checked })} />
      {row.excluded ? `Подтверждаю исключение строки ${number}` : `Подтверждаю данные строки ${number}`}
    </label>
  </fieldset>
}

export function RecipeImport({ ingredients, products, onAccept, onCancel }: {
  ingredients: readonly Ingredient[]
  products: readonly Product[]
  onAccept: (recipe: ResolvedRecipe) => void
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<ImportedRecipeDraft | null>(null)
  const [title, setTitle] = useState('')
  const [servings, setServings] = useState('')
  const [instructions, setInstructions] = useState('')
  const [rows, setRows] = useState<RowState[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  function parse() {
    const next = parseRecipeText(text, { ingredients, products })
    setDraft(next)
    setTitle(next.title ?? '')
    setServings(next.servings === null ? '' : String(next.servings))
    setInstructions([next.instructions, next.notes].filter(Boolean).join('\n\n'))
    setRows(next.items.map(initialRow))
    setError('')
    setNotice(`Распознано строк: ${next.items.length}. Проверьте ингредиенты; ошибочные строки можно удалить одним нажатием.`)
  }

  function accept() {
    if (!draft) return
    setError('')
    const decisions: ImportedRowDecision[] = []
    for (const [index, row] of rows.entries()) {
      const rowId = draft.items[index]?.id
      if (!rowId || !row.confirmed) {
        setError('Подтвердите каждую строку или явно исключите её.')
        return
      }
      if (row.excluded) {
        decisions.push({ rowId, confirmed: true, excluded: true, reason: row.reason })
      } else {
        if (!row.ingredientId || !row.unit || !row.amount.trim()) {
          setError(`Строка ${index + 1}: заполните ингредиент, количество и единицу.`)
          return
        }
        decisions.push({
          rowId, confirmed: true, ingredientId: row.ingredientId,
          ...(row.productId ? { productId: row.productId } : {}),
          amount: row.amount, unit: row.unit,
          ...(row.confirmPackageSizeCorrection ? { confirmPackageSizeCorrection: true } : {}),
        })
      }
    }
    const reviewed = reviewImportedDraft(draft, {
      recipeId: crypto.randomUUID(), title, servings: parsePositive(servings),
      instructions, rows: decisions,
    }, { ingredients, products })
    if (!reviewed.ok) { setError(reviewed.error.message); return }
    onAccept(reviewed.value)
  }

  return <section className={styles.panel} aria-labelledby="recipe-import-title">
    <h2 id="recipe-import-title">Импорт рецепта из текста</h2>
    <p className={styles.hint}>Вставьте русский текст рецепта. Распознавание выполняется на устройстве, без сервера. Ничего не сохраняется автоматически.</p>
    <label>Текст рецепта
      <textarea rows={7} value={text} onChange={event => {
        setText(event.target.value)
        setDraft(null)
        setNotice('')
        setError('')
      }} placeholder={'Блюдо (2 порции)\nГречка — 100 г\nСоль — по вкусу'} />
    </label>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={parse} disabled={!text.trim()}>Распознать текст</button>
      <button type="button" className={styles.secondary} onClick={onCancel}>Отмена импорта</button>
    </div>
    {notice && <p role="status" className={styles.hint}>{notice}</p>}
    {draft && <>
      {draft.issues.length > 0 && <ul className={styles.issues}>
        {draft.issues.map(issue => <li key={issue.code}>{issue.message}</li>)}
      </ul>}
      <div className={styles.rowGrid}>
        <label>Название из текста<input value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>Порции из текста<input value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" /></label>
      </div>
      {draft.items.map((source, index) => {
        const row = rows[index]
        return row && <ReviewRow key={source.id} source={source} row={row} index={index} ingredients={ingredients}
          products={products} change={next => {
            setRows(current => current.map((entry, i) => i === index ? next : entry))
            setError('')
          }} />
      })}
      <label>Приготовление из текста<textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
      <p className={styles.hint}>Удалённые строки не участвуют в расчётах; их исходный текст остаётся в заметках. Подтверждено строк: {rows.filter(row => row.confirmed).length} из {rows.length}. После переноса можно редактировать рецепт; для записи в браузер нажмите «Сохранить рецепт».</p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        <button type="button" className={styles.primary} onClick={accept} disabled={rows.length === 0 || !rows.every(row => row.confirmed)}>Перенести в форму рецепта</button>
      </div>
    </>}
  </section>
}
