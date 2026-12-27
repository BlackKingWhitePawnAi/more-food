import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { searchIngredients } from '../../domain/catalogue/search'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionResult, type NutritionTotals } from '../../domain/nutrition'
import type { InputUnit, Quantity } from '../../domain/quantities'
import type { RecipeDraft, RecipeItemDraft, ResolvedRecipeItem } from '../../domain/recipes'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import { recipes, type RecipeRepository } from '../../infrastructure/recipes/repository'
import { isPackageUnit, previewCatalogueItem, resolveCatalogueRecipe } from '../../infrastructure/recipes/resolve'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import styles from './Recipes.module.css'
import { RecipeImport } from './RecipeImport'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { ProductForm } from '../catalogue/CatalogueScreen'

const units: Record<InputUnit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.', package: 'Доля упаковки', percent: '% упаковки',
}
const nutrientLabels = { kcal: 'Ккал', proteinG: 'Белки, г', fatG: 'Жиры, г', carbsG: 'Углеводы, г' } as const
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
function formatQuantity(quantity: Quantity): string {
  return `${numberFormat.format(quantity.milli / 1000)} ${units[quantity.unit]}`
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Не удалось сохранить данные рецепта.'
}
function productLabel(product: Product): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? formatQuantity({ milli: product.packageQty, unit: product.packageUnit }) : 'На развес / поштучно'
  return [product.name, product.brand, size].filter(Boolean).join(' · ')
}
function newItem(): RecipeItemDraft {
  return { id: crypto.randomUUID(), ingredientId: '', inputAmount: '', inputUnit: 'g' }
}
function itemDraft(item: ResolvedRecipeItem): RecipeItemDraft {
  return {
    id: item.id, ingredientId: item.ingredientId, productId: item.productId,
    inputAmount: item.inputAmount, inputUnit: item.inputUnit, rawText: item.rawText,
  }
}
function positiveNumber(text: string): number {
  const input = text.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(input) ? Number(input) : NaN
}

function NutritionBlock({ totals, title }: { totals: NutritionTotals; title: string }) {
  return <section className={styles.nutritionBlock} aria-label={title}>
    <h4>{title}</h4>
    <dl className={styles.nutritionGrid}>
      {NUTRIENT_KEYS.map(key => {
        const value = totals[key]
        return <div key={key}><dt>{nutrientLabels[key]}</dt><dd>
          {value.status === 'unknown' ? 'Неизвестно' : numberFormat.format(value.known)}
          {value.status === 'partial' && <small>Неполные данные</small>}
          {value.estimated && <small>Ориентировочно</small>}
        </dd></div>
      })}
    </dl>
  </section>
}

function NutritionSummary({ nutrition }: { nutrition: NutritionResult }) {
  return <div className={styles.nutrition}>
    <NutritionBlock totals={nutrition.whole} title="КБЖУ всего блюда" />
    <NutritionBlock totals={nutrition.perServing} title="КБЖУ на порцию" />
    {nutrition.per100gCooked && <NutritionBlock totals={nutrition.per100gCooked} title="КБЖУ на 100 г готового блюда" />}
    {nutrition.warnings.length > 0 && <p className={styles.hint}>Некоторые данные о составе или коэффициентах пересчёта отсутствуют. Неизвестные значения не учитываются как ноль.</p>}
  </div>
}

