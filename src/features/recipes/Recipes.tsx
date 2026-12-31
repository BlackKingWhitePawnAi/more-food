import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {ActionMenu} from '../../ui/ActionMenu'
import {SearchField} from '../../ui/SearchField'
import {normalizeSearch} from '../../domain/catalogue/validation'
import {sortedRecipes,type RecipeSort} from '../../domain/recipes/sorting'
import {RecipeSortControl} from './RecipeSortControl'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { ShareDialog,type ShareTarget } from '../sharing/ShareDialog'
import { ShareRepository } from '../../infrastructure/sharing/repository'
import { RequiredText } from '../../ui/RequiredText'
import { focusField } from '../../ui/formValidation'
import { trackAppOperation } from '../../app/updateGuard'
import { useOperationReport } from '../../app/operations'
import { lazy,Suspense,useCallback,useDeferredValue,useEffect,useMemo, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import {canRetainRecipeUnit,onePackageBaseAmount} from '../../domain/catalogue/productDefaults'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { ingredientOptions } from '../catalogue/ingredientOptions'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionResult, type NutritionTotals } from '../../domain/nutrition'
import { normalizeQuantity, type InputUnit, type Quantity } from '../../domain/quantities'
import { RECIPE_CATEGORIES, recipeCategoryLabels, recipeOperationBlockReason, recipeShareBlockReason, updateResolvedIntent, type RecipeIngredientIntent, type RecipeCategory, type RecipeOrigin, type RecipeDraft, type RecipeItemDraft, type ResolvedRecipeItem } from '../../domain/recipes'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import { recipes, type RecipeRepository } from '../../infrastructure/recipes/repository'
import { isPackageUnit, previewCatalogueItem, resolveCatalogueRecipe } from '../../infrastructure/recipes/resolve'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import styles from './Recipes.module.css'
import { RecipeImport } from './RecipeImport'
import {StarterRecipeLibrary} from './StarterRecipeLibrary'
import {starterRecipeOrigin,STARTER_LICENSE_FILE,type StarterRecipeTemplate} from '../../domain/recipe-templates'
import {starterTemplateImportDraft} from '../../infrastructure/recipe-templates/importDraft'
import {ReadyStarterRepository} from '../../infrastructure/recipe-templates/repository'
import type { ImportedRecipeDraft } from '../../infrastructure/import'
import { matchesSmartRecipe,type SmartRecipeFilter } from '../../domain/recipes/smartFilters'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { IngredientFormDialog, ProductFormDialog } from '../catalogue/CatalogueScreen'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { Icon, recipeCategoryIcons } from '../../app/Icon'
import { Badge, Button, Chip, IconButton, ExpansionItem } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
const RestaurantRecipes=lazy(()=>import('../map/RestaurantRecipes').then(m=>({default:m.RestaurantRecipes})))
import { EntityDialogShell } from '../../ui/EntityDialogShell'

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
          {value.estimated && value.status !== 'unknown' && <><span className={styles.visuallyHidden}>Оценка: </span><span aria-hidden="true">≈</span></>}
          {value.status === 'unknown' ? 'Неизвестно' : numberFormat.format(value.known)}
          {value.status === 'partial' && <small>Неполные данные</small>}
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
    {nutrition.warnings.length > 0 && <p className={styles.hint}>Для части ингредиентов не хватает данных для расчёта КБЖУ. Неизвестные значения не считаются нулём.</p>}
  </div>
}

function NewScannedProduct({ gtin, offDraft, startWithLabel, initialIngredientId, ingredients, repository, onSelect, onClose, returnFocusRef }: {
  gtin?: string; offDraft?:OffDraft; startWithLabel?:boolean; initialIngredientId: string; ingredients: Ingredient[]; repository: CatalogueRepository;
  onSelect: (product: Product, ingredient?: Ingredient) => void; onClose: () => void; returnFocusRef?:{readonly current:HTMLElement|null}
}) {
  const notify=useNotify()
  return <ProductFormDialog portal title="Добавить товар в рецепт" returnFocusRef={returnFocusRef}
    initialGtin={gtin} initialOffDraft={offDraft} startWithLabel={startWithLabel} initialIngredientId={initialIngredientId} ingredients={ingredients} repository={repository}
    lookupLocal={code=>repository.findByBarcode(code)} save={async(draft,photo)=>{
      const ingredient=(await repository.ingredients()).find(item=>item.id===draft.ingredientId)
      const product=await repository.saveProduct(draft,photo)
      onSelect(product,ingredient);notify('Товар сохранён.')
    }} cancel={onClose}/>
}

