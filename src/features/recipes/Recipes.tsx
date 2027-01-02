import {SectionSkeleton,useInitialSectionReady} from '../../ui/SectionSkeleton'
import {originalTextStorage} from '../../i18n/free-text/storage'
import {OriginalLanguageEditor,originalLanguageName,useOriginalTextLanguage,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {displayedStarterRecipe,type SavedStarterPresentation} from '../../i18n/content/savedStarter'
import {useSavedStarterPresentations} from './useSavedStarterPresentations'
import {productPresentation} from '../../i18n/content/products'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import type {BuiltInLocale} from '../../i18n/locale'
import {createTranslator,formatNumber} from '../../i18n/translate'
import {useLocale} from '../../i18n/react'
import {message,messageWith,renderMessage,type MessageInput} from '../../i18n/message'
import {recipeDomainMessage,recipeFailureMessage} from './recipeMessages'
import type {Translate} from '../../i18n/types'
import {ingredientPresentation} from '../../i18n/content/ingredients'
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
import { RECIPE_CATEGORIES, recipeCategoryLabels, recipeOperationBlock, type RecipeOperationBlock, updateResolvedIntent, type RecipeIngredientIntent, type RecipeCategory, type RecipeOrigin, type RecipeDraft, type RecipeItemDraft, type ResolvedRecipeItem } from '../../domain/recipes'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import { recipes, type RecipeRepository } from '../../infrastructure/recipes/repository'
import { isPackageUnit, previewCatalogueItem, resolveCatalogueRecipe } from '../../infrastructure/recipes/resolve'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import styles from './Recipes.module.css'
import { RecipeImport,type RecipeImportTitleKey,displayIntentUnit } from './RecipeImport'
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

const units: readonly InputUnit[] = ['g','kg','ml','l','pcs','package','percent']
function formatQuantity(quantity: Quantity,locale:BuiltInLocale): string {
  const t=createTranslator(locale)
  return t('shopping.quantity',{quantity:formatNumber(locale,quantity.milli/1000,{maximumFractionDigits:3}),unit:t(`recipe.unit.${quantity.unit}`)})
}
function errorMessage(error: unknown): MessageInput {
  return recipeFailureMessage(error,message('recipeIntegration.saveFailed'))
}
function productLabel(product: Product,locale:BuiltInLocale,ingredient?:Ingredient): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? formatQuantity({ milli: product.packageQty, unit: product.packageUnit },locale) : createTranslator(locale)('recipe.row.loose')
  return [productPresentation(product,ingredient,locale).name, product.brand, size].filter(Boolean).join(' · ')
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
  const {locale,t}=useLocale()
  return <section className={styles.nutritionBlock} aria-label={title}>
    <h4>{title}</h4>
    <dl className={styles.nutritionGrid}>
      {NUTRIENT_KEYS.map(key => {
        const value = totals[key]
        return <div key={key}><dt>{t(`recipe.nutrition.${key}`)}</dt><dd>
          {value.estimated && value.status !== 'unknown' && <><span className={styles.visuallyHidden}>{t('recipe.nutrition.estimated')}</span><span aria-hidden="true">≈</span></>}
          {value.status === 'unknown' ? t('recipe.nutrition.unknown') : formatNumber(locale,value.known,{maximumFractionDigits:3})}
          {value.status === 'partial' && <small>{t('recipe.nutrition.partial')}</small>}
        </dd></div>
      })}
    </dl>
  </section>
}

function NutritionSummary({ nutrition }: { nutrition: NutritionResult }) {
  const {t}=useLocale()
  return <div className={styles.nutrition}>
    <NutritionBlock totals={nutrition.whole} title={t('recipe.nutrition.whole')} />
    <NutritionBlock totals={nutrition.perServing} title={t('recipe.nutrition.serving')} />
    {nutrition.per100gCooked && <NutritionBlock totals={nutrition.per100gCooked} title={t('recipe.nutrition.per100')} />}
    {nutrition.warnings.length > 0 && <p className={styles.hint}>{t('recipe.nutrition.warning')}</p>}
  </div>
}