function NewScannedProduct({ gtin, initialIngredientId, ingredients, repository, onSelect, onClose }: {
  gtin: string; initialIngredientId: string; ingredients: Ingredient[]; repository: CatalogueRepository;
  onSelect: (product: Product) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current
    if (element && !element.open) element.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return createPortal(<dialog ref={ref} aria-label="Добавить товар в рецепт" className={styles.productDialog}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <ProductForm initialGtin={gtin} initialIngredientId={initialIngredientId} ingredients={ingredients}
      save={async (draft, photo) => { onSelect(await repository.saveProduct(draft, photo)) }} cancel={onClose} />
  </dialog>, document.body)
}

interface RowProps {
  row: RecipeItemDraft
  index: number
  ingredients: Ingredient[]
  products: readonly Product[]
  catalogueRepository: CatalogueRepository
  savedRows: readonly ResolvedRecipeItem[]
  refresh: boolean
  change: (row: RecipeItemDraft) => void
  remove: () => void
  refreshPackage: () => void
}

function RecipeRow({ row, index, ingredients, products, catalogueRepository, savedRows, refresh, change, remove, refreshPackage }: RowProps) {
  const [query, setQuery] = useState('')
  const [scannerOpen, setScannerOpen] = useState(false)
  const [createCode, setCreateCode] = useState<string | null>(null)
  function selectScannedProduct(product: Product) {
    setScannerOpen(false)
    setCreateCode(null)
    const nextIngredient = ingredients.find(item => item.id === product.ingredientId)
    const ingredientChanged = product.ingredientId !== row.ingredientId
    const resetUnit = ingredientChanged || (isPackageUnit(row.inputUnit) && product.purchaseMode !== 'packaged')
    change({ ...row, ingredientId: product.ingredientId, productId: product.id,
      ...(resetUnit ? { inputUnit: nextIngredient?.baseUnit ?? 'g', inputAmount: '' } : {}) })
  }
  const ingredient = ingredients.find(entry => entry.id === row.ingredientId)
  const product = products.find(entry => entry.id === row.productId)
  const found = searchIngredients(ingredients, query)
  // Keep the selected item visible while filtering to avoid an invisible selection.
  const ingredientOptions = ingredient && !found.some(item => item.id === ingredient.id) ? [ingredient, ...found] : found
  const productOptions = products.filter(entry => entry.ingredientId === row.ingredientId)
    .sort((a, b) => productLabel(a).localeCompare(productLabel(b), 'ru'))
  const old = savedRows.find(item => item.id === row.id && item.ingredientId === row.ingredientId && item.productId === row.productId)
  const pinned = refresh ? undefined : old?.packageBasis
  const packaging = product?.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? { milli: product.packageQty, unit: product.packageUnit } : undefined
  const packageAvailable = Boolean(packaging || pinned)
  const currentDiffers = Boolean(pinned && (!packaging || pinned.quantity.milli !== packaging.milli || pinned.quantity.unit !== packaging.unit))
  const preview = previewCatalogueItem(row, ingredients, products, savedRows,
    { refreshPackageBasisFor: refresh ? [row.id] : [] })
  const number = index + 1
  return <fieldset className={styles.row}>
    <legend>Ингредиент {number}</legend>
    <div className={styles.rowGrid}>
      <label>Поиск ингредиента {number}<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Название или синоним" /></label>
      <label>Ингредиент {number}<select value={row.ingredientId} onChange={event => {
        const nextId = event.target.value
        change({ ...row, ingredientId: nextId, productId: undefined, inputUnit: ingredients.find(entry => entry.id === nextId)?.baseUnit ?? 'g', inputAmount: '' })
      }}>
        <option value="">Выберите ингредиент</option>
        {ingredientOptions.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <label>Товар {number}<select value={row.productId ?? ''} disabled={!ingredient} onChange={event => {
        const productId = event.target.value || undefined
        const nextProduct = products.find(entry => entry.id === productId)
        const supportsPackage = nextProduct?.purchaseMode === 'packaged' && nextProduct.packageQty !== undefined
        change({ ...row, productId, ...(!supportsPackage && isPackageUnit(row.inputUnit) ? {
          inputUnit: ingredient?.baseUnit ?? 'g', inputAmount: '',
        } : {}) })
      }}>
        <option value="">Без конкретного товара</option>
        {productOptions.map(entry => <option key={entry.id} value={entry.id}>{productLabel(entry)}{ingredient?.preferredProductId === entry.id ? ' (предпочитаемый)' : ''}</option>)}
      </select></label>
      <label>Количество {number}<input value={String(row.inputAmount)} onChange={event => change({ ...row, inputAmount: event.target.value })} placeholder={row.inputUnit === 'package' ? '1/2 или 0,5' : '100'} autoComplete="off" /></label>
      <label>Единица {number}<select value={row.inputUnit} onChange={event => change({ ...row, inputUnit: event.target.value as InputUnit })}>
        {Object.entries(units).map(([id, label]) => <option key={id} value={id} disabled={isPackageUnit(id as InputUnit) && !packageAvailable}>{label}</option>)}
      </select></label>
    </div>
    {isPackageUnit(row.inputUnit) && <div className={styles.packaging}>
      {(pinned || packaging) && <p>Основа фасовки: {formatQuantity(pinned?.quantity ?? packaging!)}</p>}
      {currentDiffers && <p>Сохранённая фасовка отличается от текущей{packaging ? ` (${formatQuantity(packaging)})` : ' (упаковка больше не задана)'}.</p>}
      {currentDiffers && packaging && <button className={styles.secondary} type="button" onClick={refreshPackage}>Применить текущую фасовку {number}</button>}
      <p className={styles.hint}>Доля 1/2 означает половину упаковки; 50% — тот же расход.</p>
    </div>}
    {row.ingredientId && String(row.inputAmount).trim() && (
      preview.ok
        ? <p className={styles.normalized}>Нормализовано: {formatQuantity(preview.value.normalizedQty)}</p>
        : <p className={styles.error}>{preview.error.message}</p>
    )}
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" onClick={() => setScannerOpen(true)}>Сканировать товар {number}</button>
      <button className={styles.textDanger} type="button" onClick={remove}>Убрать ингредиент {number}</button>
    </div>
    {scannerOpen && <ScannerDialog lookup={gtin => catalogueRepository.findByBarcode(gtin)}
      onClose={() => setScannerOpen(false)} onSelect={selectScannedProduct}
      onCreate={gtin => { setScannerOpen(false); setCreateCode(gtin) }} />}
    {createCode && <NewScannedProduct gtin={createCode} initialIngredientId={row.ingredientId}
      ingredients={ingredients} repository={catalogueRepository} onSelect={selectScannedProduct} onClose={() => setCreateCode(null)} />}
  </fieldset>
}

interface RecipeFormProps {
  initial?: StoredRecipe
  imported?: RecipeDraft
  ingredients: Ingredient[]
  products: Product[]
  repository: RecipeRepository
  catalogueRepository: CatalogueRepository
  onFinish: () => void
}

function RecipeForm({ initial, imported, ingredients, products, repository, catalogueRepository, onFinish }: RecipeFormProps) {
  const [id] = useState(() => initial?.id ?? imported?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(initial?.title ?? imported?.title ?? '')
  const [servings, setServings] = useState(String(initial?.servings ?? imported?.servings ?? 1))
  const [instructions, setInstructions] = useState(initial?.instructions ?? imported?.instructions ?? '')
  const [cookedYield, setCookedYield] = useState(initial?.cookedYield ? String(initial.cookedYield.milli / 1000) : '')
  const [rows, setRows] = useState(() => initial?.items.map(itemDraft) ?? imported?.items.map(row => ({ ...row })) ?? [newItem()])
  const [refreshIds, setRefreshIds] = useState<string[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const savedRows = initial?.items ?? []
  const draft: RecipeDraft = {
    id, title, servings: positiveNumber(servings), items: rows,
    ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
    ...(cookedYield.trim() ? { cookedYieldG: positiveNumber(cookedYield) } : {}),
  }
  const options = { refreshPackageBasisFor: refreshIds }
  const resolved = resolveCatalogueRecipe(draft, ingredients, products, savedRows, options)
  const nutrition = resolved.ok ? calculateNutrition(resolved.value) : undefined
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await repository.save(draft, options)
      onFinish()
    } catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  return <form className={styles.form} onSubmit={submit}>
    <h2>{initial ? 'Редактировать рецепт' : 'Новый рецепт'}</h2>
    <fieldset className={styles.fields} disabled={busy}>
      <legend className={styles.visuallyHidden}>Данные рецепта</legend>
      <div className={styles.metaGrid}>
        <label>Название рецепта<input value={title} onChange={event => setTitle(event.target.value)} required placeholder="Например, гречка с курицей" /></label>
        <label>Порции<input value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" required /></label>
        <label>Масса готового блюда, г (необязательно)<input value={cookedYield} onChange={event => setCookedYield(event.target.value)} inputMode="decimal" /></label>
      </div>
      {rows.map((row, index) => <RecipeRow key={row.id} row={row} index={index} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} savedRows={savedRows}
        refresh={refreshIds.includes(row.id)}
        refreshPackage={() => setRefreshIds(ids => [...new Set([...ids, row.id])])}
        change={next => setRows(current => current.map(item => item.id === row.id ? next : item))}
        remove={() => setRows(current => current.filter(item => item.id !== row.id))}
      />)}
      {rows.length === 0 && <p className={styles.hint}>Добавьте хотя бы один ингредиент.</p>}
      <button type="button" className={styles.secondary} onClick={() => setRows(current => [...current, newItem()])}>Добавить ингредиент</button>
      <label>Приготовление (необязательно)<textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
      <div aria-live="polite">
        {nutrition?.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.hint}>КБЖУ появятся после заполнения допустимых количеств и числа порций.</p>}
      </div>
    </fieldset>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><button type="submit" className={styles.primary} disabled={busy}>Сохранить рецепт</button><button type="button" className={styles.secondary} disabled={busy} onClick={onFinish}>Отмена</button></div>
  </form>
}

function RecipeCard({ recipe, ingredients, products, edit, remove }: {
  recipe: StoredRecipe
  ingredients: Ingredient[]
  products: Product[]
  edit: () => void
  remove: () => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nutrition = calculateNutrition(recipe)
  async function deleteRecipe() {
    setBusy(true)
    setError('')
    try { await remove() }
    catch (e) { setError(errorMessage(e)); setBusy(false) }
  }
  return <article className={styles.card}>
    <h3>{recipe.title}</h3>
    <p className={styles.hint}>Порции: {numberFormat.format(recipe.servings)}</p>
    <ul className={styles.itemList}>
      {recipe.items.map(item => {
        const ingredient = ingredients.find(({ id }) => id === item.ingredientId)
        const product = products.find(({ id }) => id === item.productId)
        return <li key={item.id}>
          <div><strong>{ingredient?.name ?? 'Ингредиент не найден'}</strong>
            {product && <small>{product.name}{product.brand ? ` · ${product.brand}` : ''}</small>}
            {item.packageBasis && <small>Зафиксированная фасовка: {formatQuantity(item.packageBasis.quantity)}</small>}
          </div><span>{formatQuantity(item.normalizedQty)}</span>
        </li>
      })}
    </ul>
    {recipe.instructions && <details><summary>Приготовление</summary><p className={styles.instructions}>{recipe.instructions}</p></details>}
    {nutrition.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.error}>{nutrition.error.message}</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {confirm ? <div className={styles.confirm}><p>Удалить рецепт «{recipe.title}»?</p>
      <div className={styles.actions}><button type="button" className={styles.danger} disabled={busy} onClick={() => void deleteRecipe()}>Да, удалить рецепт</button>
        <button type="button" className={styles.secondary} disabled={busy} onClick={() => setConfirm(false)}>Отмена</button></div></div>
      : <div className={styles.actions}><button className={styles.secondary} type="button" onClick={edit}>Редактировать рецепт</button><button className={styles.textDanger} type="button" onClick={() => setConfirm(true)}>Удалить рецепт</button></div>}
  </article>
}

type FormState = { kind: 'new'; imported?: RecipeDraft } | { kind: 'import' } | { kind: 'edit'; initial: StoredRecipe } | null

export function Recipes({ repository = recipes, catalogueRepository = catalogue }: {
  repository?: RecipeRepository
  catalogueRepository?: CatalogueRepository
} = {}) {
  const [form, setForm] = useState<FormState>(null)
  const [error, setError] = useState('')
  const ingredients = useLiveQuery(() => catalogueRepository.ingredients(), [catalogueRepository])
  const products = useLiveQuery(() => catalogueRepository.products(), [catalogueRepository])
  const saved = useLiveQuery(() => repository.list(), [repository])
  useEffect(() => {
    let active = true
    catalogueRepository.initialize().catch(e => { if (active) setError(errorMessage(e)) })
    return () => { active = false }
  }, [catalogueRepository])
  return <section className={styles.screen} aria-label="Ваши рецепты">
    <header className={styles.toolbar}><div><h2>Ваши рецепты</h2><p className={styles.hint}>Состав, порции и расчёт КБЖУ сохраняются в этом браузере.</p></div>
      {!form && <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={!ingredients || !products || !saved} onClick={() => setForm({ kind: 'import' })}>Импорт из текста</button>
        <button type="button" className={styles.primary} disabled={!ingredients || !products || !saved} onClick={() => setForm({ kind: 'new' })}>Добавить рецепт</button>
      </div>}
    </header>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {!ingredients || !products || !saved ? <p role="status">Загрузка рецептов и каталога…</p> : (
      form?.kind === 'import' ? <RecipeImport ingredients={ingredients} products={products}
        onCancel={() => setForm(null)} onAccept={recipe => {
          // The parser IDs identify text fragments only. New persisted recipe
          // rows get globally unique IDs to avoid conflicts with another import.
          setForm({ kind: 'new', imported: {
            id: recipe.id, title: recipe.title, servings: recipe.servings, instructions: recipe.instructions,
            items: recipe.items.map(item => ({ ...itemDraft(item), id: crypto.randomUUID() })),
          } })
        }} />
      : form ? <RecipeForm key={form.kind === 'edit' ? form.initial.id : form.imported?.id ?? 'new'}
        initial={form.kind === 'edit' ? form.initial : undefined} imported={form.kind === 'new' ? form.imported : undefined}
        repository={repository} catalogueRepository={catalogueRepository} ingredients={ingredients} products={products} onFinish={() => setForm(null)} />
      : saved.length ? <div className={styles.cards}>{saved.map(recipe =>
        <RecipeCard key={recipe.id} recipe={recipe} ingredients={ingredients} products={products}
          edit={() => setForm({ kind: 'edit', initial: recipe })} remove={() => repository.delete(recipe.id)} />)}
      </div> : <div className={styles.empty}><h3>Храните свои рецепты</h3><p>Добавьте своё первое блюдо с ингредиентами из локального каталога.</p></div>
    )}
  </section>
}