interface RowProps {
  row: RecipeItemDraft
  index: number
  ingredients: Ingredient[]
  products: readonly Product[]
  catalogueRepository: CatalogueRepository
  savedRows: readonly ResolvedRecipeItem[]
  refresh: boolean
  preserveCopySnapshot?:boolean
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

function RecipeRow({ row, index, ingredients, products, catalogueRepository, savedRows, refresh, preserveCopySnapshot, submitted, change, remove, refreshPackage }: RowProps) {
  const [quantityReset, setQuantityReset] = useState(false)
  // An explicit edit, even clearing the input, is no longer a package default.
  const [autoAmount,setAutoAmount]=useState(()=>!String(row.inputAmount).trim())
  const [scannerOpen, setScannerOpen] = useState(false)
  const scannerTrigger=useRef<HTMLButtonElement|null>(null)
  const ingredientTrigger=useRef<HTMLButtonElement|null>(null)
  const [createIngredient,setCreateIngredient]=useState(false)
  const [createProduct,setCreateProduct]=useState<{gtin?:string;offDraft?:OffDraft;startWithLabel?:boolean}|null>(null)
  const ingredient = ingredients.find(entry => entry.id === row.ingredientId)
  const product = products.find(entry => entry.id === row.productId)
  function selectScannedProduct(product: Product, savedIngredient?:Ingredient) {
    setScannerOpen(false)
    setCreateProduct(null)
    const nextIngredient = savedIngredient??ingredients.find(item => item.id === product.ingredientId)
    if(autoAmount){
      setQuantityReset(false)
      change({...row,ingredientId:product.ingredientId,productId:product.id,inputUnit:nextIngredient?.baseUnit??'g',inputAmount:onePackageBaseAmount(product,nextIngredient)})
      return
    }
    const compatible=canRetainRecipeUnit(row.inputUnit,ingredient?.baseUnit,nextIngredient,product)
    setQuantityReset(!compatible&&Boolean(String(row.inputAmount).trim()))
    change({...row,ingredientId:product.ingredientId,productId:product.id,
      ...(compatible?{}:{inputUnit:nextIngredient?.baseUnit??'g',inputAmount:''})})
  }
  function selectIngredient(nextId:string, saved?:Ingredient){
    if(nextId===row.ingredientId)return
    const nextIngredient=saved??ingredients.find(entry=>entry.id===nextId),nextUnit=nextIngredient?.baseUnit??'g'
    const canKeepAmount=!autoAmount&&canRetainRecipeUnit(row.inputUnit,ingredient?.baseUnit,nextIngredient)
    setQuantityReset(!canKeepAmount&&!autoAmount&&Boolean(String(row.inputAmount).trim()))
    change({...row,ingredientId:nextId,productId:undefined,inputUnit:canKeepAmount?row.inputUnit:nextUnit,inputAmount:canKeepAmount?row.inputAmount:''})
  }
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
    { refreshPackageBasisFor: refresh ? [row.id] : [],preserveCopySnapshot })
  const number = index + 1
  const rowError = submitted && !preview.ok ? preview.error.message : ''
  const invalidControl = invalidRecipeControl(row,ingredients,products,preview.ok?undefined:preview.error.code)
  const errorId = 'recipe-row-error-' + row.id
  return <fieldset className={styles.row}>
    <legend>Ингредиент {number}</legend>
    <div className={styles.rowGrid}>
      <SearchSelect label={'Ингредиент '+number} id={'row-'+row.id+'-ingredient'} required
        value={row.ingredientId} options={ingredientOptions(ingredients)} placeholder="Выберите ингредиент"
        error={rowError && invalidControl === 'ingredient' ? rowError : undefined} onChange={selectIngredient}
        createLabel={'Создать ингредиент '+number} onCreate={trigger=>{ingredientTrigger.current=trigger;setCreateIngredient(true)}} />
      <SearchSelect label={'Товар '+number} id={'row-'+row.id+'-product'}
        required={isPackageUnit(row.inputUnit)} options={productOptions}
        value={row.productId??''} placeholder="Без конкретного товара"
        error={rowError&&invalidControl==='product'?rowError:undefined} createLabel={'Создать товар '+number}
        onCreate={trigger=>{scannerTrigger.current=trigger;setCreateProduct({})}} onChange={productId=>{
          if(!productId){
            const resetUnit=isPackageUnit(row.inputUnit)
            setQuantityReset(resetUnit&&Boolean(String(row.inputAmount).trim()))
            change({...row,productId:undefined,...(resetUnit?{inputUnit:ingredient?.baseUnit??'g',inputAmount:''}:autoAmount?{inputAmount:''}:{})})
            return
          }
          const selected=products.find(entry=>entry.id===productId)
          if(selected&&linkedIngredients.has(selected.ingredientId))selectScannedProduct(selected)
        }}/>
      <FloatingLabel caption={<><RequiredText>Количество {number}</RequiredText></>}><input required data-recipe-field={'row-'+row.id+'-amount'} aria-invalid={Boolean(rowError && invalidControl === 'amount')} aria-describedby={rowError && invalidControl === 'amount' ? errorId : undefined} value={String(row.inputAmount)} onChange={event => { setQuantityReset(false);setAutoAmount(false);change({ ...row, inputAmount: event.target.value }) }} placeholder={row.inputUnit === 'package' ? '1/2 или 0,5' : '100'} autoComplete="off" />{rowError&&invalidControl==='amount'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</FloatingLabel>
      <FloatingLabel caption={<><RequiredText>Единица {number}</RequiredText></>}><select required data-recipe-field={'row-'+row.id+'-unit'} aria-invalid={Boolean(rowError&&invalidControl==='unit')} aria-describedby={rowError&&invalidControl==='unit'?errorId:undefined} value={row.inputUnit} onChange={event => {const inputUnit=event.target.value as InputUnit;if(autoAmount&&String(row.inputAmount).trim()){setAutoAmount(false);setQuantityReset(true);change({...row,inputUnit,inputAmount:''})}else{setAutoAmount(false);change({...row,inputUnit})}}}>
        {Object.entries(units).map(([id, label]) => <option key={id} value={id} disabled={isPackageUnit(id as InputUnit) && !packageAvailable}>{label}</option>)}
      </select>{rowError&&invalidControl==='unit'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</FloatingLabel>
    </div>
    {isPackageUnit(row.inputUnit) && <div className={styles.packaging}>
      {(pinned || packaging) && <p>Основа фасовки: {formatQuantity(pinned?.quantity ?? packaging!)}</p>}
      {currentDiffers && <p>Сохранённая фасовка отличается от текущей{packaging ? ` (${formatQuantity(packaging)})` : ' (упаковка больше не задана)'}.</p>}
      {currentDiffers && packaging && <button className={styles.secondary} type="button" onClick={refreshPackage}>Применить текущую фасовку {number}</button>}
      <p className={styles.hint}>Доля 1/2 означает половину упаковки; 50% — тот же расход.</p>
    </div>}
    {autoAmount&&row.productId&&String(row.inputAmount).trim()&&<p className={styles.hint}>Одна упаковка по выбранному товару; количество можно изменить.</p>}
    {quantityReset && <p className={styles.hint}>Ингредиент или единица изменились. Введите количество заново.</p>}
    {row.ingredientId && String(row.inputAmount).trim() && (
      preview.ok
        ? <p className={styles.normalized}>Нормализовано: {formatQuantity(preview.value.normalizedQty)}</p>
        : rowError?null:<p className={styles.hint}>{preview.error.message}</p>
    )}
    <div className={styles.actions}>
      <button className={styles.secondary} type="button" onClick={event=>{scannerTrigger.current=event.currentTarget;setScannerOpen(true)}}>Сканировать товар {number}</button>
      <button className={styles.textDanger} type="button" onClick={remove}>Убрать ингредиент {number}</button>
    </div>
    {scannerOpen && <ScannerDialog lookup={gtin => catalogueRepository.findByBarcode(gtin)}
      onClose={() => setScannerOpen(false)} onSelect={selectScannedProduct}
      onCreate={(gtin,offDraft)=>{setScannerOpen(false);setCreateProduct({gtin,offDraft})}}
      onCreateManual={()=>{setScannerOpen(false);setCreateProduct({})}}
      onCreateLabel={(gtin,offDraft)=>{setScannerOpen(false);setCreateProduct({gtin,offDraft,startWithLabel:true})}} /> }
    {createIngredient&&<IngredientFormDialog title="Новый ингредиент" repository={catalogueRepository}
      returnFocusRef={ingredientTrigger} cancel={()=>setCreateIngredient(false)} onSaved={saved=>{selectIngredient(saved.id,saved);setCreateIngredient(false)}}/>}
    {createProduct && <NewScannedProduct {...createProduct} returnFocusRef={scannerTrigger} initialIngredientId={row.ingredientId}
      ingredients={ingredients} repository={catalogueRepository} onSelect={selectScannedProduct} onClose={() => setCreateProduct(null)} />}
  </fieldset>
}

function RecipeOriginCredit({origin}:{origin:RecipeOrigin}){
  const reference=origin.originNutrition
  return <aside className={styles.originCredit} aria-label="Источник рецепта">
    <strong>Источник рецепта</strong>
    <span>{origin.attribution} · <a href={import.meta.env.BASE_URL+STARTER_LICENSE_FILE} target="_blank" rel="noopener noreferrer">{origin.license}</a> · <a href={origin.sourceUrl} target="_blank" rel="noopener noreferrer">Оригинал</a></span>
    <small>Адаптированная копия: состав и количества проверены или изменены пользователем.</small>
    <small>Справочное КБЖУ источника на исходную порцию (оценка): {NUTRIENT_KEYS.map(key=>nutrientLabels[key]+': '+(reference[key]===null?'—':numberFormat.format(reference[key]))).join(' · ')}. Не используется вместо расчёта по ингредиентам.</small>
  </aside>
}
interface RecipeFormProps {
  initial?: StoredRecipe
  copyFrom?:StoredRecipe
  imported?: RecipeDraft
  ingredients: Ingredient[]
  products: Product[]
  repository: RecipeRepository
  catalogueRepository: CatalogueRepository
  onFinish: () => void
  onSaved: (recipe: StoredRecipe) => void
}

function RecipeForm({ initial, copyFrom, imported, ingredients, products, repository, catalogueRepository, onFinish, onSaved }: RecipeFormProps) {
  const [id] = useState(() => initial?.id ?? copyFrom?.id ?? imported?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(initial?.title ?? (copyFrom?copyFrom.title+' (копия)':imported?.title??''))
  const [category,setCategory]=useState<RecipeCategory|undefined>(initial?.category ?? copyFrom?.category ?? imported?.category)
  const sourceRecipe=initial??copyFrom??imported
  const [servings, setServings] = useState(sourceRecipe?.servings===null?'':String(sourceRecipe?.servings??1))
  const [intents,setIntents]=useState<readonly RecipeIngredientIntent[]>(sourceRecipe?.ingredientIntents??[])
  const [instructions, setInstructions] = useState(initial?.instructions ?? copyFrom?.instructions ?? imported?.instructions ?? '')
  const [cookedYield, setCookedYield] = useState((initial??copyFrom)?.cookedYield ? String((initial??copyFrom)!.cookedYield!.milli / 1000) : '')
  const [rows, setRows] = useState(() => (initial??copyFrom)?.items.map(itemDraft) ?? imported?.items.map(row => ({ ...row })) ?? [newItem()])
  const [refreshIds, setRefreshIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [saveFailure,setSaveFailure]=useState(false)
  const saving = useRef(false)
  const {notify,notifyError} = useReportNotify()
  const ask=useQuestion()
  const savedRows = (initial??copyFrom)?.items ?? []
  const recipeOrigin=initial?.recipeOrigin??copyFrom?.recipeOrigin??imported?.recipeOrigin
  const draftIntents=intents.flatMap(intent=>{
    const row=rows.find(item=>item.id===intent.id)
    if(intent.status==='kept_unresolved'&&!row)return [intent]
    if(!row)return []
    return [updateResolvedIntent(intent,row)]
  })
  const unresolvedIntents=draftIntents.filter(intent=>intent.status==='kept_unresolved')
  async function removeIngredient(rowId:string){
    const intent=intents.find(value=>value.id===rowId)
    if(!await ask({title:'Убрать ингредиент?',message:intent?.rawText??'Он больше не будет входить в состав рецепта.',confirmLabel:'Убрать',cancelLabel:'Оставить'}))return
    setRows(current=>current.filter(item=>item.id!==rowId));setIntents(current=>current.filter(value=>value.id!==rowId))
    if(intent)setInstructions(previous=>[previous,'Убрано при редактировании: '+intent.rawText].filter(Boolean).join('\n\n'))
  }
  const draft: RecipeDraft = {
    id, title, servings: servings.trim()?positiveNumber(servings):null, items: rows,
    ...(sourceRecipe?.ingredientIntents!==undefined||draftIntents.length?{ingredientIntents:draftIntents}:{}),
    ...(category ? {category} : {}),
    ...(recipeOrigin ? {recipeOrigin} : {}),
    ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
    ...(cookedYield.trim() ? { cookedYieldG: positiveNumber(cookedYield) } : {}),
  }
  const options = { refreshPackageBasisFor: refreshIds,preserveCopySnapshot:Boolean(copyFrom) }
  const resolved = resolveCatalogueRecipe(draft, ingredients, products, savedRows, options)
  const nutrition = resolved.ok ? calculateNutrition(resolved.value) : undefined
  // Keep validation explicit rather than relying on browser-specific required tooltips.
  const titleError = !title.trim() ? 'Укажите название рецепта.' : ''
  const servingsError = (draft.servings===null&&sourceRecipe?.servings!==null)||(draft.servings!==null&&(!Number.isFinite(draft.servings) || draft.servings <= 0)) ? 'Укажите положительное число порций.' : ''
  const yieldResult = draft.cookedYieldG === undefined ? undefined : normalizeQuantity({amount:draft.cookedYieldG,unit:'g'}, {baseUnit:'g'})
  const yieldError = yieldResult && (!yieldResult.ok || yieldResult.value.milli <= 0) ? 'Укажите положительную допустимую массу готового блюда.' : ''
  const rowErrors = rows.flatMap((row, index) => {
    const result = previewCatalogueItem(row, ingredients, products, savedRows, options)
    return result.ok ? [] : [{ row, index, message: result.error.message, code:result.error.code }]
  })
  const validationError = titleError || servingsError || yieldError || (!rows.length&&!unresolvedIntents.length ? 'Добавьте хотя бы один ингредиент.' : '') ||
    (rowErrors[0] ? 'Позиция ' + (rowErrors[0].index + 1) + ': ' + rowErrors[0].message : '') ||
    (resolved.ok ? '' : resolved.error.message)
  useOperationReport({
    label:title.trim()?'Рецепт: '+title.trim().slice(0,100):(initial?'Редактирование рецепта':'Новый рецепт'),
    dirty:true,status:busy?'running':saveFailure||submitted&&validationError?'error':!validationError?'ready':'draft',
  })
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); event.stopPropagation()
    if (saving.current) return
    setSubmitted(true);setSaveFailure(false)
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
      const saved = await trackAppOperation(()=>copyFrom?repository.copy(copyFrom,draft,options):repository.save(draft, options))
      onSaved(saved)
    } catch (e) { setSaveFailure(true);const message=errorMessage(e);notifyError('Рецепт не сохранён. '+message,e) }
    finally { saving.current=false; setBusy(false) }
  }
  return <form className={`${styles.form} ${styles.dialogForm}`} onSubmit={submit} onChange={()=>{if(saveFailure)setSaveFailure(false)}} noValidate aria-busy={busy}>
    <fieldset className={styles.fields} disabled={busy}>
      <legend className={styles.visuallyHidden}>Данные рецепта</legend>
      <div className={styles.metaGrid}>
        <FloatingLabel caption={<><RequiredText>Название рецепта</RequiredText></>}><input data-recipe-field="title" aria-required="true" aria-invalid={submitted && Boolean(titleError)} aria-describedby={submitted&&titleError?'recipe-title-error':undefined} value={title} onChange={event => setTitle(event.target.value)} required placeholder="Например, гречка с курицей" />{submitted&&titleError&&<span aria-hidden="true" className="mf-field-error" id="recipe-title-error">{titleError}</span>}</FloatingLabel>
        <FloatingLabel caption={sourceRecipe?.servings===null?'Порции':<RequiredText>Порции</RequiredText>}><input required={sourceRecipe?.servings!==null} data-recipe-field="servings" aria-invalid={submitted&&Boolean(servingsError)} aria-describedby={submitted&&servingsError?'recipe-servings-error':undefined} value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" placeholder="Неизвестно" />{submitted&&servingsError&&<span aria-hidden="true" className="mf-field-error" id="recipe-servings-error">{servingsError}</span>}</FloatingLabel>
        <FloatingLabel caption={<>Масса готового блюда, г (необязательно)</>}><input data-recipe-field="yield" aria-invalid={submitted&&Boolean(yieldError)} aria-describedby={submitted&&yieldError?'recipe-yield-error':undefined} value={cookedYield} onChange={event => setCookedYield(event.target.value)} inputMode="decimal" />{submitted&&yieldError&&<span aria-hidden="true" className="mf-field-error" id="recipe-yield-error">{yieldError}</span>}</FloatingLabel>
      </div>
      <fieldset className={styles.categoryField}>
        <legend>Категория (необязательно)</legend>
        <div className={styles.categoryChoices}>
          <Chip selected={!category} onClick={()=>setCategory(undefined)}>Без категории</Chip>
          {RECIPE_CATEGORIES.map(option=><Chip key={option} selected={category===option} icon={recipeCategoryIcons[option]}
            onClick={()=>setCategory(previous=>previous===option?undefined:option)}>{recipeCategoryLabels[option]}</Chip>)}
        </div>
      </fieldset>
      {unresolvedIntents.map(intent=><section key={intent.id} className={styles.row}>
        <Badge tone="info">Без расчёта</Badge><strong>{intent.name??intent.rawText}</strong><p data-selectable-text className={styles.hint}>{intent.rawText}</p>
        <Button variant="tonal" icon="edit" onClick={()=>setRows(current=>[...current,{id:intent.id,ingredientId:intent.ingredientId??'',productId:intent.productId,inputAmount:intent.selectedUnit&&Object.hasOwn(units,intent.selectedUnit)?intent.selectedAmount??'':'',inputUnit:intent.selectedUnit&&Object.hasOwn(units,intent.selectedUnit)?intent.selectedUnit as InputUnit:'g',rawText:intent.rawText}])}>Уточнить количество</Button>
      <Button variant="text" icon="delete" onClick={()=>void removeIngredient(intent.id)}>Убрать из рецепта</Button>
      </section>)}
      {rows.map((row, index) => <div key={row.id}><RecipeRow row={row} index={index} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} savedRows={savedRows}
        refresh={refreshIds.includes(row.id)} preserveCopySnapshot={Boolean(copyFrom)} submitted={submitted}
        refreshPackage={() => setRefreshIds(ids => [...new Set([...ids, row.id])])}
        change={next => setRows(current => current.map(item => item.id === row.id ? next : item))}
        remove={()=>void removeIngredient(row.id)}
      />{intents.some(intent=>intent.id===row.id&&intent.status==='kept_unresolved')&&<Button variant="text" icon="undo" onClick={()=>setRows(current=>current.filter(item=>item.id!==row.id))}>Вернуть без расчёта</Button>}</div>)}
      {rows.length===0&&unresolvedIntents.length===0&&!submitted&&<p className={styles.hint}>Добавьте хотя бы один ингредиент.</p>}
      <button type="button" data-recipe-field="add" aria-invalid={submitted&&rows.length===0&&unresolvedIntents.length===0} aria-describedby={submitted&&rows.length===0&&unresolvedIntents.length===0?'recipe-add-error':undefined} className={styles.secondary} onClick={() => setRows(current => [...current, newItem()])}>Добавить ингредиент</button>
      {submitted&&rows.length===0&&unresolvedIntents.length===0&&<small id="recipe-add-error" className="mf-field-error">Добавьте хотя бы один ингредиент.</small>}
      <FloatingLabel caption={<>Приготовление (необязательно)</>}><textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></FloatingLabel>
      {recipeOrigin&&<RecipeOriginCredit origin={recipeOrigin}/>}
      <div aria-live="polite">
        {nutrition?.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.hint}>КБЖУ появятся после заполнения допустимых количеств и числа порций.</p>}
      </div>
    </fieldset>
    {busy && <p role="status" className={styles.hint}>Сохранение рецепта…</p>}
    <div className={styles.actions}><Button type="submit" icon="check" disabled={busy}>{busy ? 'Сохранение…' : 'Сохранить рецепт'}</Button><Button variant="secondary" disabled={busy} onClick={onFinish}>Отмена</Button></div>
  </form>
}

