import { RequiredText } from '../../ui/RequiredText'
import { focusField } from '../../ui/formValidation'
import { hasBusyAppOperation, trackAppOperation } from '../../app/updateGuard'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { ingredientOptions } from '../catalogue/ingredientOptions'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionResult, type NutritionTotals } from '../../domain/nutrition'
import { normalizeQuantity, type InputUnit, type Quantity } from '../../domain/quantities'
import { RECIPE_CATEGORIES, recipeCategoryLabels, type RecipeCategory, type RecipeDraft, type RecipeItemDraft, type ResolvedRecipeItem } from '../../domain/recipes'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import { recipes, type RecipeRepository } from '../../infrastructure/recipes/repository'
import { isPackageUnit, previewCatalogueItem, resolveCatalogueRecipe } from '../../infrastructure/recipes/resolve'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import styles from './Recipes.module.css'
import { RecipeImport } from './RecipeImport'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { ProductForm } from '../catalogue/CatalogueScreen'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { Icon, recipeCategoryIcons } from '../../app/Icon'
import { Badge, Button, Chip, IconButton } from '../../ui/components'
import { useNotify } from '../../ui/notify'

const units: Record<InputUnit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.', package: 'Доля упаковки', percent: '% упаковки',
}
const nutrientLabels = { kcal: 'Ккал', proteinG: 'Белки, г', fatG: 'Жиры, г', carbsG: 'Углеводы, г' } as const
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 })
function formatQuantity(quantity: Quantity): string {
  return `${numberFormat.format(quantity.milli / 1000)} ${units[quantity.unit]}`
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Не удалось сохранить рецепт.'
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
          {value.estimated && value.status !== 'unknown' && <><span className={styles.visuallyHidden}>Ориентировочно: </span><span aria-hidden="true">≈</span></>}
          {value.status === 'unknown' ? 'Неизвестно' : numberFormat.format(value.known)}
          {value.status === 'partial' && <small>Неполные данные</small>}
        </dd></div>
      })}
    </dl>
    {NUTRIENT_KEYS.some(key=>totals[key].estimated&&totals[key].status!=='unknown')&&<p className={styles.nutritionLegend}>≈ Ориентировочно</p>}
  </section>
}

function NutritionSummary({ nutrition }: { nutrition: NutritionResult }) {
  return <div className={styles.nutrition}>
    <NutritionBlock totals={nutrition.whole} title="КБЖУ всего блюда" />
    <NutritionBlock totals={nutrition.perServing} title="КБЖУ на порцию" />
    {nutrition.per100gCooked && <NutritionBlock totals={nutrition.per100gCooked} title="КБЖУ на 100 г готового блюда" />}
    {nutrition.warnings.length > 0 && <p className={styles.hint}>Для части ингредиентов не хватает данных для расчёта КБЖУ. Неизвестные значения не считаются нулём.</p>}
  </div>
}