function NewScannedProduct({ gtin, offDraft, startWithLabel, initialIngredientId, ingredients, repository, onSelect, onClose, returnFocusRef }: {
  gtin?: string; offDraft?:OffDraft; startWithLabel?:boolean; initialIngredientId: string; ingredients: Ingredient[]; repository: CatalogueRepository;
  onSelect: (product: Product, ingredient?: Ingredient) => void; onClose: () => void; returnFocusRef?:{readonly current:HTMLElement|null}
}) {
  const notify=useNotify(),{t}=useLocale()
  return <ProductFormDialog portal title={t('recipe.dialog.scanAdd')} returnFocusRef={returnFocusRef}
    initialGtin={gtin} initialOffDraft={offDraft} startWithLabel={startWithLabel} initialIngredientId={initialIngredientId} ingredients={ingredients} repository={repository}
    lookupLocal={code=>repository.findByBarcode(code)} save={async(draft,photo)=>{
      const ingredient=(await repository.ingredients()).find(item=>item.id===draft.ingredientId)
      const product=await repository.saveProduct(draft,photo)
      onSelect(product,ingredient);notify(message('recipe.dialog.productSaved'))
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
  const {locale,t}=useLocale()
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
      || productLabel(a,locale,linkedIngredients.get(a.ingredientId)).localeCompare(productLabel(b,locale,linkedIngredients.get(b.ingredientId)), locale))
  const productOptions: SearchOption[] = [{ value: '', label: t('recipe.row.none') },
    ...orderedProducts.map(entry => {
      const linked = linkedIngredients.get(entry.ingredientId)!
      const matching = entry.ingredientId === row.ingredientId
      const label=productLabel(entry,locale,linked)
      const preferred=linked.preferredProductId===entry.id?t('recipe.row.preferred',{name:label}):label
      const presentation=ingredientPresentation(linked,locale)
      return {
        value: entry.id,
        label: matching?preferred:t('recipe.row.linked',{name:preferred,ingredient:presentation.name}),
        keywords: productPresentation(entry,linked,locale).searchFields,
        group: t(matching?'recipe.row.matching':row.ingredientId?'recipe.row.other':'recipe.row.all'),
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
  const rowError = submitted && !preview.ok ? renderMessage(t,recipeDomainMessage(preview.error)) : ''
  const invalidControl = invalidRecipeControl(row,ingredients,products,preview.ok?undefined:preview.error.code)
  const errorId = 'recipe-row-error-' + row.id
  return <fieldset className={styles.row}>
    <legend>{t('recipe.row.ingredient',{count:number})}</legend>
    <div className={styles.rowGrid}>
      <SearchSelect testId="recipes.editor.ingredient" label={t('recipe.row.ingredient',{count:number})} id={'row-'+row.id+'-ingredient'} required
        value={row.ingredientId} options={ingredientOptions(ingredients,undefined,locale)} placeholder={t('recipe.row.chooseIngredient')}
        error={rowError && invalidControl === 'ingredient' ? rowError : undefined} onChange={selectIngredient}
        createLabel={t('recipe.row.createIngredient',{count:number})} createTestId="recipes.editor.createIngredient" onCreate={trigger=>{ingredientTrigger.current=trigger;setCreateIngredient(true)}} />
      <SearchSelect testId="recipes.editor.product" label={t('recipe.row.product',{count:number})} id={'row-'+row.id+'-product'}
        required={isPackageUnit(row.inputUnit)} options={productOptions}
        value={row.productId??''} placeholder={t('recipe.row.none')}
        error={rowError&&invalidControl==='product'?rowError:undefined} createLabel={t('recipe.row.createProduct',{count:number})} createTestId="recipes.editor.createProduct"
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
      <FloatingLabel caption={<><RequiredText>{t('recipe.row.amount',{count:number})}</RequiredText></>}><input data-testid="recipes.editor.amount" required data-recipe-field={'row-'+row.id+'-amount'} aria-invalid={Boolean(rowError && invalidControl === 'amount')} aria-describedby={rowError && invalidControl === 'amount' ? errorId : undefined} value={String(row.inputAmount)} onChange={event => { setQuantityReset(false);setAutoAmount(false);change({ ...row, inputAmount: event.target.value }) }} placeholder={row.inputUnit === 'package' ? t('recipe.row.fractionPlaceholder') : '100'} autoComplete="off" />{rowError&&invalidControl==='amount'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</FloatingLabel>
      <FloatingLabel caption={<><RequiredText>{t('recipe.row.unit',{count:number})}</RequiredText></>}><select data-testid="recipes.editor.unit" required data-recipe-field={'row-'+row.id+'-unit'} aria-invalid={Boolean(rowError&&invalidControl==='unit')} aria-describedby={rowError&&invalidControl==='unit'?errorId:undefined} value={row.inputUnit} onChange={event => {const inputUnit=event.target.value as InputUnit;if(autoAmount&&String(row.inputAmount).trim()){setAutoAmount(false);setQuantityReset(true);change({...row,inputUnit,inputAmount:''})}else{setAutoAmount(false);change({...row,inputUnit})}}}>
        {units.map(id => <option key={id} value={id} disabled={isPackageUnit(id) && !packageAvailable}>{t(`recipe.unit.${id}`)}</option>)}
      </select>{rowError&&invalidControl==='unit'&&<small aria-hidden="true" id={errorId} className="mf-field-error">{rowError}</small>}</FloatingLabel>
    </div>
    {isPackageUnit(row.inputUnit) && <div className={styles.packaging}>
      {(pinned || packaging) && <p>{t('recipe.row.packBasis',{quantity:formatQuantity(pinned?.quantity ?? packaging!,locale)})}</p>}
      {currentDiffers && <p>{packaging?t('recipe.row.packChanged',{quantity:formatQuantity(packaging,locale)}):t('recipe.row.packGone')}</p>}
      {currentDiffers && packaging && <button data-testid="recipes.recipes.packRefresh" className={styles.secondary} type="button" onClick={refreshPackage}>{t('recipe.row.packRefresh',{count:number})}</button>}
      <p className={styles.hint}>{t('recipe.row.packFraction')}</p>
    </div>}
    {autoAmount&&row.productId&&String(row.inputAmount).trim()&&<p className={styles.hint}>{t('recipe.row.packDefault')}</p>}
    {quantityReset && <p className={styles.hint}>{t('recipe.row.resetAmount')}</p>}
    {row.ingredientId && String(row.inputAmount).trim() && (
      preview.ok
        ? <p className={styles.normalized}>{t('recipe.row.normalized',{quantity:formatQuantity(preview.value.normalizedQty,locale)})}</p>
        : rowError?null:<p className={styles.hint}>{renderMessage(t,recipeDomainMessage(preview.error))}</p>
    )}
    <div className={styles.actions}>
      <button data-testid="recipes.recipes.scan" className={styles.secondary} type="button" onClick={event=>{scannerTrigger.current=event.currentTarget;setScannerOpen(true)}}>{t('recipe.row.scan',{count:number})}</button>
      <button data-testid="recipes.recipes.remove" className={styles.textDanger} type="button" onClick={remove}>{t('recipe.row.remove',{count:number})}</button>
    </div>
    {scannerOpen && <ScannerDialog lookup={gtin => catalogueRepository.findByBarcode(gtin)}
      onClose={() => setScannerOpen(false)} onSelect={selectScannedProduct}
      onCreate={(gtin,offDraft)=>{setScannerOpen(false);setCreateProduct({gtin,offDraft})}}
      onCreateManual={()=>{setScannerOpen(false);setCreateProduct({})}}
      onCreateLabel={(gtin,offDraft)=>{setScannerOpen(false);setCreateProduct({gtin,offDraft,startWithLabel:true})}} /> }
    {createIngredient&&<IngredientFormDialog title={t('recipe.row.newIngredient')} repository={catalogueRepository}
      returnFocusRef={ingredientTrigger} cancel={()=>setCreateIngredient(false)} onSaved={saved=>{selectIngredient(saved.id,saved);setCreateIngredient(false)}}/>}
    {createProduct && <NewScannedProduct {...createProduct} returnFocusRef={scannerTrigger} initialIngredientId={row.ingredientId}
      ingredients={ingredients} repository={catalogueRepository} onSelect={selectScannedProduct} onClose={() => setCreateProduct(null)} />}
  </fieldset>
}

function RecipeOriginCredit({origin}:{origin:RecipeOrigin}){
  const reference=origin.originNutrition,{locale,t}=useLocale()
  return <aside className={styles.originCredit} aria-label={t('recipe.credit.source')}>
    <strong>{t('recipe.credit.source')}</strong>
    <span>{origin.attribution} · <a data-testid="recipes.editor.sourceLicense" href={import.meta.env.BASE_URL+STARTER_LICENSE_FILE} target="_blank" rel="noopener noreferrer">{origin.license}</a> · <a data-testid="recipes.recipes.original" href={origin.sourceUrl} target="_blank" rel="noopener noreferrer">{t('recipe.credit.original')}</a></span>
    <small>{t('recipe.credit.adapted')}</small>
    <small>{t('recipe.credit.reference',{values:NUTRIENT_KEYS.map(key=>t(`recipe.nutrition.${key}`)+': '+(reference[key]===null?'—':formatNumber(locale,reference[key],{maximumFractionDigits:3}))).join(' · ')})}</small>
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
  const {t}=useLocale()
  const [id] = useState(() => initial?.id ?? copyFrom?.id ?? imported?.id ?? crypto.randomUUID())
  const [title, setTitle] = useState(initial?.title ?? (copyFrom?t('recipeIntegration.copyTitle',{name:copyFrom.title}):imported?.title??''))
  const [category,setCategory]=useState<RecipeCategory|undefined>(initial?.category ?? copyFrom?.category ?? imported?.category)
  const sourceRecipe=initial??copyFrom??imported
  const [servings, setServings] = useState(sourceRecipe?.servings===null?'':String(sourceRecipe?.servings??1))
  const [intents,setIntents]=useState<readonly RecipeIngredientIntent[]>(sourceRecipe?.ingredientIntents??[])
  const [instructions, setInstructions] = useState(initial?.instructions ?? copyFrom?.instructions ?? imported?.instructions ?? '')
  const originalLanguages=useOriginalTextLanguages({kind:'recipe',initialId:initial?.id??copyFrom?.id,initialText:{title:sourceRecipe?.title,instructions:sourceRecipe?.instructions}})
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
    if(!await ask({title:message('recipeIntegration.removeIngredient'),message:intent?.rawText??message('recipeIntegration.removeIngredientHint'),confirmLabel:message('recipeIntegration.remove'),cancelLabel:message('recipeIntegration.keep')}))return
    setRows(current=>current.filter(item=>item.id!==rowId));setIntents(current=>current.filter(value=>value.id!==rowId))
    if(intent)setInstructions(previous=>[previous,t('recipeIntegration.removedEdit',{source:intent.rawText})].filter(Boolean).join('\n\n'))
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
  const titleError = !title.trim() ? message('recipe.form.titleError') : ''
  const servingsError = (draft.servings===null&&sourceRecipe?.servings!==null)||(draft.servings!==null&&(!Number.isFinite(draft.servings) || draft.servings <= 0)) ? message('recipe.form.servingsError') : ''
  const yieldResult = draft.cookedYieldG === undefined ? undefined : normalizeQuantity({amount:draft.cookedYieldG,unit:'g'}, {baseUnit:'g'})
  const yieldError = yieldResult && (!yieldResult.ok || yieldResult.value.milli <= 0) ? message('recipe.form.yieldError') : ''
  const rowErrors = rows.flatMap((row, index) => {
    const result = previewCatalogueItem(row, ingredients, products, savedRows, options)
    return result.ok ? [] : [{ row, index, message: recipeDomainMessage(result.error), code:result.error.code }]
  })
  const validationError = titleError || servingsError || yieldError || (!rows.length&&!unresolvedIntents.length ? message('recipe.form.addRequired') : '') ||
    (rowErrors[0] ? messageWith('recipe.form.position',{count:rowErrors[0].index+1,message:rowErrors[0].message}) : '') ||
    (resolved.ok ? '' : recipeDomainMessage(resolved.error))
  useOperationReport({
    label:title.trim()?t('recipe.form.operation',{name:title.trim().slice(0,100)}):t(initial?'recipe.form.editing':'recipe.dialog.new'),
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
      notify(messageWith('recipe.form.failed',{message:validationError}),'error');return
    }
    saving.current = true
    setBusy(true)
    try {
      const saved = await trackAppOperation(async()=>{
        const stored=await (copyFrom?repository.copy(copyFrom,draft,options):repository.save(draft,options))
        if(!await originalLanguages.save(stored.id,{title:stored.title,instructions:stored.instructions}))notify(message('sourceLanguage.saveFailed'),'info')
        return stored
      })
      onSaved(saved)
    } catch (e) { setSaveFailure(true);notifyError(messageWith('recipe.form.failed',{message:errorMessage(e)}),e) }
    finally { saving.current=false; setBusy(false) }
  }
  return <form className={`${styles.form} ${styles.dialogForm}`} onSubmit={submit} onChange={()=>{if(saveFailure)setSaveFailure(false)}} noValidate aria-busy={busy}>
    <fieldset className={styles.fields} disabled={busy}>
      <legend className={styles.visuallyHidden}>{t('recipe.form.data')}</legend>
      <div className={styles.metaGrid}>
        <FloatingLabel caption={<><RequiredText>{t('recipe.form.name')}</RequiredText></>}><input data-testid="recipes.editor.name" data-recipe-field="title" aria-required="true" aria-invalid={submitted && Boolean(titleError)} aria-describedby={submitted&&titleError?'recipe-title-error':undefined} value={title} lang={originalLanguages.language('title',title.trim())} dir="auto" onChange={event => setTitle(event.target.value)} required placeholder={t('recipe.form.nameHint')} />{submitted&&titleError&&<span aria-hidden="true" className="mf-field-error" id="recipe-title-error">{renderMessage(t,titleError)}</span>}</FloatingLabel>
        <FloatingLabel caption={sourceRecipe?.servings===null?t('recipe.form.servings'):<RequiredText>{t('recipe.form.servings')}</RequiredText>}><input data-testid="recipes.editor.servings" required={sourceRecipe?.servings!==null} data-recipe-field="servings" aria-invalid={submitted&&Boolean(servingsError)} aria-describedby={submitted&&servingsError?'recipe-servings-error':undefined} value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" placeholder={t('recipeIntegration.unknown')} />{submitted&&servingsError&&<span aria-hidden="true" className="mf-field-error" id="recipe-servings-error">{renderMessage(t,servingsError)}</span>}</FloatingLabel>
        <FloatingLabel caption={<>{t('recipe.form.yield')}</>}><input data-testid="recipes.editor.yield" data-recipe-field="yield" aria-invalid={submitted&&Boolean(yieldError)} aria-describedby={submitted&&yieldError?'recipe-yield-error':undefined} value={cookedYield} onChange={event => setCookedYield(event.target.value)} inputMode="decimal" />{submitted&&yieldError&&<span aria-hidden="true" className="mf-field-error" id="recipe-yield-error">{renderMessage(t,yieldError)}</span>}</FloatingLabel>
      </div>
      <fieldset className={styles.categoryField}>
        <legend>{t('recipe.form.category')}</legend>
        <div className={styles.categoryChoices}>
          <Chip data-testid="recipes.recipes.noCategory" selected={!category} onClick={()=>setCategory(undefined)}>{t('recipe.form.noCategory')}</Chip>
          {RECIPE_CATEGORIES.map(option=><Chip data-testid="recipes.editor.category" data-inspector-variant={option} key={option} selected={category===option} icon={recipeCategoryIcons[option]}
            onClick={()=>setCategory(previous=>previous===option?undefined:option)}>{t(`recipe.category.${option}`)}</Chip>)}
        </div>
      </fieldset>
      {unresolvedIntents.map(intent=><section key={intent.id} className={styles.row}>
        <Badge tone="info">{t('recipeIntegration.uncalculated')}</Badge><strong>{intent.name??intent.rawText}</strong><p data-selectable-text className={styles.hint}>{intent.rawText}</p>
        <Button data-testid="recipes.recipes.refineQuantity" variant="tonal" icon="edit" onClick={()=>setRows(current=>[...current,{id:intent.id,ingredientId:intent.ingredientId??'',productId:intent.productId,inputAmount:intent.selectedUnit&&units.includes(intent.selectedUnit as InputUnit)?intent.selectedAmount??'':'',inputUnit:intent.selectedUnit&&units.includes(intent.selectedUnit as InputUnit)?intent.selectedUnit as InputUnit:'g',rawText:intent.rawText}])}>{t('recipeIntegration.refineQuantity')}</Button>
      <Button data-testid="recipes.recipes.removeFromRecipe" variant="text" icon="delete" onClick={()=>void removeIngredient(intent.id)}>{t('recipeIntegration.removeFromRecipe')}</Button>
      </section>)}
      {rows.map((row, index) => <div key={row.id}><RecipeRow row={row} index={index} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} savedRows={savedRows}
        refresh={refreshIds.includes(row.id)} preserveCopySnapshot={Boolean(copyFrom)} submitted={submitted}
        refreshPackage={() => setRefreshIds(ids => [...new Set([...ids, row.id])])}
        change={next => setRows(current => current.map(item => item.id === row.id ? next : item))}
        remove={()=>void removeIngredient(row.id)}
      />{intents.some(intent=>intent.id===row.id&&intent.status==='kept_unresolved')&&<Button data-testid="recipes.recipes.returnUncalculated" variant="text" icon="undo" onClick={()=>setRows(current=>current.filter(item=>item.id!==row.id))}>{t('recipeIntegration.returnUncalculated')}</Button>}</div>)}
      {rows.length===0&&unresolvedIntents.length===0&&!submitted&&<p className={styles.hint}>{t('recipe.form.addRequired')}</p>}
      <button data-testid="recipes.editor.addRow" type="button" data-recipe-field="add" aria-invalid={submitted&&rows.length===0&&unresolvedIntents.length===0} aria-describedby={submitted&&rows.length===0&&unresolvedIntents.length===0?'recipe-add-error':undefined} className={styles.secondary} onClick={() => setRows(current => [...current, newItem()])}>{t('recipe.form.addIngredient')}</button>
      {submitted&&rows.length===0&&unresolvedIntents.length===0&&<small id="recipe-add-error" className="mf-field-error">{t('recipe.form.addRequired')}</small>}
      <FloatingLabel caption={<>{t('recipe.form.instructions')}</>}><textarea data-testid="recipes.editor.instructions" rows={4} value={instructions} lang={originalLanguages.language('instructions',instructions.trim())} dir="auto" onChange={event => setInstructions(event.target.value)} /></FloatingLabel>
      <OriginalLanguageEditor controller={originalLanguages} disabled={busy} fields={[{field:'title',label:t('recipe.form.name'),text:title.trim()},...(instructions.trim()?[{field:'instructions' as const,label:t('recipe.card.instructions'),text:instructions.trim()}]:[])]}/>
      {recipeOrigin&&<RecipeOriginCredit origin={recipeOrigin}/>}
      <div aria-live="polite">
        {nutrition?.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.hint}>{t('recipe.form.nutritionHint')}</p>}
      </div>
    </fieldset>
    {busy && <p role="status" className={styles.hint}>{t('recipe.form.saving')}</p>}
    <div className={styles.actions}><Button data-testid="recipes.editor.save" type="submit" icon="check" disabled={busy}>{t(busy?'recipe.form.savingShort':'recipe.form.save')}</Button><Button data-testid="recipes.editor.cancel" variant="secondary" disabled={busy} onClick={onFinish}>{t('common.cancel')}</Button></div>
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
  const [importTitle,setImportTitle]=useState<RecipeImportTitleKey>(initialImport?'recipeIntegration.review':initialMethod==='ai'?'recipeIntegration.ai':'recipeIntegration.import')
  const dirtyImport=useRef(Boolean(initialImport))
  const ingredients=useLiveQuery(()=>catalogueRepository.ingredients(),[catalogueRepository])
  const products=useLiveQuery(()=>catalogueRepository.products(),[catalogueRepository])
  const notify=useNotify(),{t}=useLocale()
  const title=importOpen?t(importTitle):t(initial?'recipe.card.edit':'recipe.dialog.new')
  function finish(){if(committed.current)onSaved(committed.current);else onCancel()}
  return <EntityDialogShell testId="recipes.editor.dialog" title={title} onCancel={finish} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    presentation={importOpen?'fullscreen':'standard'} dirtyOnClose={importOpen?()=>dirtyImport.current:imported||copyFrom?true:undefined} closeLabel={t(importOpen?'recipe.dialog.closeImport':'recipe.dialog.close')}>
    {close=>!ingredients||!products?<p role="status">{t('recipe.dialog.loading')}</p>:importOpen?
      <RecipeImport initialDraft={initialImport} initialMethod={initialMethod} originPreview={initialOrigin&&<RecipeOriginCredit origin={initialOrigin}/>} onStageTitleChange={setImportTitle} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository}
        onCancel={close} onDirtyChange={dirty=>{dirtyImport.current=dirty}} onCommitted={recipe=>{committed.current=recipe;notify(message('recipe.saved',{name:recipe.title}))}}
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
        onSaved={recipe=>{notify(message('recipe.saved',{name:recipe.title}));onSaved(recipe)}}/>}
  </EntityDialogShell>
}

function localizedRecipeBlock(block:RecipeOperationBlock,t:Translate){
  switch(block.code){
    case 'invalid':return t('recipeIntegration.blockInvalid')
    case 'servings':return t('recipeIntegration.blockServings')
    case 'ingredients':return t('recipeIntegration.blockIngredients',{names:block.names.join(', ')})
  }
}

function RecipeCard({ recipe, presentation, ingredients, products, edit, editIngredient, copy, remove, onDeleted, share, blocked=false }: {
  recipe: StoredRecipe
  presentation?:SavedStarterPresentation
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
  const {notify,notifyError} = useReportNotify(),{locale,t}=useLocale()
  const [showOriginal,setShowOriginal]=useState(false)
  const annotatedTitleLanguage=useOriginalTextLanguage({kind:'recipe',id:recipe.id,field:'title',text:recipe.title})
  const annotatedInstructionLanguage=useOriginalTextLanguage({kind:'recipe',id:recipe.id,field:'instructions',text:recipe.instructions??''})
  const canToggleOriginal=locale==='en'&&Boolean(presentation)
  const translated=canToggleOriginal&&!showOriginal
  const displayed=displayedStarterRecipe(recipe,presentation,showOriginal?'ru':locale)
  const titleLanguage=presentation?'ru':annotatedTitleLanguage
  const instructionLanguage=presentation?'ru':annotatedInstructionLanguage
  const localizedQty=(quantity:Quantity)=>formatQuantity(quantity,locale)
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
  const [error, setError] = useState<MessageInput>('')
  const nutrition = calculateNutrition(recipe)
  async function deleteRecipe() {
    setBusy(true)
    setError('')
    try { await trackAppOperation(async()=>{await remove();await Promise.all([originalTextStorage.clear({kind:'recipe',id:recipe.id,field:'title'}),originalTextStorage.clear({kind:'recipe',id:recipe.id,field:'instructions'})])});confirmation.current?.close();onDeleted();notify(message('recipe.card.deleted')) }
    catch (e) { const failure=errorMessage(e);setError(failure);notifyError(failure,e);setBusy(false) }
  }
  const unresolved=recipe.ingredientIntents?.filter(intent=>intent.status==='kept_unresolved')??[]
  const block=recipeOperationBlock(recipe)
  const operationBlock=block?localizedRecipeBlock(block,t):null
  const shareBlock=operationBlock
  const byRow=new Map(recipe.items.map(item=>[item.id,item]))
  const intentById=new Map((recipe.ingredientIntents??[]).map(intent=>[intent.id,intent]))
  const orderedIds=[...(recipe.ingredientIntents??[]).map(intent=>intent.id),...recipe.items.filter(item=>!intentById.has(item.id)).map(item=>item.id)]
  const complete = nutrition.ok && NUTRIENT_KEYS.every(key => nutrition.value.whole[key].status === 'complete')
  return <article className={styles.card}>
    <div className={styles.cardHeader}><div className={styles.recipeEmblem}><Icon name={recipe.category ? recipeCategoryIcons[recipe.category] : "recipes"} size={24} /></div><div className={styles.cardTitle}><h3 lang={translated?'en':titleLanguage} dir="auto">{displayed.title}</h3><div className={styles.badges}>
      {titleLanguage&&<Badge tone="neutral">{t('sourceLanguage.badge',{language:originalLanguageName(titleLanguage)})}</Badge>}
      {recipe.category&&<Badge>{t(`recipe.category.${recipe.category}`)}</Badge>}
      <Badge>{recipe.servings===null?t('recipeIntegration.unknownServings'):t('recipe.card.servings',{count:recipe.servings})}</Badge><Badge>{t('recipe.card.ingredients',{count:recipe.items.length+unresolved.length})}</Badge>
      <Badge tone={complete?'success':'info'} icon={complete?'check':'info'}>{t(complete?'recipe.card.complete':'recipe.card.partial')}</Badge>
    </div></div><IconButton data-testid="recipes.card.share" density="card" className={styles.recipeShare} icon="share" label={t('recipe.card.share')} variant="tonal" disabled={blocked||Boolean(shareBlock)} title={shareBlock??t('recipe.card.share')} onClick={event=>share(event.currentTarget)}/></div>
    {canToggleOriginal&&<Button data-testid="recipes.recipes.showOriginal" variant="text" aria-pressed={showOriginal} onClick={()=>setShowOriginal(previous=>!previous)}>{t(showOriginal?'sourceLanguage.showTranslation':'sourceLanguage.showOriginal')}</Button>}
    <ul className={styles.itemList}>
      {orderedIds.map(id => {
        const item=byRow.get(id),intent=intentById.get(id)
        if(!item&&intent)return <li key={id}><span className={styles.itemText}><strong>{intent.name??intent.rawText}</strong><small>{intent.rawText}</small>{intent.selectedAmount!==undefined&&<small>{String(intent.selectedAmount)} {displayIntentUnit(intent.selectedUnit,t)}</small>}</span><Badge tone="info">{t('recipeIntegration.uncalculated')}</Badge></li>
        if(!item)return null
        const ingredient = ingredients.find(({ id }) => id === item.ingredientId)
        const product = products.find(({ id }) => id === item.productId)
        const ingredientName=ingredient?ingredientPresentation(ingredient,locale).name:t('recipe.card.missingIngredient')
        const content=<><span className={styles.itemText}><strong>{ingredientName}</strong>
          {product && <small>{productPresentation(product,ingredient,locale).name}{product.brand ? ` · ${product.brand}` : ''}</small>}
          {item.packageBasis && <small>{t('recipe.card.packageBasis',{quantity:localizedQty(item.packageBasis.quantity)})}</small>}
        </span><span className={styles.itemQuantity}>{localizedQty(item.normalizedQty)}</span></>
        return <li key={item.id}>
          {ingredient?<button data-testid="recipes.recipes.editIngredient" type="button" className={styles.itemEdit} disabled={blocked} aria-label={product?t('recipe.card.editIngredientProduct',{name:ingredientName,quantity:localizedQty(item.normalizedQty),product:productPresentation(product,ingredient,locale).name}):t('recipe.card.editIngredient',{name:ingredientName,quantity:localizedQty(item.normalizedQty)})}
            onClick={event=>editIngredient(ingredient,event.currentTarget)}>{content}</button>:content}
        </li>
      })}
    </ul>
    {Boolean(recipe.ingredientIntents?.length)&&<ExpansionItem data-testid="recipes.recipes.sourceData" heading={t('recipeIntegration.sourceData')}><ul className={styles.itemList}>{recipe.ingredientIntents!.map(intent=><li key={intent.id}><span className={styles.itemText}><strong>{intent.name??t('recipeIntegration.ingredient')}</strong><small data-selectable-text>{intent.rawText}</small>{intent.section&&<small>{intent.section}</small>}{intent.note&&<small>{intent.note}</small>}{intent.selectedAmount!==undefined&&<small>{t('recipeIntegration.selected',{amount:String(intent.selectedAmount),unit:displayIntentUnit(intent.selectedUnit,t)})}</small>}</span></li>)}</ul></ExpansionItem>}
    {operationBlock&&<p className={styles.hint}>{operationBlock}<Button data-testid="recipes.recipes.refineRecipe" variant="text" disabled={blocked} onClick={event=>edit(event.currentTarget)}>{t('recipeIntegration.refineRecipe')}</Button></p>}
    {displayed.instructions && <ExpansionItem data-testid="recipes.recipes.badge" heading={<>{t('recipe.card.instructions')}{instructionLanguage&&instructionLanguage!==titleLanguage&&<Badge tone="neutral">{t('sourceLanguage.badge',{language:originalLanguageName(instructionLanguage)})}</Badge>}</>}><p lang={translated?'en':instructionLanguage} dir="auto" data-selectable-text className={styles.instructions}>{displayed.instructions}</p></ExpansionItem>}
    {recipe.recipeOrigin&&<RecipeOriginCredit origin={recipe.recipeOrigin}/>}
    {nutrition.ok ? <NutritionSummary nutrition={nutrition.value} /> : <p className={styles.error}>{renderMessage(t,recipeDomainMessage(nutrition.error))}</p>}
    {error && !confirm && <p className={styles.error}>{renderMessage(t,error)}</p>}
    <div className={styles.actions}><IconButton data-testid="recipes.card.edit" density="card" icon="edit" label={t('recipe.card.edit')} disabled={blocked} onClick={event=>edit(event.currentTarget)}/><Button data-testid="recipes.card.copy" icon="copy" variant="tonal" disabled={blocked} onClick={event=>copy(event.currentTarget)}>{t('recipe.card.copy')}</Button><IconButton data-testid="recipes.card.delete" density="card" icon="delete" label={t('recipe.card.delete')} disabled={blocked} onClick={event=>{trigger.current=event.currentTarget;setError('');setConfirm(true)}}/></div>
    {confirm && <dialog ref={confirmation} className={styles.productDialog} aria-label={t('recipe.card.deleteTitle')} aria-busy={busy} onCancel={event=>{event.preventDefault();if(!busy)cancelDelete()}}>
      <div className={styles.confirm}><h3>{t('recipe.card.deleteQuestion')}</h3><p>{t('recipe.card.deleteMessage',{name:displayed.title})}</p>
      {error && <p className={styles.error}>{renderMessage(t,error)}</p>}
      <div className={styles.actions}><Button data-testid="recipes.recipes.deleteConfirm" variant="danger" icon="delete" disabled={busy} onClick={() => void deleteRecipe()}>{t('recipe.card.deleteConfirm')}</Button>
      <Button data-testid="recipes.delete.cancel" data-safe-cancel variant="secondary" disabled={busy} onClick={cancelDelete}>{t('common.cancel')}</Button></div></div></dialog>}
  </article>
}

type FormState = { kind: 'new'; selectAfter?:boolean; imported?:RecipeDraft } | { kind: 'import' } | { kind:'ai' } | {kind:'starter';template:StarterRecipeTemplate} | { kind: 'edit'; initial: StoredRecipe } | {kind:'copy';source:StoredRecipe} | {kind:'ingredient';initial:Ingredient;recipeId:string} | null

export function Recipes({ repository = recipes, catalogueRepository = catalogue, onHighlightMap }: {
  repository?: RecipeRepository
  catalogueRepository?: CatalogueRepository
  onHighlightMap?: ()=>void
} = {}) {
  const {locale,t}=useLocale()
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
  const [error, setError] = useState<MessageInput>('')
  const notify=useNotify()
  const ingredients = useLiveQuery(() => catalogueRepository.ingredients(), [catalogueRepository])
  const products = useLiveQuery(() => catalogueRepository.products(), [catalogueRepository])
  const saved = useLiveQuery(() => repository.list(), [repository])
  const starterPresentations=useSavedStarterPresentations(saved)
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
      const fields=[recipe.title,...(starterPresentations.get(recipe)?.searchFields??[]),...(recipe.ingredientIntents??[]).flatMap(intent=>[intent.name??'',intent.rawText]),...recipe.items.flatMap(item=>{const ingredient=byIngredient.get(item.ingredientId);return ingredient?ingredientPresentation(ingredient,locale).searchFields:[]}),...(recipe.category?[recipeCategoryLabels[recipe.category],t(`recipe.category.${recipe.category}`)]:[])].map(normalizeSearch)
      if(!searchTokens.every(token=>fields.some(field=>field.includes(token))))return false
    }
    const result=calculateNutrition(recipe)
    return matchesSmartRecipe({category:recipe.category,...(result.ok?{kcal:result.value.perServing.kcal,proteinG:result.value.perServing.proteinG}:{})},dataCategories,dataSmartFilters)
  }),dataSort,recipe=>{const n=calculateNutrition(recipe);return {title:displayedStarterRecipe(recipe,starterPresentations.get(recipe),locale).title,perServing:n.ok?n.value.perServing:undefined}},locale)
  },[saved,ingredients,query,activeId,dataCategories,dataSmartFilters,dataSort,locale,t,starterPresentations])
  const openForm=useCallback((next:NonNullable<FormState>,trigger:HTMLButtonElement|null)=>{
    if(form){notify(message('recipe.draftInfo'),'info');return}
    formTrigger.current=trigger;setNotice('');setForm(next)
  },[form,notify,setNotice])
  const blocked=!ingredients||!products||!saved||Boolean(form)
  const chooseLibrary=(tab:'mine'|'starter')=>{setLibraryTab(tab);if(recipeScope==='restaurant')setRecipeScope('all')}
  const cards=useMemo(()=>!ingredients||!products||!saved?<p role="status">{t('recipe.loading')}</p>:contentTab==='starter'?null:saved.length?
      (visible.length?<div className={styles.cards}>{visible.map(recipe=>
        <RecipeCard key={recipe.id} recipe={recipe} presentation={starterPresentations.get(recipe)} ingredients={ingredients} products={products}
          blocked={Boolean(form)||Boolean(shareTarget)} editIngredient={(ingredient,trigger)=>openForm({kind:'ingredient',initial:ingredient,recipeId:recipe.id},trigger)} share={trigger=>{shareTrigger.current=trigger;setShareTarget({kind:'recipe',recipeId:recipe.id,title:displayedStarterRecipe(recipe,starterPresentations.get(recipe),locale).title})}} edit={trigger=>openForm({kind:'edit',initial:recipe},trigger)} copy={trigger=>openForm({kind:'copy',source:structuredClone(recipe)},trigger)}
          remove={()=>repository.delete(recipe.id)} onDeleted={()=>{setSelectedId(current=>current===recipe.id?'':current);requestAnimationFrame(()=>heading.current?.focus())}}/>
      )}</div>:<div className={styles.empty}><h3>{t('recipe.empty')}</h3><Button data-testid="recipes.recipes.resetSearch" variant="secondary" onClick={()=>{setSelectedId('');setQuery('');setCategories([]);setSmartFilters([])}}>{t('recipe.resetSearch')}</Button></div>):
      <div className={styles.empty}><h3>{t('recipe.intro')}</h3><p>{t('recipe.introText')}</p></div>,[ingredients,products,saved,contentTab,visible,form,shareTarget,openForm,repository,t,locale,starterPresentations])
  const library=useMemo(()=><>    <div className={styles.libraryBody} hidden={contentScope==='restaurant'}>
    {saved&&contentTab==='starter'&&<StarterRecipeLibrary blocked={Boolean(form)||!ingredients||!products} onChoose={(template,trigger)=>openForm({kind:'starter',template},trigger)} onSaveReady={async selection=>{const savedRecipe=await new ReadyStarterRepository(catalogueRepository.db).save(selection);setLibraryTab('mine');setQuery('');setCategories([]);setSmartFilters([]);setAwaitingSelection(savedRecipe.id);setNotice(selection.template.name[locale]);requestAnimationFrame(()=>heading.current?.focus())}}/>}
    {saved&&contentTab==='mine'&&<div className={styles.searchBar}>
      <SearchField testId="recipes.list.search" label={t('recipe.search')} hint={t('recipe.searchHint')} value={activeId?(()=>{const selected=saved.find(recipe=>recipe.id===activeId);return selected?displayedStarterRecipe(selected,starterPresentations.get(selected),locale).title:''})():query} onChange={text=>{setAwaitingSelection(undefined);setSelectedId('');setQuery(text)}}/>
      <RecipeSortControl compact label={t('recipe.sort')} value={sort} onChange={setSort}/>
    </div>}
    {saved&&contentTab==='mine'&&<section className={styles.smartFilters} aria-label={t('recipe.smart')}><div className={styles.filterRail} data-no-swipe-start>
      {RECIPE_CATEGORIES.map(category=><Chip data-testid="recipes.list.categoryFilter" data-inspector-variant={category} key={category} selected={categories.includes(category)} icon={recipeCategoryIcons[category]} onClick={()=>setCategories(previous=>previous.includes(category)?previous.filter(value=>value!==category):[...previous,category])}>{t(`recipe.category.${category}`)}</Chip>)}
      {(['light','protein','meatless','quick'] as const).map(key=><Chip data-testid="recipes.list.smartFilter" key={key} selected={smartFilters.includes(key)} onClick={()=>setSmartFilters(previous=>previous.includes(key)?previous.filter(value=>value!==key):[...previous,key])}>{t(`starter.filter.${key}`)}</Chip>)}
      {(categories.length+smartFilters.length)>0&&<Button data-testid="recipes.recipes.resetCount" variant="text" onClick={()=>{setCategories([]);setSmartFilters([])}}>{t('recipe.resetCount',{count:categories.length+smartFilters.length})}</Button>}
      </div><p className={styles.count} aria-live="polite">{filtersPending?t('common.updatingList'):t('recipe.count',{count:visible.length})}</p></section>}
    {filtersPending&&<p role="status">{t('common.updatingList')}</p>}
    <div hidden={filtersPending} inert={filtersPending}>{cards}</div>
    </div><Suspense fallback={<p role="status">{t('recipe.loadingRestaurant')}</p>}><RestaurantRecipes onHighlightMap={onHighlightMap} visible={contentScope!=='home'} onHomeClone={draft=>{if(form){notify(message('recipe.continueDraft'),'info');return}setRecipeScope('home');setForm({kind:'new',imported:draft})}}/></Suspense></>,[contentTab,contentScope,saved,ingredients,products,form,openForm,catalogueRepository,activeId,query,sort,categories,smartFilters,visible,onHighlightMap,notify,filtersPending,cards,t,locale,starterPresentations,setLibraryTab,setQuery,setCategories,setSmartFilters,setAwaitingSelection,setNotice,setSelectedId,setSort,setRecipeScope])
  const initialReady=useInitialSectionReady(Boolean(error||ingredients&&products&&saved))
  return <section data-section-content data-section-ready={initialReady} className={styles.screen} aria-label={t('recipe.title')}>
    <header className={styles.toolbar}><h2 ref={heading} tabIndex={-1}>{t('recipe.title')}</h2>
      <div className={styles.toolbarActions} data-testid="recipe-header-actions">
        <ActionMenu label={t('recipe.add')} textTrigger={{icon:'add',testId:'tour-recipes-new'}} disabled={blocked} actions={[
          {testId:'recipes.list.new',label:t('recipe.addRecipe'),icon:'recipes',onSelect:trigger=>openForm({kind:'new'},trigger)},
          ...(onHighlightMap?[{testId:'recipes.list.map',label:t('recipe.map'),icon:'map' as const,onSelect:()=>onHighlightMap()}]:[])
        ]}/>
        <Button data-testid="recipes.list.ai" className={styles.aiAction} icon="sparkles" disabled={blocked} onClick={event=>openForm({kind:'ai'},event.currentTarget)}>{t('recipe.ai')}</Button>
        <Button data-testid="recipes.list.import" variant="outlined" icon="upload" aria-label={t('recipeIntegration.import')} disabled={blocked} onClick={event=>openForm({kind:'import'},event.currentTarget)}>{t('recipeIntegration.importShort')}</Button>
      </div>
    </header>
    {saved&&<SegmentedControl testId="recipes.list.library" label={t('recipe.libraryTab')} value={activeTab} onChange={chooseLibrary} options={[{value:'mine',label:t('recipe.mine',{count:saved.length})},{value:'starter',label:t('recipe.starter'),testId:'tour-recipes-library'}]}/>}
    <SegmentedControl testId="recipes.list.scope" label={t('recipe.scope')} value={recipeScope} onChange={setRecipeScope} options={[{value:'all',label:t('recipe.all')},{value:'home',label:t('recipe.home')},{value:'restaurant',label:t('recipe.restaurant')}]}/>
    {form&&<p className={styles.hint}>{t('recipe.draftHint')}</p>}
    {error && <p role="alert" className={styles.error}>{renderMessage(t,error)}</p>}
    {notice && <p className={styles.savedNotice}>{t('recipe.saved',{name:notice})}</p>}
    {(scopePending||tabPending)&&<SectionSkeleton section="recipes" label={t('shell.loadingData')} bodyOnly/>}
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
        setForm(null);setNotice(recipe.title)
      }}/>}
  </section>
}