/** A recipe creation/edit flow shared by catalogue navigation and any
 * entity picker (e.g. calendar). No recipe is persisted until explicit Save. */
export function RecipeFormDialog({initial,copyFrom,imported,startWithImport=false,initialImport,initialMethod='source',initialOrigin,returnFocusRef,fallbackFocusRef,
  onCancel,onSaved,repository=recipes,catalogueRepository=catalogue}:{
  initial?:StoredRecipe;copyFrom?:StoredRecipe;imported?:RecipeDraft;startWithImport?:boolean;initialImport?:ImportedRecipeDraft;initialMethod?:'source'|'ai';initialOrigin?:RecipeOrigin;
  returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null};
  onCancel:()=>void;onSaved:(recipe:StoredRecipe)=>void;repository?:RecipeRepository;catalogueRepository?:CatalogueRepository
}){
  const importOpen=startWithImport||Boolean(initialImport)
  const committed=useRef<StoredRecipe|null>(null)
  const [importTitle,setImportTitle]=useState(initialImport?'Проверка рецепта':initialMethod==='ai'?'Импорт с ИИ':'Импорт рецепта')
  const dirtyImport=useRef(Boolean(initialImport))
  const ingredients=useLiveQuery(()=>catalogueRepository.ingredients(),[catalogueRepository])
  const products=useLiveQuery(()=>catalogueRepository.products(),[catalogueRepository])
  const notify=useNotify()
  const title=importOpen?importTitle:initial?'Редактировать рецепт':'Новый рецепт'
  function finish(){if(committed.current)onSaved(committed.current);else onCancel()}
  return <EntityDialogShell title={title} onCancel={finish} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    presentation={importOpen?'fullscreen':'standard'} dirtyOnClose={importOpen?()=>dirtyImport.current:imported||copyFrom?true:undefined} closeLabel={importOpen?'Закрыть импорт рецепта':'Закрыть рецепт'}>
    {close=>!ingredients||!products?<p role="status">Загрузка каталога…</p>:importOpen?
      <RecipeImport initialDraft={initialImport} initialMethod={initialMethod} originPreview={initialOrigin&&<RecipeOriginCredit origin={initialOrigin}/>} onStageTitleChange={setImportTitle} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository}
        onCancel={close} onDirtyChange={dirty=>{dirtyImport.current=dirty}} onCommitted={recipe=>{committed.current=recipe;notify('Рецепт «'+recipe.title+'» сохранён.')}}
        onSave={recipe=>{
          // Source IDs are stable throughout review, but persisted IDs must
          // be globally unique across imports. Keep both sidecar and rows aligned.
          const ids=new Map([...recipe.items.map(item=>item.id),...(recipe.ingredientIntents??[]).map(item=>item.id)].map(id=>[id,crypto.randomUUID()]))
          return repository.save({id:recipe.id,title:recipe.title,servings:recipe.servings,instructions:recipe.instructions,
            category:recipe.category,...(initialOrigin?{recipeOrigin:initialOrigin}:{}),
            items:recipe.items.map(item=>({...itemDraft(item),id:ids.get(item.id)!})),
            ingredientIntents:recipe.ingredientIntents?.map(intent=>({...intent,id:ids.get(intent.id)!}))})
        }} onComplete={recipe=>onSaved(recipe)}/>:
      <RecipeForm initial={initial} copyFrom={copyFrom} imported={imported} ingredients={ingredients} products={products}
        repository={repository} catalogueRepository={catalogueRepository} onFinish={close}
        onSaved={recipe=>{notify('Рецепт «'+recipe.title+'» сохранён.');onSaved(recipe)}}/>}
  </EntityDialogShell>
}