function NewScannedProduct({ gtin, offDraft, startWithLabel, initialIngredientId, ingredients, repository, onSelect, onClose }: {
  gtin?: string; offDraft?:OffDraft; startWithLabel?:boolean; initialIngredientId: string; ingredients: Ingredient[]; repository: CatalogueRepository;
  onSelect: (product: Product) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [labelOpen,setLabelOpen]=useState(Boolean(startWithLabel))
  useEffect(() => {
    const element = ref.current
    if (element && !element.open) element.showModal()
    return () => { if (element?.open) element.close() }
  }, [])
  return createPortal(<dialog ref={ref} aria-label="Добавить товар в рецепт" className={styles.productDialog}
    onCancel={event => { event.preventDefault(); if(hasBusyAppOperation(event.currentTarget))return; if(labelOpen)setLabelOpen(false);else onClose() }}
    onSubmit={event=>event.stopPropagation()}>
    <ProductForm initialGtin={gtin} initialOffDraft={offDraft} controlledLabelOpen={labelOpen} onLabelOpenChange={setLabelOpen} initialIngredientId={initialIngredientId} ingredients={ingredients}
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
  submitted: boolean
  change: (row: RecipeItemDraft) => void
  remove: () => void
  refreshPackage: () => void
}

function invalidRecipeControl(row:RecipeItemDraft,ingredients:readonly Ingredient[],products:readonly Product[],code?:string) {
  const ingredient=ingredients.find(item=>item.id===row.ingredientId)
  const product=products.find(item=>item.id===row.productId)
  if(!ingredient)return 'ingredient'
  if(row.productId&&(!product||product.ingredientId!==ingredient.id)||code==='MISSING_PACKAGE'||code==='INVALID_PACKAGE')return 'product'
  if(code==='INVALID_UNIT'||code==='MISSING_CONVERSION'||code==='INVALID_FACTOR')return 'unit'
  return 'amount'
}

function RecipeRow({ row, index, ingredients, products, catalogueRepository, savedRows, refresh, submitted, change, remove, refreshPackage }: RowProps) {
  const [quantityReset, setQuantityReset] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [createProduct,setCreateProduct]=useState<{gtin?:string;offDraft?:OffDraft;startWithLabel?:boolean}|null>(null)
  function selectScannedProduct(product: Product) {
    setScannerOpen(false)
    setCreateProduct(null)
    const nextIngredient = ingredients.find(item => item.id === product.ingredientId)
    const ingredientChanged = product.ingredientId !== row.ingredientId
    const resetUnit = ingredientChanged || (isPackageUnit(row.inputUnit) && (product.purchaseMode !== 'packaged' || product.packageQty === undefined))
    setQuantityReset(resetUnit && Boolean(String(row.inputAmount).trim()))
    change({ ...row, ingredientId: product.ingredientId, productId: product.id,
      ...(resetUnit ? { inputUnit: nextIngredient?.baseUnit ?? 'g', inputAmount: '' } : {}) })
  }
  const ingredient = ingredients.find(entry => entry.id === row.ingredientId)
  const product = products.find(entry => entry.id === row.productId)
  const linkedIngredients = new Map(ingredients.map(entry => [entry.id, entry]))
  const orderedProducts = products.filter(entry => linkedIngredients.has(entry.ingredientId))
    .sort((a, b) => Number(b.ingredientId === row.ingredientId) - Number(a.ingredientId === row.ingredientId)
      || productLabel(a).localeCompare(productLabel(b), 'ru'))
  const productOptions: SearchOption[] = [{ value: '', label: 'Без конкретного товара' },
    ...orderedProducts.map(entry => {
      const linked = linkedIngredients.get(entry.ingredientId)!
      const matching = entry.ingredientId === row.ingredientId
      const preferred = linked.preferredProductId === entry.id ? ' (предпочитаемый)' : ''
      return {
        value: entry.id,
        label: productLabel(entry) + preferred + (matching ? '' : ' · Ингредиент: ' + linked.name),
        keywords: [entry.name, entry.brand ?? '', entry.gtin14 ?? '', linked.name, ...linked.aliases],
        group: matching ? 'Товары выбранного ингредиента' : row.ingredientId ? 'Другие товары каталога' : 'Все товары каталога',
      }
    }),
  ]
  const old = savedRows.find(item => item.id === row.id && item.ingredientId === row.ingredientId && item.productId === row.productId)
  const pinned = refresh ? undefined : old?.packageBasis
  const packaging = product?.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? { milli: product.packageQty, unit: product.packageUnit } : undefined
  const packageAvailable = Boolean(packaging || pinned)
  const currentDiffers = Boolean(pinned && (!packaging || pinned.quantity.milli !== packaging.milli || pinned.quantity.unit !== packaging.unit))
  const preview = previewCatalogueItem(row, ingredients, products, savedRows,
    { refreshPackageBasisFor: refresh ? [row.id] : [] })
  const number = index + 1
  const rowError = submitted && !preview.ok ? preview.error.message : ''
  const invalidControl = invalidRecipeControl(row,ingredients,products,preview.ok?undefined:preview.error.code)
  const errorId = 'recipe-row-error-' + row.id
  return <fieldset className={styles.row}>
    <legend>Ингредиент {number}</legend>
    <div className={styles.rowGrid}>
      <SearchSelect label={'Ингредиент '+number} id={'row-'+row.id+'-ingredient'} required
        value={row.ingredientId} options={ingredientOptions(ingredients)} placeholder="Выберите ингредиент"
        error={rowError && invalidControl === 'ingredient' ? rowError : undefined} onChange={nextId => {
        if (nextId === row.ingredientId) return
        const nextUnit = ingredients.find(entry => entry.id === nextId)?.baseUnit ?? 'g'
        const canKeepAmount = Boolean(nextId && row.inputUnit === nextUnit)
        setQuantityReset(!canKeepAmount && Boolean(String(row.inputAmount).trim()))
        change({ ...row, ingredientId: nextId, productId: undefined, inputUnit: nextUnit, inputAmount: canKeepAmount ? row.inputAmount : '' })
      }} />
      <SearchSelect label={'Товар '+number} id={'row-'+row.id+'-product'}
        required={isPackageUnit(row.inputUnit)} options={productOptions}
        value={row.productId??''} placeholder="Без конкретного товара"
        error={rowError&&invalidControl==='product'?rowError:undefined} onChange={productId=>{
          if(!productId){
            const resetUnit=isPackageUnit(row.inputUnit)
            setQuantityReset(resetUnit&&Boolean(String(row.inputAmount).trim()))
            change({...row,productId:undefined,...(resetUnit?{inputUnit:ingredient?.baseUnit??'g',inputAmount:''}:{})})
            return
          }
          const selected=products.find(entry=>entry.id===productId)
          if(selected&&linkedIngredients.has(selected.ingredientId))selectScannedProduct(selected)
        }}/>
      <label><RequiredText>Количество {number}</RequiredText><input required data-recipe-field={'row-'+row.id+'-amount'} aria-invalid={Boolean(rowError && invalidControl === 'amount')} aria-describedby={rowError && invalidControl === 'amount' ? errorId : undefined} value={String(row.inputAmount)} onChange={event => { setQuantityReset(false); change({ ...row, inputAmount: event.target.value }) }} placeholder={row.inputUnit === 'package' ? '1/2 или 0,5' : '100'} autoComplete="off" />{rowError&&invalidControl==='amount'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</label>
      <label><RequiredText>Единица {number}</RequiredText><select required data-recipe-field={'row-'+row.id+'-unit'} aria-invalid={Boolean(rowError&&invalidControl==='unit')} aria-describedby={rowError&&invalidControl==='unit'?errorId:undefined} value={row.inputUnit} onChange={event => change({ ...row, inputUnit: event.target.value as InputUnit })}>
        {Object.entries(units).map(([id, label]) => <option key={id} value={id} disabled={isPackageUnit(id as InputUnit) && !packageAvailable}>{label}</option>)}
      </select>{rowError&&invalidControl==='unit'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</label>
    </div>
    {isPackageUnit(row.inputUnit) && <div className={styles.packaging}>
      {(pinned || packaging) && <p>Основа фасовки: {formatQuantity(pinned?.quantity ?? packaging!)}</p>}
      {currentDiffers && <p>Сохранённая фасовка отличается от текущей{packaging ? ` (${formatQuantity(packaging)})` : ' (упаковка больше не задана)'}.</p>}
      {currentDiffers && packaging && <button className={styles.secondary} type="button" onClick={refreshPackage}>Применить текущую фасовку {number}</button>}
      <p className={styles.hint}>Доля 1/2 означает половину упаковки; 50% — тот же расход.</p>
    </div>}
    {quantityReset && <p className={styles.hint}>Ингредиент или единица изменились. Введите количество заново.</p>}
    {row.ingredientId && String(row.inputAmount).trim() && (
      preview.ok
        ? <p className={styles.normalized}>Нормализовано: {formatQuantity(preview.value.normalizedQty)}</p>
        : rowError?null:<p className={styles.hint}>{preview.error.message}</p>
    )}
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" onClick={() => setScannerOpen(true)}>Сканировать товар {number}</button>
      <button className={styles.textDanger} type="button" onClick={remove}>Убрать ингредиент {number}</button>
    </div>
    {scannerOpen && <ScannerDialog lookup={gtin => catalogueRepository.findByBarcode(gtin)}
      onClose={() => setScannerOpen(false)} onSelect={selectScannedProduct}
      onCreate={(gtin,offDraft)=>{setScannerOpen(false);setCreateProduct({gtin,offDraft})}}
      onCreateManual={()=>{setScannerOpen(false);setCreateProduct({})}}
      onCreateLabel={gtin=>{setScannerOpen(false);setCreateProduct({gtin,startWithLabel:true})}} /> }
    {createProduct && <NewScannedProduct {...createProduct} initialIngredientId={row.ingredientId}
      ingredients={ingredients} repository={catalogueRepository} onSelect={selectScannedProduct} onClose={() => setCreateProduct(null)} />}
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
  onSaved: (title: string) => void
}

function RecipeForm({ initial, imported, ingredients, products, repository, catalogueRepository, onFinish, onSaved }: RecipeFormProps) {
  const [id] = useState(() => initial?.id ?? imported?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(initial?.title ?? imported?.title ?? '')
  const [category,setCategory]=useState<RecipeCategory|undefined>(initial?.category ?? imported?.category)
  const [servings, setServings] = useState(String(initial?.servings ?? imported?.servings ?? 1))
  const [instructions, setInstructions] = useState(initial?.instructions ?? imported?.instructions ?? '')
  const [cookedYield, setCookedYield] = useState(initial?.cookedYield ? String(initial.cookedYield.milli / 1000) : '')
  const [rows, setRows] = useState(() => initial?.items.map(itemDraft) ?? imported?.items.map(row => ({ ...row })) ?? [newItem()])
  const [refreshIds, setRefreshIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const saving = useRef(false)
  const notify = useNotify()
  const savedRows = initial?.items ?? []
  const draft: RecipeDraft = {
    id, title, servings: positiveNumber(servings), items: rows,
    ...(category ? {category} : {}),
    ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
    ...(cookedYield.trim() ? { cookedYieldG: positiveNumber(cookedYield) } : {}),
  }
  const options = { refreshPackageBasisFor: refreshIds }
  const resolved = resolveCatalogueRecipe(draft, ingredients, products, savedRows, options)
  const nutrition = resolved.ok ? calculateNutrition(resolved.value) : undefined
  // Keep validation explicit rather than relying on browser-specific required tooltips.
  const titleError = !title.trim() ? 'Укажите название рецепта.' : ''
  const servingsError = !Number.isFinite(draft.servings) || draft.servings <= 0 ? 'Укажите положительное число порций.' : ''
  const yieldResult = draft.cookedYieldG === undefined ? undefined : normalizeQuantity({amount:draft.cookedYieldG,unit:'g'}, {baseUnit:'g'})
  const yieldError = yieldResult && (!yieldResult.ok || yieldResult.value.milli <= 0) ? 'Укажите положительную допустимую массу готового блюда.' : ''
  const rowErrors = rows.flatMap((row, index) => {
    const result = previewCatalogueItem(row, ingredients, products, savedRows, options)
    return result.ok ? [] : [{ row, index, message: result.error.message, code:result.error.code }]
  })
  const validationError = titleError || servingsError || yieldError || (!rows.length ? 'Добавьте хотя бы один ингредиент.' : '') ||
    (rowErrors[0] ? 'Позиция ' + (rowErrors[0].index + 1) + ': ' + rowErrors[0].message : '') ||
    (resolved.ok ? '' : resolved.error.message)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current) return
    setSubmitted(true)
    if (validationError) {
      const first = rowErrors[0]?.row
      const rowField = first ? invalidRecipeControl(first,ingredients,products,rowErrors[0]?.code) : ''
      const field = titleError ? 'title' : servingsError ? 'servings' : yieldError ? 'yield' : !rows.length ? 'add' : first ? 'row-'+first.id+'-'+rowField : ''
      const target = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-recipe-field]')].find(element => element.dataset.recipeField === field)
        ?? event.currentTarget.querySelector<HTMLElement>('#'+CSS.escape(field || 'missing-field'))
      if (target) focusField(target)
      notify('Рецепт не сохранён. '+validationError,'error');return
    }
    saving.current = true
    setBusy(true)
    try {
      const saved = await trackAppOperation(()=>repository.save(draft, options))
      onSaved(saved.title)
    } catch (e) { const message=errorMessage(e);notify('Рецепт не сохранён. '+message,'error') }
    finally { saving.current=false; setBusy(false) }
  }
  return <form className={styles.form} onSubmit={submit} noValidate aria-busy={busy}>
    <h2>{initial ? 'Редактировать рецепт' : 'Новый рецепт'}</h2>
    <fieldset className={styles.fields} disabled={busy}>
      <legend className={styles.visuallyHidden}>Данные рецепта</legend>
      <div className={styles.metaGrid}>
        <label><RequiredText>Название рецепта</RequiredText><input data-recipe-field="title" aria-required="true" aria-invalid={submitted && Boolean(titleError)} aria-describedby={submitted&&titleError?'recipe-title-error':undefined} value={title} onChange={event => setTitle(event.target.value)} required placeholder="Например, гречка с курицей" />{submitted&&titleError&&<span aria-hidden="true" className="mf-field-error" id="recipe-title-error">{titleError}</span>}</label>
        <label><RequiredText>Порции</RequiredText><input data-recipe-field="servings" aria-invalid={submitted&&Boolean(servingsError)} aria-describedby={submitted&&servingsError?'recipe-servings-error':undefined} value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" required />{submitted&&servingsError&&<span aria-hidden="true" className="mf-field-error" id="recipe-servings-error">{servingsError}</span>}</label>
        <label>Масса готового блюда, г (необязательно)<input data-recipe-field="yield" aria-invalid={submitted&&Boolean(yieldError)} aria-describedby={submitted&&yieldError?'recipe-yield-error':undefined} value={cookedYield} onChange={event => setCookedYield(event.target.value)} inputMode="decimal" />{submitted&&yieldError&&<span aria-hidden="true" className="mf-field-error" id="recipe-yield-error">{yieldError}</span>}</label>
      </div>
      <fieldset className={styles.categoryField}>
        <legend>Категория (необязательно)</legend>
        <div className={styles.categoryChoices}>
          <Chip selected={!category} onClick={()=>setCategory(undefined)}>Без категории</Chip>
          {RECIPE_CATEGORIES.map(option=><Chip key={option} selected={category===option} icon={recipeCategoryIcons[option]}
            onClick={()=>setCategory(previous=>previous===option?undefined:option)}>{recipeCategoryLabels[option]}</Chip>)}
        </div>
      </fieldset>
      {rows.map((row, index) => <RecipeRow key={row.id} row={row} index={index} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} savedRows={savedRows}
        refresh={refreshIds.includes(row.id)} submitted={submitted}
        refreshPackage={() => setRefreshIds(ids => [...new Set([...ids, row.id])])}
        change={next => setRows(current => current.map(item => item.id === row.id ? next : item))}
        remove={() => setRows(current => current.filter(item => item.id !== row.id))}
      />)}
      {rows.length===0&&!submitted&&<p className={styles.hint}>Добавьте хотя бы один ингредиент.</p>}
      <button type="button" data-recipe-field="add" aria-invalid={submitted&&rows.length===0} aria-describedby={submitted&&rows.length===0?'recipe-add-error':undefined} className={styles.secondary} onClick={() => setRows(current => [...current, newItem()])}>Добавить ингредиент</button>
      {submitted&&rows.length===0&&<small id="recipe-add-error" className="mf-field-error">Добавьте хотя бы один ингредиент.</small>}
      <label>Приготовление (необязательно)<textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
      <div aria-live="polite">
        {nutrition?.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.hint}>КБЖУ появятся после заполнения допустимых количеств и числа порций.</p>}
      </div>
    </fieldset>
    {busy && <p role="status" className={styles.hint}>Сохранение рецепта…</p>}
    <div className={styles.actions}><Button type="submit" icon="check" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить рецепт'}</Button><Button variant="secondary" disabled={busy} onClick={onFinish}>Отмена</Button></div>
  </form>
}

function RecipeCard({ recipe, ingredients, products, edit, remove, onDeleted }: {
  recipe: StoredRecipe
  ingredients: Ingredient[]
  products: Product[]
  edit: () => void
  remove: () => Promise<void>
  onDeleted: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const confirmation = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement|null>(null)
  const notify = useNotify()
  useEffect(() => {
    const dialog=confirmation.current
    if(confirm&&dialog&&!dialog.open){dialog.showModal();dialog.querySelector<HTMLButtonElement>('[data-safe-cancel]')?.focus()}
  },[confirm])
  function cancelDelete() {
    confirmation.current?.close()
    setConfirm(false)
    trigger.current?.focus()
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nutrition = calculateNutrition(recipe)
  async function deleteRecipe() {
    setBusy(true)
    setError('')
    try { await trackAppOperation(remove);confirmation.current?.close();onDeleted();notify('Рецепт удалён.') }
    catch (e) { const message=errorMessage(e);setError(message);notify(message,'error');setBusy(false) }
  }
  const complete = nutrition.ok && NUTRIENT_KEYS.every(key => nutrition.value.whole[key].status === 'complete')
  return <article className={styles.card}>
    <div className={styles.cardHeader}><div className={styles.recipeEmblem}><Icon name={recipe.category ? recipeCategoryIcons[recipe.category] : "recipes"} size={24} /></div><div className={styles.cardTitle}><h3>{recipe.title}</h3><div className={styles.badges}>
      {recipe.category&&<Badge>{recipeCategoryLabels[recipe.category]}</Badge>}
      <Badge>Порции: {numberFormat.format(recipe.servings)}</Badge><Badge>Ингредиенты: {recipe.items.length}</Badge>
      <Badge tone={complete?'success':'info'} icon={complete?'check':'info'}>{complete?'КБЖУ рассчитаны':'Неполные КБЖУ'}</Badge>
    </div></div></div>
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
    {error && !confirm && <p className={styles.error}>{error}</p>}
    <div className={styles.actions}><IconButton icon="edit" label="Редактировать рецепт" onClick={edit}/><IconButton icon="delete" label="Удалить рецепт" onClick={event=>{trigger.current=event.currentTarget;setError('');setConfirm(true)}}/></div>
    {confirm && <dialog ref={confirmation} className={styles.productDialog} aria-label="Удаление рецепта" aria-busy={busy} onCancel={event=>{event.preventDefault();if(!busy)cancelDelete()}}>
      <div className={styles.confirm}><h3>Удалить рецепт?</h3><p>«{recipe.title}» будет удалён.</p>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}><Button variant="danger" icon="delete" disabled={busy} onClick={() => void deleteRecipe()}>Да, удалить рецепт</Button>
      <Button data-safe-cancel variant="secondary" disabled={busy} onClick={cancelDelete}>Отмена</Button></div></div></dialog>}
  </article>
}

type FormState = { kind: 'new'; imported?: RecipeDraft } | { kind: 'import' } | { kind: 'edit'; initial: StoredRecipe } | null

export function Recipes({ repository = recipes, catalogueRepository = catalogue }: {
  repository?: RecipeRepository
  catalogueRepository?: CatalogueRepository
} = {}) {
  const [form, setForm] = useState<FormState>(null)
  const [notice, setNotice] = useState('')
  const [selectedId,setSelectedId]=useState('')
  const heading=useRef<HTMLHeadingElement>(null)
  const notify = useNotify()
  const [error, setError] = useState('')
  const ingredients = useLiveQuery(() => catalogueRepository.ingredients(), [catalogueRepository])
  const products = useLiveQuery(() => catalogueRepository.products(), [catalogueRepository])
  const saved = useLiveQuery(() => repository.list(), [repository])
  useEffect(() => {
    let active = true
    catalogueRepository.initialize().catch(e => { if (active) setError(errorMessage(e)) })
    return () => { active = false }
  }, [catalogueRepository])
  // A search is a local lookup; only an explicit option chooses a card.
  // If a selected recipe is deleted or disappears on a restore, show all.
  if(saved&&selectedId&&!saved.some(recipe=>recipe.id===selectedId))setSelectedId('')
  const activeId=saved?.some(recipe=>recipe.id===selectedId)?selectedId:''
  const visible=(saved??[]).filter(recipe=>!activeId||recipe.id===activeId)
  const byIngredient=new Map(ingredients?.map(ingredient=>[ingredient.id,ingredient]))
  const recipeOptions=[{value:'',label:'Все рецепты'},...(saved??[]).map(recipe=>({
    value:recipe.id,label:recipe.title,
    keywords:recipe.items.flatMap(item=>{
      const ingredient=byIngredient.get(item.ingredientId)
      return ingredient?[ingredient.name,...ingredient.aliases]:[]
    }).concat(recipe.category?[recipeCategoryLabels[recipe.category]]:[])
  }))]
  return <section className={styles.screen} aria-label="Ваши рецепты">
    <header className={styles.toolbar}><div><h2 ref={heading} tabIndex={-1}>Ваши рецепты</h2></div>
      {!form && <div className={styles.toolbarActions}>
        <Button variant="secondary" icon="upload" disabled={!ingredients || !products || !saved} onClick={() => {setNotice('');setForm({ kind: 'import' })}}>Импорт из текста</Button>
        <Button icon="add" disabled={!ingredients || !products || !saved} onClick={() => {setNotice('');setForm({ kind: 'new' })}}>Добавить рецепт</Button>
      </div>}
    </header>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p className={styles.savedNotice}>{notice}</p>}
    {!form && saved && saved.length>0 && <div className={styles.searchBar}>
      <SearchSelect label="Поиск рецептов" value={activeId} onChange={setSelectedId} options={recipeOptions} placeholder="Все рецепты"/>
      <Badge>Найдено: {visible.length}</Badge>
    </div>}
    {!ingredients || !products || !saved ? <p role="status">Загрузка рецептов и каталога…</p> : (
      form?.kind === 'import' ? <RecipeImport ingredients={ingredients} products={products}
        onCancel={() => setForm(null)} onAccept={recipe => {
          // The parser IDs identify text fragments only. New persisted recipe
          // rows get globally unique IDs to avoid conflicts with another import.
          setForm({ kind: 'new', imported: {
            id: recipe.id, title: recipe.title, servings: recipe.servings, instructions: recipe.instructions,
            ...(recipe.category ? {category:recipe.category} : {}),
            items: recipe.items.map(item => ({ ...itemDraft(item), id: crypto.randomUUID() })),
          } })
        }} />
      : form ? <RecipeForm key={form.kind === 'edit' ? form.initial.id : form.imported?.id ?? 'new'}
        initial={form.kind === 'edit' ? form.initial : undefined} imported={form.kind === 'new' ? form.imported : undefined}
        repository={repository} catalogueRepository={catalogueRepository} ingredients={ingredients} products={products} onFinish={() => setForm(null)} onSaved={title => {setForm(null);setSelectedId('');const message='Рецепт «'+title+'» сохранён.';setNotice(message);notify(message)}} />
      : saved.length ? (visible.length ? <div className={styles.cards}>{visible.map(recipe =>
        <RecipeCard key={recipe.id} recipe={recipe} ingredients={ingredients} products={products}
          edit={() => {setNotice('');setForm({ kind: 'edit', initial: recipe })}} remove={() => repository.delete(recipe.id)} onDeleted={()=>{setSelectedId(current=>current===recipe.id?'':current);requestAnimationFrame(()=>heading.current?.focus())}} />)}
      </div> : <div className={styles.empty}><h3>Нет совпадений</h3><Button variant="secondary" onClick={()=>setSelectedId('')}>Сбросить поиск</Button></div>) : <div className={styles.empty}><h3>Храните свои рецепты</h3><p>Добавьте свой первый рецепт и выберите ингредиенты из каталога.</p></div>
    )}
  </section>
}