function RecipeCard({ recipe, ingredients, products, edit, editIngredient, copy, remove, onDeleted, share, blocked=false }: {
  recipe: StoredRecipe
  ingredients: Ingredient[]
  products: Product[]
  edit: (trigger:HTMLButtonElement) => void
  editIngredient: (ingredient:Ingredient,trigger:HTMLButtonElement) => void
  share: (trigger:HTMLButtonElement) => void
  copy: (trigger:HTMLButtonElement) => void
  remove: () => Promise<void>
  onDeleted: () => void
  blocked?:boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const confirmation = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement|null>(null)
  const {notify,notifyError} = useReportNotify()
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
    catch (e) { const message=errorMessage(e);setError(message);notifyError(message,e);setBusy(false) }
  }
  const unresolved=recipe.ingredientIntents?.filter(intent=>intent.status==='kept_unresolved')??[]
  const operationBlock=recipeOperationBlockReason(recipe)
  const shareBlock=recipeShareBlockReason(recipe)
  const byRow=new Map(recipe.items.map(item=>[item.id,item]))
  const intentById=new Map((recipe.ingredientIntents??[]).map(intent=>[intent.id,intent]))
  const orderedIds=[...(recipe.ingredientIntents??[]).map(intent=>intent.id),...recipe.items.filter(item=>!intentById.has(item.id)).map(item=>item.id)]
  const complete = nutrition.ok && NUTRIENT_KEYS.every(key => nutrition.value.whole[key].status === 'complete')
  return <article className={styles.card}>
    <div className={styles.cardHeader}><div className={styles.recipeEmblem}><Icon name={recipe.category ? recipeCategoryIcons[recipe.category] : "recipes"} size={24} /></div><div className={styles.cardTitle}><h3>{recipe.title}</h3><div className={styles.badges}>
      {recipe.category&&<Badge>{recipeCategoryLabels[recipe.category]}</Badge>}
      <Badge>Порции: {recipe.servings===null?'Неизвестно':numberFormat.format(recipe.servings)}</Badge><Badge>Ингредиенты: {recipe.items.length+unresolved.length}</Badge>
      <Badge tone={complete?'success':'info'} icon={complete?'check':'info'}>{complete?'КБЖУ рассчитаны':'Неполные КБЖУ'}</Badge>
    </div></div><IconButton density="card" className={styles.recipeShare} icon="share" label="Поделиться" variant="tonal" disabled={blocked||Boolean(shareBlock)} title={shareBlock??'Поделиться'} onClick={event=>share(event.currentTarget)}/></div>
    <ul className={styles.itemList}>
      {orderedIds.map(id => {
        const item=byRow.get(id),intent=intentById.get(id)
        if(!item&&intent)return <li key={id}><span className={styles.itemText}><strong>{intent.name??intent.rawText}</strong><small>{intent.rawText}</small>{intent.selectedAmount!==undefined&&<small>{String(intent.selectedAmount)} {intent.selectedUnit??''}</small>}</span><Badge tone="info">Без расчёта</Badge></li>
        if(!item)return null
        const ingredient = ingredients.find(({ id }) => id === item.ingredientId)
        const product = products.find(({ id }) => id === item.productId)
        const content=<><span className={styles.itemText}><strong>{ingredient?.name ?? 'Ингредиент не найден'}</strong>
          {product && <small>{product.name}{product.brand ? ` · ${product.brand}` : ''}</small>}
          {item.packageBasis && <small>Зафиксированная фасовка: {formatQuantity(item.packageBasis.quantity)}</small>}
        </span><span className={styles.itemQuantity}>{formatQuantity(item.normalizedQty)}</span></>
        return <li key={item.id}>
          {ingredient?<button type="button" className={styles.itemEdit} disabled={blocked} aria-label={`Редактировать ингредиент: ${ingredient.name}, ${formatQuantity(item.normalizedQty)}${product?`, товар ${product.name}`:''}`}
            onClick={event=>editIngredient(ingredient,event.currentTarget)}>{content}</button>:content}
        </li>
      })}
    </ul>
    {Boolean(recipe.ingredientIntents?.length)&&<ExpansionItem heading="Данные из рецепта"><ul className={styles.itemList}>{recipe.ingredientIntents!.map(intent=><li key={intent.id}><span className={styles.itemText}><strong>{intent.name??'Ингредиент'}</strong><small data-selectable-text>{intent.rawText}</small>{intent.section&&<small>{intent.section}</small>}{intent.note&&<small>{intent.note}</small>}{intent.selectedAmount!==undefined&&<small>Выбрано: {String(intent.selectedAmount)} {intent.selectedUnit??''}</small>}</span></li>)}</ul></ExpansionItem>}
    {operationBlock&&<p className={styles.hint}>{operationBlock}<Button variant="text" disabled={blocked} onClick={event=>edit(event.currentTarget)}>Уточнить рецепт</Button></p>}
    {recipe.instructions && <ExpansionItem heading={<>Приготовление</>}><p data-selectable-text className={styles.instructions}>{recipe.instructions}</p></ExpansionItem>}
    {recipe.recipeOrigin&&<RecipeOriginCredit origin={recipe.recipeOrigin}/>}
    {nutrition.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.error}>{nutrition.error.message}</p>}
    {error && !confirm && <p className={styles.error}>{error}</p>}
    <div className={styles.actions}><IconButton density="card" icon="edit" label="Редактировать рецепт" disabled={blocked} onClick={event=>edit(event.currentTarget)}/><Button icon="copy" variant="tonal" disabled={blocked} onClick={event=>copy(event.currentTarget)}>Создать копию</Button><IconButton density="card" icon="delete" label="Удалить рецепт" disabled={blocked} onClick={event=>{trigger.current=event.currentTarget;setError('');setConfirm(true)}}/></div>
    {confirm && <dialog ref={confirmation} className={styles.productDialog} aria-label="Удаление рецепта" aria-busy={busy} onCancel={event=>{event.preventDefault();if(!busy)cancelDelete()}}>
      <div className={styles.confirm}><h3>Удалить рецепт?</h3><p>«{recipe.title}» будет удалён.</p>
      {error && <p className={styles.error}>{error}</p>}
      <div className={styles.actions}><Button variant="danger" icon="delete" disabled={busy} onClick={() => void deleteRecipe()}>Да, удалить рецепт</Button>
      <Button data-safe-cancel variant="secondary" disabled={busy} onClick={cancelDelete}>Отмена</Button></div></div></dialog>}
  </article>
}

type FormState = { kind: 'new'; selectAfter?:boolean; imported?:RecipeDraft } | { kind: 'import' } | { kind:'ai' } | {kind:'starter';template:StarterRecipeTemplate} | { kind: 'edit'; initial: StoredRecipe } | {kind:'copy';source:StoredRecipe} | {kind:'ingredient';initial:Ingredient;recipeId:string} | null

export function Recipes({ repository = recipes, catalogueRepository = catalogue, onHighlightMap }: {
  repository?: RecipeRepository
  catalogueRepository?: CatalogueRepository
  onHighlightMap?: ()=>void
} = {}) {
  const [form, setForm] = useState<FormState>(null)
  const [shareTarget,setShareTarget]=useState<ShareTarget>(),shareTrigger=useRef<HTMLButtonElement|null>(null)
  const [recipeScope,setRecipeScope]=useState<'all'|'home'|'restaurant'>('all')
  const [notice, setNotice] = useState('')
  const [sort,setSort]=useState<RecipeSort>('source')
  const [selectedId,setSelectedId]=useState('')
  const [query,setQuery]=useState('')
  const [categories,setCategories]=useState<RecipeCategory[]>([])
  const [smartFilters,setSmartFilters]=useState<SmartRecipeFilter[]>([])
  const [libraryTab,setLibraryTab]=useState<'mine'|'starter'>()
  const heading=useRef<HTMLHeadingElement>(null)
  const formTrigger=useRef<HTMLButtonElement|null>(null)
  const [awaitingSelection,setAwaitingSelection]=useState<string>()
  const [error, setError] = useState('')
  const notify=useNotify()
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
  if(awaitingSelection&&saved?.some(recipe=>recipe.id===awaitingSelection)){setSelectedId(awaitingSelection);setAwaitingSelection(undefined)}
  const activeTab=libraryTab??(saved?.length?'mine':'starter')
  const contentTab=useDeferredValue(activeTab),contentScope=useDeferredValue(recipeScope)
  const scopePending=contentScope!==recipeScope,tabPending=contentTab!==activeTab
  const activeId=saved?.some(recipe=>recipe.id===selectedId)?selectedId:''
  const dataCategories=useDeferredValue(categories),dataSmartFilters=useDeferredValue(smartFilters),dataSort=useDeferredValue(sort)
  const filtersPending=dataCategories!==categories||dataSmartFilters!==smartFilters||dataSort!==sort
  const visible=useMemo(()=>{
    const byIngredient=new Map(ingredients?.map(ingredient=>[ingredient.id,ingredient]))
    const searchTokens=normalizeSearch(query).split(' ').filter(Boolean)
    return sortedRecipes((saved??[]).filter(recipe=>{
    if(activeId&&recipe.id!==activeId)return false
    if(!activeId&&searchTokens.length){
      const fields=[recipe.title,...(recipe.ingredientIntents??[]).flatMap(intent=>[intent.name??'',intent.rawText]),...recipe.items.flatMap(item=>{const ingredient=byIngredient.get(item.ingredientId);return ingredient?[ingredient.name,...ingredient.aliases]:[]}),...(recipe.category?[recipeCategoryLabels[recipe.category]]:[])].map(normalizeSearch)
      if(!searchTokens.every(token=>fields.some(field=>field.includes(token))))return false
    }
    const result=calculateNutrition(recipe)
    return matchesSmartRecipe({category:recipe.category,...(result.ok?{kcal:result.value.perServing.kcal,proteinG:result.value.perServing.proteinG}:{})},dataCategories,dataSmartFilters)
  }),dataSort,recipe=>{const n=calculateNutrition(recipe);return {title:recipe.title,perServing:n.ok?n.value.perServing:undefined}})
  },[saved,ingredients,query,activeId,dataCategories,dataSmartFilters,dataSort])
  const openForm=useCallback((next:NonNullable<FormState>,trigger:HTMLButtonElement|null)=>{
    if(form){notify('Продолжите или отмените открытый черновик в списке операций.','info');return}
    formTrigger.current=trigger;setNotice('');setForm(next)
  },[form,notify])
  const blocked=!ingredients||!products||!saved||Boolean(form)
  const chooseLibrary=(tab:'mine'|'starter')=>{setLibraryTab(tab);if(recipeScope==='restaurant')setRecipeScope('all')}
  const cards=useMemo(()=>!ingredients||!products||!saved?<p role="status">Загрузка рецептов и каталога…</p>:contentTab==='starter'?null:saved.length?
      (visible.length?<div className={styles.cards}>{visible.map(recipe=>
        <RecipeCard key={recipe.id} recipe={recipe} ingredients={ingredients} products={products}
          blocked={Boolean(form)||Boolean(shareTarget)} editIngredient={(ingredient,trigger)=>openForm({kind:'ingredient',initial:ingredient,recipeId:recipe.id},trigger)} share={trigger=>{shareTrigger.current=trigger;setShareTarget({kind:'recipe',recipeId:recipe.id,title:recipe.title})}} edit={trigger=>openForm({kind:'edit',initial:recipe},trigger)} copy={trigger=>openForm({kind:'copy',source:structuredClone(recipe)},trigger)}
          remove={()=>repository.delete(recipe.id)} onDeleted={()=>{setSelectedId(current=>current===recipe.id?'':current);requestAnimationFrame(()=>heading.current?.focus())}}/>
      )}</div>:<div className={styles.empty}><h3>Нет совпадений</h3><Button variant="secondary" onClick={()=>{setSelectedId('');setQuery('');setCategories([]);setSmartFilters([])}}>Сбросить поиск</Button></div>):
      <div className={styles.empty}><h3>Храните свои рецепты</h3><p>Добавьте свой первый рецепт и выберите ингредиенты из каталога.</p></div>,[ingredients,products,saved,contentTab,visible,form,shareTarget,openForm,repository])
  const library=useMemo(()=><>    <div className={styles.libraryBody} hidden={contentScope==='restaurant'}>
    {saved&&contentTab==='starter'&&<StarterRecipeLibrary blocked={Boolean(form)||!ingredients||!products} onChoose={(template,trigger)=>openForm({kind:'starter',template},trigger)} onSaveReady={async selection=>{const savedRecipe=await new ReadyStarterRepository(catalogueRepository.db).save(selection);setLibraryTab('mine');setQuery('');setCategories([]);setSmartFilters([]);setAwaitingSelection(savedRecipe.id);setNotice('Рецепт «'+savedRecipe.title+'» сохранён.');requestAnimationFrame(()=>heading.current?.focus())}}/>}
    {saved&&contentTab==='mine'&&<div className={styles.searchBar}>
      <SearchField label="Поиск рецептов" hint="Название, ингредиент или категория" value={activeId?saved.find(recipe=>recipe.id===activeId)?.title??'':query} onChange={text=>{setAwaitingSelection(undefined);setSelectedId('');setQuery(text)}}/>
      <RecipeSortControl compact label="Сортировка моих рецептов" value={sort} onChange={setSort}/>
    </div>}
    {saved&&contentTab==='mine'&&<section className={styles.smartFilters} aria-label="Умные фильтры"><div className={styles.filterRail} data-no-swipe-start>
      {RECIPE_CATEGORIES.map(category=><Chip key={category} selected={categories.includes(category)} icon={recipeCategoryIcons[category]} onClick={()=>setCategories(previous=>previous.includes(category)?previous.filter(value=>value!==category):[...previous,category])}>{recipeCategoryLabels[category]}</Chip>)}
      {([['light','До 500 ккал'],['protein','Белок ≥25 г'],['meatless','Без мяса'],['quick','До 30 мин']] as const).map(([key,label])=><Chip key={key} selected={smartFilters.includes(key)} onClick={()=>setSmartFilters(previous=>previous.includes(key)?previous.filter(value=>value!==key):[...previous,key])}>{label}</Chip>)}
      {(categories.length+smartFilters.length)>0&&<Button variant="text" onClick={()=>{setCategories([]);setSmartFilters([])}}>Сбросить ({categories.length+smartFilters.length})</Button>}
      </div><p className={styles.count} aria-live="polite">{filtersPending?'Обновляем список…':'Найдено: '+visible.length}</p></section>}
    {filtersPending&&<p role="status">Обновляем список…</p>}
    <div hidden={filtersPending} inert={filtersPending}>{cards}</div>
    </div><Suspense fallback={<p role="status">Загрузка ресторанных блюд…</p>}><RestaurantRecipes onHighlightMap={onHighlightMap} visible={contentScope!=='home'} onHomeClone={draft=>{if(form){notify('Продолжите открытый черновик.','info');return}setRecipeScope('home');setForm({kind:'new',imported:draft})}}/></Suspense></>,[contentTab,contentScope,saved,ingredients,products,form,openForm,catalogueRepository,activeId,query,sort,categories,smartFilters,visible,onHighlightMap,notify,filtersPending,cards])
  return <section className={styles.screen} aria-label="Ваши рецепты">
    <header className={styles.toolbar}><h2 ref={heading} tabIndex={-1}>Ваши рецепты</h2>
      <div className={styles.toolbarActions} data-testid="recipe-header-actions">
        <ActionMenu label="Добавить" textTrigger={{icon:'add',testId:'tour-recipes-new'}} disabled={blocked} actions={[
          {label:'Добавить рецепт',icon:'recipes',onSelect:trigger=>openForm({kind:'new'},trigger)},
          ...(onHighlightMap?[{label:'Меню заведения через карту',icon:'map' as const,onSelect:()=>onHighlightMap()}]:[])
        ]}/>
        <Button className={styles.aiAction} icon="sparkles" disabled={blocked} onClick={event=>openForm({kind:'ai'},event.currentTarget)}>Импорт с ИИ</Button>
        <Button variant="outlined" icon="upload" aria-label="Импорт рецепта" disabled={blocked} onClick={event=>openForm({kind:'import'},event.currentTarget)}>Импорт</Button>
      </div>
    </header>
    {saved&&<SegmentedControl label="Раздел рецептов" value={activeTab} onChange={chooseLibrary} options={[{value:'mine',label:'Мои рецепты ('+saved.length+')'},{value:'starter',label:'Готовые рецепты',testId:'tour-recipes-library'}]}/>}
    <SegmentedControl label="Область рецептов" value={recipeScope} onChange={setRecipeScope} options={[{value:'all',label:'Все'},{value:'home',label:'Домашние'},{value:'restaurant',label:'Рестораны'}]}/>
    {form&&<p className={styles.hint}>Продолжите или отмените открытый черновик в списке незавершённых операций.</p>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {notice && <p className={styles.savedNotice}>{notice}</p>}
    {(scopePending||tabPending)&&<p role="status">Открываем выбранный раздел…</p>}
    <div className={styles.libraryContent} hidden={scopePending||tabPending} inert={scopePending||tabPending} aria-busy={scopePending||tabPending}>{library}</div>
    {shareTarget&&<ShareDialog target={shareTarget} returnFocusRef={shareTrigger} repository={new ShareRepository(catalogueRepository.db)} onDone={()=>setShareTarget(undefined)}/>}
    {form?.kind==='ingredient'&&<IngredientFormDialog key={form.initial.id} initial={form.initial} refreshRecipeId={form.recipeId}
      repository={catalogueRepository} returnFocusRef={formTrigger} fallbackFocusRef={heading}
      onSaved={()=>setForm(null)} cancel={()=>setForm(null)}/>}
    {form&&form.kind!=='ingredient'&&<RecipeFormDialog key={form.kind==='edit'?form.initial.id:form.kind}
      initial={form.kind==='edit'?form.initial:undefined} imported={form.kind==='new'?form.imported:undefined} copyFrom={form.kind==='copy'?form.source:undefined} startWithImport={form.kind==='import'||form.kind==='ai'} initialMethod={form.kind==='ai'?'ai':'source'} initialImport={form.kind==='starter'&&ingredients?starterTemplateImportDraft(form.template,ingredients):undefined} initialOrigin={form.kind==='starter'?starterRecipeOrigin(form.template):undefined} returnFocusRef={formTrigger} fallbackFocusRef={heading}
      repository={repository} catalogueRepository={catalogueRepository}
      onCancel={()=>setForm(null)} onSaved={recipe=>{
        setLibraryTab('mine');setQuery('');if(recipeScope==='restaurant')setRecipeScope('home')
        if(form.kind==='new'&&form.selectAfter||form.kind==='copy'||form.kind==='import'||form.kind==='ai'){setCategories([]);setSmartFilters([]);setAwaitingSelection(recipe.id)}
        else {setSelectedId('');if(form.kind==='starter'){setCategories([]);setSmartFilters([])}}
        setForm(null);setNotice('Рецепт «'+recipe.title+'» сохранён.')
      }}/>}
  </section>
}
