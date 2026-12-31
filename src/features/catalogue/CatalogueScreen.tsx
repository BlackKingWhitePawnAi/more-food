import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {SegmentedControl} from '../../ui/SegmentedControl'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import {ActionMenu} from '../../ui/ActionMenu'
import {SearchField} from '../../ui/SearchField'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { hasBusyAppOperation, trackAppOperation } from '../../app/updateGuard'
import { clearFieldError, focusField, markFieldError, refreshFieldError, validateRequiredFields } from '../../ui/formValidation'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { RequiredText } from '../../ui/RequiredText'
import { createPortal } from 'react-dom'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { BaseUnit, Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft, ProductField, Provenance } from '../../domain/catalogue/types'
import { searchIngredients, searchProducts } from '../../domain/catalogue/search'
import {ingredientNutritionSuggestions,productNutritionDisplay,nutritionBasisHint} from '../../domain/catalogue/nutritionDefaults'
import type {NutrientKey} from '../../domain/nutrition'
import { CatalogueError, displayGTIN, hasValidOffFieldProvenance, normalizeGTIN, toMilliQuantity } from '../../domain/catalogue/validation'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import {PlanningRepository,type ProductNutritionCorrectionRow} from '../../infrastructure/planning/repository'
import {ProductHistoryCorrectionDialog} from '../planning/ProductHistoryCorrectionDialog'
import styles from './CatalogueScreen.module.css'
import { ScannerDialog } from '../scanner/ScannerDialog'
import type { LabelReviewDraft } from '../label-ocr/LabelOcrDialog'
import { Badge, Button, IconButton, ExpansionItem } from '../../ui/components'
import { Icon } from '../../app/Icon'
import { useNotify } from '../../ui/notify'
import { SearchSelect } from '../../ui/SearchSelect'
import {FreeTextAutocomplete} from '../../ui/FreeTextAutocomplete'
import {brandSuggestions} from '../../domain/catalogue/brandSuggestions'
import { ingredientOptions } from './ingredientOptions'
import { ingredientCopyDraft, type IngredientCopyDraft } from './ingredientCopyDraft'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { OffPhotoCredit, OffPhotoImport } from './OffPhotoImport'
import { formatSourceDate, groupFieldSources } from './provenanceDisplay'
import { ProductOffLookup } from './ProductOffLookup'
import { initialProductState, mergeLabel, mergeOffDraft, applyUnconfirmedOffNutrition, safeOffProductLink, fieldLabels, fieldSourceLabels, productNutrientKeys, type ProductValues, type ProductFieldSources, type LabelConflict } from './productDraftMerge'

const unitLabels: Record<BaseUnit, string> = { g: 'г', ml: 'мл', pcs: 'шт.' }
const LabelOcrDialog = lazy(() => import('../label-ocr/LabelOcrDialog').then(module => ({ default:module.LabelOcrDialog })))
const defaultNutrition: Nutrition = { basis: 'per100g', kcal: null, proteinG: null, fatG: null, carbsG: null }
const nutrientLabels = { kcal: 'ккал', proteinG: 'Белки, г', fatG: 'Жиры, г', carbsG: 'Углеводы, г' } as const
const nutrientKeys = Object.keys(nutrientLabels) as Array<keyof typeof nutrientLabels>

function value(form: FormData, name: string): string {
  return String(form.get(name) ?? '').trim()
}
function numeric(form: FormData, name: string): number | undefined {
  const raw = value(form, name)
  if (!raw) return undefined
  const parsed = Number(raw.replace(',', '.'))
  if (!Number.isFinite(parsed)) throw new CatalogueError('Введите корректное число.')
  return parsed
}
function nutritionFromForm(form: FormData): Nutrition | undefined {
  const nutrition: Nutrition = {
    basis: value(form, 'basis') === 'per100ml' ? 'per100ml' : 'per100g',
    kcal: numeric(form, 'kcal') ?? null, proteinG: numeric(form, 'proteinG') ?? null,
    fatG: numeric(form, 'fatG') ?? null, carbsG: numeric(form, 'carbsG') ?? null,
  }
  return nutrientKeys.some(key => nutrition[key] !== null) ? nutrition : undefined
}
const fieldNames:Record<string,string> = {
  name:'название',ingredientId:'ингредиент',qty:'размер упаковки',unit:'единицу',
  density:'плотность',weight:'вес штуки',step:'шаг покупки',shelfLife:'срок хранения',
  kcal:'калорийность',proteinG:'белки',fatG:'жиры',carbsG:'углеводы',
  gtinConfirmation:'новый GTIN для данных из Open Food Facts',
}
function highlightCatalogueError(form:HTMLFormElement,message:string) {
  const targetName = /GTIN|штрихкод|контрольн.*цифр/i.test(message)?'gtin':
    /назван/i.test(message)?'name':/срок хран/i.test(message)?'shelfLife':
    /фото|изображен/i.test(message)?'photo':/фасовк/i.test(message)?'qty':
    /единиц.*перевод|перевод.*единиц/i.test(message)?'unit':
    /плотност/i.test(message)&&!message.includes('вес')?'density':/вес штуки/i.test(message)&&!message.includes('плотность')?'weight':undefined
  const target=targetName==='gtin'?form.querySelector('[data-scan-gtin]'):targetName?form.elements.namedItem(targetName):undefined
  if(target instanceof HTMLElement&&!target.matches(':disabled'))markFieldError(form,target,message)
}
function refreshCatalogueError(form:HTMLFormElement,target:EventTarget) {
  if(target instanceof HTMLElement)queueMicrotask(()=>{if(form.contains(target))refreshFieldError(form,target,fieldNames)})
}

function NutritionFields({ nutrition = defaultNutrition }: { nutrition?: Nutrition }) {
  return <fieldset><legend>КБЖУ (неизвестное оставьте пустым)</legend>
    <FloatingLabel caption={<>На</>}><select name="basis" defaultValue={nutrition.basis}>
      <option value="per100g">100 г</option><option value="per100ml">100 мл</option>
    </select></FloatingLabel>
    <div className={styles.grid}>{nutrientKeys.map(key => <FloatingLabel key={key} caption={<>{nutrientLabels[key]}</>}><input name={key} type="number" step="any" min="0" defaultValue={nutrition[key] ?? ''} />
    </FloatingLabel>)}</div>
  </fieldset>
}

function UnitOptions() {
  return <>{Object.entries(unitLabels).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</>
}
function IngredientForm({ initial, copy, save, cancel, hideTitle=false }: {
  initial?: Ingredient; copy?: IngredientCopyDraft; hideTitle?:boolean; save: (draft: IngredientDraft) => Promise<void>; cancel: () => void
}) {
  const defaults = initial ?? copy
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => { if (copy) nameInput.current?.focus() }, [copy])
  const saving=useRef(false)
  const [busy, setBusy] = useState(false)
  const {notify,notifyError}=useReportNotify()
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();event.stopPropagation()
    if (saving.current) return
    const form=event.currentTarget
    const invalid=validateRequiredFields(form,{names:fieldNames})
    if(invalid){notify(invalid,'error');return}
    saving.current=true
    setBusy(true)
    try {
      const data = new FormData(form)
      const nutrition = nutritionFromForm(data) ?? (copy?.defaultNutrition ? { ...defaultNutrition, basis: value(data, 'basis') === 'per100ml' ? 'per100ml' : 'per100g' } : undefined)
      const density = numeric(data, 'density')
      const weight = numeric(data, 'weight')
      const category = value(data, 'category')
      const draft: IngredientDraft = {
        id: initial?.id ?? crypto.randomUUID(), name: value(data, 'name'),
        aliases: value(data, 'aliases').split(',').map(alias => alias.trim()).filter(Boolean),
        baseUnit: initial?.baseUnit ?? value(data, 'unit') as BaseUnit,
        source: defaults?.source ?? 'manual',
        ...(defaults?.sourceId ? { sourceId: defaults.sourceId } : {}),
        ...(defaults?.sourceUrl ? { sourceUrl: defaults.sourceUrl } : {}),
        ...(defaults?.retrievedAt ? { retrievedAt: defaults.retrievedAt } : {}),
        ...(defaults?.license ? { license: defaults.license } : {}),
        ...(category ? { category } : {}),
        ...(density !== undefined ? { densityGPerMl: density } : {}),
        ...(weight !== undefined ? { pieceWeightG: weight } : {}),
        ...(nutrition ? { defaultNutrition: nutrition } : {}),
      }
      await trackAppOperation(()=>save(draft))
    } catch (e) { const message=e instanceof Error?e.message:'Не удалось сохранить ингредиент.';highlightCatalogueError(form,message);notifyError(message,e) }
    finally { saving.current=false;setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form} noValidate aria-busy={busy} onChange={event=>refreshCatalogueError(event.currentTarget,event.target)}>
    {!hideTitle&&<h3>{initial ? 'Редактировать ингредиент' : copy ? 'Копия ингредиента' : 'Новый ингредиент'}</h3>}
    {copy && <p className={styles.note}>Сохранится новый независимый ингредиент. Синонимы и связи с товарами не копируются; при необходимости добавьте свои синонимы. Исходный справочный источник сохраняется, но ваши изменения им не проверены.</p>}
    <FloatingLabel caption={<><RequiredText>Название</RequiredText></>}><input ref={nameInput} name="name" required defaultValue={defaults?.name ?? ''} /></FloatingLabel>
    <FloatingLabel caption={<>Синонимы через запятую</>}><input name="aliases" defaultValue={defaults?.aliases.join(', ') ?? ''} /></FloatingLabel>
    <div className={styles.grid}>
      <FloatingLabel caption={<>Категория</>}><input name="category" defaultValue={defaults?.category ?? ''} /></FloatingLabel>
      <FloatingLabel caption={<>{initial?'Базовая единица':<RequiredText>Базовая единица</RequiredText>}</>}><select name="unit" required={!initial} disabled={Boolean(initial)} defaultValue={defaults?.baseUnit ?? 'g'}><UnitOptions /></select></FloatingLabel>
      <FloatingLabel caption={<>Плотность, г/мл (необязательно)</>}><input name="density" type="number" step="any" min="0" defaultValue={defaults?.densityGPerMl ?? ''} /></FloatingLabel>
      <FloatingLabel caption={<>Вес съедобной части штуки, г</>}><input name="weight" type="number" step="any" min="0" defaultValue={defaults?.pieceWeightG ?? ''} /></FloatingLabel>
    </div>
    <NutritionFields nutrition={defaults?.defaultNutrition ?? defaultNutrition} />
    <div className={styles.actions}><Button disabled={busy} type="submit" icon="check">{busy?'Сохранение…':'Сохранить'}</Button><Button variant="secondary" disabled={busy} onClick={cancel}>Отмена</Button></div>
  </form>
}

export function IngredientFormDialog({title,repository=catalogue,initial,copy,onSaved,cancel,refreshRecipeId,
  returnFocusRef,fallbackFocusRef,portal=true}:{
  title?:string;repository?:CatalogueRepository;initial?:Ingredient;copy?:IngredientCopyDraft;refreshRecipeId?:string;
  onSaved:(ingredient:Ingredient)=>void;cancel:()=>void;portal?:boolean;
  returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}){
  const notify=useNotify()
  return <EntityDialogShell title={title??(initial?'Редактировать ингредиент':copy?'Копия ингредиента':'Новый ингредиент')}
    onCancel={cancel} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef} portal={portal}
    initialFocusSelector="input[name=name]" closeLabel="Закрыть карточку ингредиента">
    {close=><div className={styles.dialogBody}><IngredientForm hideTitle initial={initial} copy={copy}
      save={async draft=>{const ingredient=await repository.saveIngredient(draft,{refreshRecipeId});notify('Ингредиент сохранён.');onSaved(ingredient)}} cancel={close}/></div>}
  </EntityDialogShell>
}

interface ProductFormProps {
  diagnosticTrace?:DiagnosticTrace;
  initial?: Product; initialGtin?: string; initialIngredientId?: string; initialName?:string; initialLabel?: LabelReviewDraft; initialOffDraft?:OffDraft;
  startWithLabel?:boolean; controlledLabelOpen?:boolean; onLabelOpenChange?:(open:boolean)=>void; onLabelDraftChange?:(dirty:boolean)=>void; ingredients: Ingredient[];
  lookupLocal?:(gtin:string)=>Promise<Product|undefined>; hideTitle?:boolean; repository?:CatalogueRepository; allowIngredientCreate?:boolean
  save: (draft: ProductDraft, photo?: Photo) => Promise<void>; cancel: () => void
}
export function ProductForm({ initial, initialGtin, initialIngredientId, initialName, initialLabel, initialOffDraft, startWithLabel=false, controlledLabelOpen, onLabelOpenChange, onLabelDraftChange, ingredients:providedIngredients, lookupLocal, hideTitle=false, repository=catalogue, allowIngredientCreate=true, diagnosticTrace, save, cancel }:ProductFormProps) {
  const [createdIngredient,setCreatedIngredient]=useState<Ingredient>()
  const ingredients=createdIngredient&&!providedIngredients.some(item=>item.id===createdIngredient.id)?[...providedIngredients,createdIngredient]:providedIngredients
  const [ingredientOpen,setIngredientOpen]=useState(false)
  const ingredientCreateTrigger=useRef<HTMLButtonElement|null>(null)
  const [ingredientId,setIngredientId]=useState(initial?.ingredientId??initialIngredientId??'')
  const [mode,setMode]=useState<Product['purchaseMode']>(initial?.purchaseMode??'packaged')
  const [draftState,setDraftState]=useState(()=>{
    const state=initialProductState(initial,initialOffDraft,initialLabel,initialGtin,
      ingredients.find(item=>item.id===initialIngredientId)?.baseUnit)
    return !state.values.name&&initialName?{values:{...state.values,name:initialName},sources:{...state.sources,name:'manual' as const}}:state
  })
  const {values,sources}=draftState
  const savedProducts=useLiveQuery(()=>repository.products(),[repository],[])
  const brands=brandSuggestions(savedProducts.map(product=>product.brand),values.brand)
  const [nutritionTouched,setNutritionTouched]=useState<ReadonlySet<NutrientKey>>(()=>new Set())
  const [barcodeOpen,setBarcodeOpen]=useState(false)
  const scanTrigger=()=>formRef.current?.querySelector<HTMLButtonElement>('[data-scan-gtin]')??undefined
  function closeBarcode(){setBarcodeOpen(false);requestAnimationFrame(()=>scanTrigger()?.focus({preventScroll:true}))}
  const [offDraft,setOffDraft]=useState(initialOffDraft)
  const [offWarnings,setOffWarnings]=useState<string[]>([])
  const [localLabelOpen,setLocalLabelOpen]=useState(startWithLabel)
  const labelOpen=controlledLabelOpen??localLabelOpen
  const setLabelOpen=onLabelOpenChange??setLocalLabelOpen
  const [lastLabel,setLastLabel]=useState(initialLabel)
  const [labelPhoto,setLabelPhoto]=useState(initialLabel?.primaryPhoto)
  const [offPhoto,setOffPhoto]=useState<Photo>()
  const [pendingLabelPhoto,setPendingLabelPhoto]=useState<File>()
  const [manualPhotoChosen,setManualPhotoChosen]=useState(false)
  const [photoNote,setPhotoNote]=useState('')
  const [conflicts,setConflicts]=useState<LabelConflict[]>([])
  const [unitChosen,setUnitChosen]=useState(Boolean(initial?.packageQty||initialLabel||initialOffDraft?.packageQty))
  const [basisChosen,setBasisChosen]=useState(Boolean(initial?.nutrition||initialLabel?.nutrition||initialOffDraft?.nutrition))
  const [offBasis,setOffBasis]=useState<Nutrition['basis']>()
  const [unconfirmedDismissed,setUnconfirmedDismissed]=useState(false)
  const [validationError,setValidationError]=useState('')
  const [gtinConfirmed,setGtinConfirmed]=useState(false)
  const gtinConfirmation=useRef<HTMLInputElement>(null)
  const gtinWarningId=useId()
  const ingredientControlId=useId()
  const sourceId=useId()
  const saving=useRef(false)
  const formRef=useRef<HTMLFormElement>(null)
  const [busy,setBusy]=useState(false)
  const {notify,notifyError}=useReportNotify()
  const ingredient=ingredients.find(item=>item.id===ingredientId)
  // A preselected ingredient may arrive after the dialog mounts. Derive the
  // package unit only while neither an actual quantity nor unit was chosen.
  const shownPackageUnit=!unitChosen&&!values.qty.trim()?ingredient?.baseUnit??values.unit:values.unit
  const provenance:Provenance=offDraft?.provenance??(initial?{
    source:initial.source,...(initial.sourceId?{sourceId:initial.sourceId}:{}),...(initial.sourceUrl?{sourceUrl:initial.sourceUrl}:{}),
    ...(initial.retrievedAt?{retrievedAt:initial.retrievedAt}:{}),...(initial.license?{license:initial.license}:{}),
  }:{source:lastLabel?'label':'manual'})

  // Row-level provenance is historical. Only a valid original GTIN and
  // fields or a selected image that still originate from OFF warrant a new confirmation.
  let offGtinMismatch=false
  if(hasValidOffFieldProvenance(provenance)&&provenance.sourceId&&values.gtin.trim()&&
      (offPhoto||Object.entries(sources).some(([field,source])=>source==='off'&&(field!=='package'||(mode==='packaged'&&values.qty.trim()))))){
    try{offGtinMismatch=normalizeGTIN(values.gtin)!==normalizeGTIN(provenance.sourceId)}
    catch{/* Invalid codes are handled by the ordinary product validator. */}
  }

  function selectIngredient(nextId:string,item:Ingredient|undefined){
    setIngredientId(nextId);setValidationError('');setConflicts(old=>old.filter(conflict=>conflict.source!=='off'))
    if(!unitChosen&&!values.qty.trim())setDraftState(old=>({...old,values:{...old.values,unit:item?.baseUnit??'g'}}))
  }
  function update<K extends keyof ProductValues>(key:K,next:ProductValues[K],field?:ProductField){
    if(key==='unit')setUnitChosen(true)
    if(key==='basis')setBasisChosen(true)
    const nutrient=productNutrientKeys.find(name=>name===key)
    if(nutrient){setNutritionTouched(old=>new Set([...old,nutrient]));setBasisChosen(true)}
    if(key==='gtin'){if(formRef.current&&scanTrigger())clearFieldError(formRef.current,scanTrigger());setGtinConfirmed(false);setConflicts(old=>old.filter(item=>item.source!=='off'))}
    setDraftState(old=>{
      const sources={...old.sources}
      const values={...old.values,[key]:next}
      // The first real product-specific edit uses the displayed reference basis.
      // The other displayed defaults are not promoted to product data.
      if(nutrient&&!productNutrientKeys.some(name=>old.values[name].trim())&&!basisChosen)values.basis=shownNutrition.basis
      if(key==='qty'&&!old.values.qty.trim()&&!unitChosen)values.unit=shownPackageUnit
      if(field==='package'){if(values.qty.trim())sources.package='manual';else delete sources.package}
      else if(field==='basis'){
        if(productNutrientKeys.some(name=>values[name].trim())){
          sources.basis='manual'
          for(const name of productNutrientKeys)if(values[name].trim())sources[name]='manual'
        }else delete sources.basis
      }else if(field){if(String(next).trim())sources[field]='manual';else delete sources[field]}
      if(productNutrientKeys.some(name=>values[name].trim()))sources.basis??='manual';else delete sources.basis
      return {values,sources}
    })
    if(field)setConflicts(old=>old.filter(item=>item.field!==field&&!(productNutrientKeys.some(name=>name===field)&&item.field==='basis')&&!(field==='basis'&&productNutrientKeys.some(name=>name===item.field))))
  }
  function applyLabel(label:LabelReviewDraft){
    const merged=mergeLabel(draftState,label,mode,unitChosen,basisChosen)
    setDraftState(merged.state)
    if(merged.state.sources.basis==='label')setBasisChosen(true)
    setConflicts(old=>[...old.filter(item=>item.source==='off'&&!comparisonChanged(item.field,draftState.values,merged.state.values)),...merged.conflicts])
    setLastLabel(label);setLabelOpen(false)
    setValidationError('');if(formRef.current)clearFieldError(formRef.current)
    if(label.primaryPhoto){
      const form=formRef.current
      const chosen=form?.querySelector<HTMLInputElement>('input[name=photo]')?.files?.[0]
      if(chosen||labelPhoto||initial?.photoId)setPhotoNote('Существующее фото сохранено; новое фото не заменено автоматически. Выберите нужный файл в карточке.')
      else if(offPhoto){setPendingLabelPhoto(label.primaryPhoto);setPhotoNote('Фото Open Food Facts сохранено. Выберите, нужно ли заменить его фото этикетки.')}
      else {setLabelPhoto(label.primaryPhoto);setPhotoNote('')}
    }
    if(mode==='loose')setPhotoNote(previous=>[previous,'Режим покупки на развес сохранён; фасовка этикетки не применена.'].filter(Boolean).join(' '))
  }
  function comparisonChanged(field:ProductField,before:ProductValues,after:ProductValues):boolean {
    if(field==='package')return before.qty!==after.qty||before.unit!==after.unit
    if(field==='basis')return before.basis!==after.basis||productNutrientKeys.some(key=>before[key]!==after[key])
    if(productNutrientKeys.some(key=>key===field)&&before.basis!==after.basis)return true
    return before[field]!==after[field]
  }
  function acceptOffDraft(draft:OffDraft,requestedGtin:string):string|undefined {
    // Keep one original OFF attribution in a draft. Never blend two
    // different product sources under a single provenance record.
    if(offDraft)return 'Данные Open Food Facts уже перенесены в карточку.'
    const result=mergeOffDraft(draftState,draft,{requestedGtin,mode,unitChosen,basisChosen,ingredient})
    if(!result.ok)return result.reason
    setOffDraft({...draft,provenance:result.provenance,unconfirmedNutrition:result.unconfirmedNutrition})
    setOffWarnings(result.warnings);setDraftState(result.state)
    setConflicts(old=>[...old.filter(item=>!comparisonChanged(item.field,draftState.values,result.state.values)),...result.conflicts])
    if(result.state.sources.package==='off')setUnitChosen(true)
    if(result.state.sources.basis==='off')setBasisChosen(true)
    setOffBasis(undefined);setUnconfirmedDismissed(false);setGtinConfirmed(false);setValidationError('');if(formRef.current)clearFieldError(formRef.current)
  }
  const unconfirmedNutrition=!unconfirmedDismissed?offDraft?.unconfirmedNutrition:undefined
  const shownNutrition=ingredientNutritionSuggestions({actual:values,basis:values.basis,basisChosen,ingredient:ingredient?.defaultNutrition,touched:nutritionTouched,blocked:Boolean(unconfirmedNutrition),baseUnit:initial?undefined:ingredient?.baseUnit??shownPackageUnit})
  const inheritedFields=new Set<ProductField>(productNutrientKeys.filter(key=>shownNutrition.inherited[key]!==undefined))
  if(inheritedFields.size&&!basisChosen&&!productNutrientKeys.some(key=>values[key].trim()))inheritedFields.add('basis')
  const hasNutrition=productNutrientKeys.some(key=>values[key].trim())
  const basisHint=hasNutrition?nutritionBasisHint(shownNutrition.basis,ingredient):undefined
  const needsBasisReplacement=Boolean(offBasis&&hasNutrition&&values.basis!==offBasis)
  function applyOffNutrition(replace=false){
    if(!unconfirmedNutrition||!offBasis)return
    const next=applyUnconfirmedOffNutrition(draftState,unconfirmedNutrition,offBasis,replace)
    if(!next)return
    setDraftState(next);setBasisChosen(true);setUnconfirmedDismissed(true);setGtinConfirmed(false)
    // Existing OCR suggestions for unchanged values remain available. A
    // deliberate whole-set or basis replacement supersedes stale nutrition
    // comparisons, while any unrelated name/brand/package conflict survives.
    const basisChanged=values.basis!==next.values.basis
    setConflicts(old=>old.flatMap(item=>{
      const nutrient=productNutrientKeys.some(key=>key===item.field)
      if(item.field!=='basis'&&!nutrient)return [item]
      if(replace||basisChanged)return []
      if(item.field==='basis'&&lastLabel)return mergeLabel(next,lastLabel,mode,unitChosen,true).conflicts.filter(conflict=>conflict.field==='basis')
      return [item]
    }))
    setValidationError('')
  }
  function applyConflict(conflict:LabelConflict){
    const next=conflict.apply(draftState)
    if(next===draftState){setConflicts(old=>old.filter(item=>item!==conflict));notify('Данные больше не соответствуют карточке.','info');return}
    setDraftState(next)
    if(conflict.source==='off')setGtinConfirmed(false)
    if(conflict.field==='package')setUnitChosen(true)
    if(conflict.field==='basis')setBasisChosen(true)
    setConflicts(old=>old.filter(item=>item!==conflict&&!comparisonChanged(item.field,draftState.values,next.values)))
    setValidationError('')
  }
  function sourceHint(field:ProductField){
    const source=sources[field]
    return source?<small id={sourceId+field} aria-hidden="true" className={styles.fieldSource}>Источник: {fieldSourceLabels[source]}</small>:inheritedFields.has(field)?<small id={sourceId+field} aria-hidden="true" className={styles.fieldSource}>По ингредиенту (оценка)</small>:null
  }

  const describeSource=(field:ProductField)=>sources[field]||inheritedFields.has(field)?sourceId+field:undefined

  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();event.stopPropagation()
    if(saving.current||labelOpen||barcodeOpen||ingredientOpen)return
    if(hasBusyAppOperation(event.currentTarget)){notify('Дождитесь завершения операции или отмените её.','info');return}
    const form=event.currentTarget
    const invalid=validateRequiredFields(form,{names:fieldNames,focus:Boolean(ingredient)})
    if(!ingredient){
      const message='Выберите ингредиент.'
      setValidationError(message)
      const target=document.getElementById(ingredientControlId)
      if(target)focusField(target)
      notify(message,'error');return
    }
    setValidationError('')
    if(invalid){notify(invalid,'error');return}
    if(offGtinMismatch&&!gtinConfirmed){
      const message='Подтвердите новый GTIN для данных из Open Food Facts.'
      if(gtinConfirmation.current)markFieldError(form,gtinConfirmation.current,message)
      notify(message,'error');return
    }
    saving.current=true;setBusy(true)
    try {
      const data=new FormData(form)
      // The editable overlay is reference-only: actual untouched ingredient
      // values remain unknown on this SKU. Existing nutrition fallback keeps
      // their contribution explicitly estimated, including partial/zero.
      for(const key of productNutrientKeys)if(inheritedFields.has(key))data.set(key,'')
      data.set('basis',values.basis)
      const nutrition=nutritionFromForm(data)
      const brand=value(data,'brand'),gtin=value(data,'gtin'),composition=value(data,'composition')
      const shelfLifeDays=numeric(data,'shelfLife')
      const packageQuantity=mode==='packaged'?numeric(data,'qty'):undefined
      const step=mode==='loose'?numeric(data,'step'):undefined
      const photoFile=data.get('photo')
      const manualPhoto=photoFile instanceof File&&photoFile.size>0?photoFile:undefined
      const selectedPhoto=manualPhoto??(!data.has('removeLabelPhoto')?labelPhoto:undefined)
      const photo:Photo|undefined=selectedPhoto?{id:crypto.randomUUID(),blob:selectedPhoto,mimeType:selectedPhoto.type,source:manualPhoto?'manual':'label'}:offPhoto
      const photoId=photo?.id??(data.has('removePhoto')?undefined:initial?.photoId)
      // Drop provenance for unknown/empty values; a basis is meaningful only with nutrition.
      const fieldSources:ProductFieldSources={...sources}
      if(!brand)delete fieldSources.brand
      if(!composition)delete fieldSources.composition
      if(packageQuantity===undefined)delete fieldSources.package
      if(!nutrition)delete fieldSources.basis
      for(const key of productNutrientKeys)if(nutrition?.[key]===null||nutrition?.[key]===undefined)delete fieldSources[key]
      const draft:ProductDraft={
        id:initial?.id??crypto.randomUUID(),ingredientId,name:value(data,'name'),
        packageUnit:mode==='loose'?ingredient.baseUnit:shownPackageUnit,purchaseMode:mode,
        ...provenance,fieldSources,
        ...(brand?{brand}:{}),...(gtin?{gtin}:{}),...(composition?{composition}:{}),...(nutrition?{nutrition}:{}),
        ...(photoId?{photoId}:{}),...(shelfLifeDays!==undefined?{shelfLifeDays}:{}),
        ...(packageQuantity!==undefined?{packageQty:toMilliQuantity(packageQuantity)}:{}),
        ...(step!==undefined?{purchaseStep:toMilliQuantity(step)}:{}),
      }
      await trackAppOperation(()=>save(draft,photo))
    }catch(e){const message=e instanceof Error?e.message:'Не удалось сохранить товар.';highlightCatalogueError(form,message);notifyError(message,e)}
    finally{saving.current=false;setBusy(false)}
  }
  return <>
    <form ref={formRef} onSubmit={submit} className={styles.form} hidden={labelOpen} noValidate aria-busy={busy} data-draft-dirty={Boolean(labelPhoto||offPhoto||pendingLabelPhoto||nutritionTouched.size)||undefined}
      onChange={event=>refreshCatalogueError(event.currentTarget,event.target)}>
      {!hideTitle&&<h3>{initial?'Редактировать товар':'Новый товар'}</h3>}
      {provenance.source==='off'&&<OffAttribution provenance={provenance}/>}
      {offDraft&&<div className={styles.offReview} aria-label="Проверка данных OFF">
        <div className={styles.reviewHeading}><span>Проверьте данные по упаковке</span><InfoBadgePopover variant="question" label="Проверка данных OFF">
          <p>Укажите ингредиент и проверьте фасовку перед сохранением.</p>
          {offDraft.missing.length>0&&<p>Не найдено: {offDraft.missing.join(', ')}.</p>}
          {offDraft.ambiguous.length>0&&<p>Требует уточнения по исходному ответу: {offDraft.ambiguous.join(', ')}.</p>}
        </InfoBadgePopover></div>
        <div className={styles.badges}>
          {offDraft.missing.length>0&&<Badge tone="neutral">Нет данных: {offDraft.missing.length}</Badge>}
          {offDraft.ambiguous.length>0&&<Badge tone="info">Уточнить: {offDraft.ambiguous.length}</Badge>}
        </div>
        {offWarnings.map(warning=><p className={styles.note} key={warning}>{warning}</p>)}
      </div>}
      {provenance.source==='label'&&<div className={styles.sourceCompact}><Badge>Источник: этикетка товара</Badge></div>}
      <div className={styles.labelAction}><Button data-open-label variant="tonal" icon="camera" disabled={busy} onClick={()=>setLabelOpen(true)}>Распознать фото этикетки</Button>
        <InfoBadgePopover variant="question" label="Заполнение по этикетке">Этикетка заполнит только пустые поля. При расхождениях оставим текущие значения, можно явно выбрать предложенные.</InfoBadgePopover>
      </div>
      {lastLabel&&<ExpansionItem heading={<>Распознанный текст (для проверки, не сохраняется)</>}><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{[lastLabel.rawFront,lastLabel.rawBack].filter(Boolean).join('\n')}</pre></ExpansionItem>}
      {(['label','off'] as const).map(source=>{
        const options=conflicts.filter(item=>(item.source??'label')===source)
        if(!options.length)return null
        const title=source==='off'?'Расхождения с Open Food Facts':'Расхождения с этикеткой'
        return <section key={source} aria-label={title} className={styles.sourceNotice}>
          <h4>{title}</h4><p>Текущие значения сохранены. Примените предложенное значение только после проверки.</p>
          {options.map(conflict=><div key={conflict.field} className={styles.conflict}>
            <strong>{fieldLabels[conflict.field]}</strong><p>Текущее: {conflict.current}</p><p>{source==='off'?'Open Food Facts':'Этикетка'}: {conflict.proposed}</p>
            <div className={styles.actions}><Button variant="tonal" onClick={()=>applyConflict(conflict)}>{source==='off'?'Применить OFF: ':'Применить: '}{fieldLabels[conflict.field]}</Button><Button variant="secondary" onClick={()=>setConflicts(previous=>previous.filter(item=>item!==conflict))}>Оставить: {fieldLabels[conflict.field]}</Button></div>
          </div>)}
        </section>
      })}
      {photoNote&&<p className={styles.note}>{photoNote}</p>}
      <SearchSelect label="Ингредиент" id={ingredientControlId} name="ingredientId" required
        value={ingredientId} disabled={Boolean(initial)} options={ingredientOptions(ingredients)}
        placeholder="Выберите ингредиент" error={validationError==='Выберите ингредиент.'?validationError:undefined}
        createLabel="Создать ингредиент" onCreate={!initial&&allowIngredientCreate?trigger=>{ingredientCreateTrigger.current=trigger;setIngredientOpen(true)}:undefined}
        onChange={nextId=>selectIngredient(nextId,ingredients.find(item=>item.id===nextId))} />
      <div className={styles.grid}>
        <FloatingLabel caption={<><RequiredText>Название</RequiredText></>}><input name="name" aria-label="Название" aria-describedby={describeSource('name')} value={values.name} onChange={event=>update('name',event.target.value,'name')} required />{sourceHint('name')}</FloatingLabel>
        <FreeTextAutocomplete label="Бренд" name="brand" describedBy={describeSource('brand')} value={values.brand} options={brands}
          onChange={brand=>update('brand',brand,'brand')} hint={sourceHint('brand')} disabled={busy}/>
        <div className={styles.sourceNotice} role="group" aria-label="Штрихкод GTIN (необязательно)">
          <span>Штрихкод{values.gtin?' · '+displayGTIN(values.gtin):' не указан'}</span>
          <input type="hidden" name="gtin" value={values.gtin}/>
          <div className={styles.actions}>
            <Button data-scan-gtin icon="scanner" variant="tonal" disabled={busy} onClick={()=>setBarcodeOpen(true)}>{values.gtin?'Сканировать заново':'Сканировать штрихкод'}</Button>
            {values.gtin&&<Button variant="text" onClick={()=>update('gtin','')}>Удалить штрихкод</Button>}
          </div>
        </div>
        {!initial&&!offDraft&&lookupLocal&&<ProductOffLookup key={values.gtin} barcode={values.gtin} lookupLocal={lookupLocal} disabled={busy} active={!labelOpen}
          onApply={acceptOffDraft} onInvalidBarcode={()=>scanTrigger()?.focus()} />}
        {offGtinMismatch&&<div className={styles.sourceNotice} style={{gridColumn:'1 / -1'}}>
          <p id={gtinWarningId}>Новый GTIN отличается от исходного кода Open Food Facts ({provenance.sourceId}). {offPhoto?'Выбранное фото относится к исходной карточке. ':''}Проверьте оставшиеся данные Open Food Facts по упаковке. Исторический источник этих данных сохранится.</p>
          <label className={styles.check}><input ref={gtinConfirmation} type="checkbox" name="gtinConfirmation" required checked={gtinConfirmed}
            aria-describedby={gtinWarningId} onChange={event=>setGtinConfirmed(event.target.checked)}/><RequiredText>Я проверил товар и подтверждаю новый GTIN для оставшихся данных OFF.</RequiredText></label>
        </div>}
        <FloatingLabel caption={<><RequiredText>Режим покупки</RequiredText></>}><select required value={mode} onChange={event=>{setMode(event.target.value as Product['purchaseMode']);setConflicts(old=>old.filter(item=>item.field!=='package'&&item.source!=='off'))}}><option value="packaged">Упаковка</option><option value="loose">На развес / поштучно</option></select></FloatingLabel>
        {mode==='packaged'?<><FloatingLabel caption={<><RequiredText>Размер упаковки</RequiredText></>}><input name="qty" aria-label="Размер упаковки" aria-describedby={describeSource('package')} type="number" min="0.001" step="0.001" required value={values.qty} onChange={event=>update('qty',event.target.value,'package')} />{sourceHint('package')}</FloatingLabel>
          <FloatingLabel caption={<><RequiredText>Единица фасовки</RequiredText></>}><select name="unit" required data-draft-value={values.unit} value={shownPackageUnit} onChange={event=>update('unit',event.target.value as BaseUnit,'package')}><UnitOptions/></select></FloatingLabel></>:
          <FloatingLabel caption={<>Шаг покупки, {ingredient?unitLabels[ingredient.baseUnit]:''} (необязательно)</>}><input name="step" type="number" min="0.001" step="0.001" value={values.step} onChange={event=>update('step',event.target.value)} /></FloatingLabel>}
        <FloatingLabel caption={<>Расчётный срок хранения, дней</>}><input name="shelfLife" type="number" step="1" min="0" value={values.shelfLife} onChange={event=>update('shelfLife',event.target.value)} /></FloatingLabel>
      </div>
      <FloatingLabel caption={<>Состав</>}><textarea name="composition" aria-label="Состав" aria-describedby={describeSource('composition')} value={values.composition} onChange={event=>update('composition',event.target.value,'composition')}/>{sourceHint('composition')}</FloatingLabel>
      {offDraft&&<OffPhotoImport diagnosticTrace={diagnosticTrace} draft={offDraft} selected={offPhoto} manualPhotoChosen={manualPhotoChosen} disabled={busy} active={!labelOpen}
        onSelect={photo=>{setOffPhoto(photo);setGtinConfirmed(false);if(photo){setLabelPhoto(undefined);setPendingLabelPhoto(undefined);setPhotoNote('')}}}/>}
      {pendingLabelPhoto&&<section className={styles.sourceNotice} aria-label="Выбор фотографии">
        <p>Фото OFF уже выбрано. Фото этикетки не заменит его без вашего решения.</p>
        <div className={styles.actions}><Button variant="tonal" disabled={busy} onClick={()=>{
          setLabelPhoto(pendingLabelPhoto);setPendingLabelPhoto(undefined);setOffPhoto(undefined);setGtinConfirmed(false);setPhotoNote('Выбрано фото этикетки.')
        }}>Использовать фото этикетки вместо OFF</Button><Button variant="secondary" onClick={()=>{setPendingLabelPhoto(undefined);setPhotoNote('Сохранён выбор фото Open Food Facts.')}}>Оставить фото OFF</Button></div>
      </section>}
      <label>Фото этикетки (до 10 МБ) <input name="photo" type="file" accept="image/jpeg,image/png,image/webp"
        onChange={event=>{
          const chosen=Boolean(event.currentTarget.files?.length)
          setManualPhotoChosen(chosen)
          if(chosen){setPendingLabelPhoto(undefined);if(offPhoto){setOffPhoto(undefined);setGtinConfirmed(false);setPhotoNote('Ваше фото заменит фото Open Food Facts.')}}
        }}/></label>
      {manualPhotoChosen&&<Button variant="secondary" disabled={busy} onClick={()=>{
        const file=formRef.current?.querySelector<HTMLInputElement>('input[name=photo]')
        if(file)file.value=''
        setManualPhotoChosen(false);setPhotoNote('')
      }}>Убрать выбранное фото</Button>}
      {labelPhoto&&<label className={styles.check}><input type="checkbox" name="removeLabelPhoto"/><span>Не сохранять выбранное фото этикетки</span></label>}
      {initial?.photoId&&<label className={styles.check}><input type="checkbox" name="removePhoto"/><span>Убрать сохранённое фото</span></label>}
      {unconfirmedNutrition&&<section className={styles.sourceNotice} aria-label="КБЖУ OFF без подтверждённой базы">
        <h4>КБЖУ · база не подтверждена</h4>
        <p>Open Food Facts вернул числа без надёжной базы. Сверьте их с этикеткой и выберите, на 100 г или 100 мл они указаны. Пока вы не подтвердите перенос, эти числа не попадут в КБЖУ товара.</p>
        <dl className={styles.nutrientGrid}>{productNutrientKeys.map(key=><div key={key}><dt>{nutrientLabels[key]}</dt><dd>{unconfirmedNutrition[key]===null?'Неизвестно':unconfirmedNutrition[key].toLocaleString('ru-RU')}</dd></div>)}</dl>
        <div className={styles.actions}><SegmentedControl label="Подтверждённая база OFF" value={offBasis} onChange={setOffBasis} options={[{value:'per100g',label:'На 100 г'},{value:'per100ml',label:'На 100 мл'}]}/>
        </div>
        {needsBasisReplacement?<p>Текущие КБЖУ используют другую базу ({values.basis==='per100g'?'100 г':'100 мл'}). Смешивать их нельзя. Можно оставить текущие значения или явно заменить весь набор; неизвестные числа останутся пустыми.</p>:
          <p>Уже заполненные значения останутся без изменения; перенесём только известные числа в пустые поля.</p>}
        <div className={styles.actions}>
          {needsBasisReplacement?<Button variant="tonal" disabled={busy} onClick={()=>applyOffNutrition(true)}>Подтвердить базу и заменить КБЖУ</Button>:
            <Button variant="tonal" icon="check" disabled={busy||!offBasis} onClick={()=>applyOffNutrition()}>Подтвердить базу и перенести КБЖУ OFF</Button>}
          <Button variant="secondary" disabled={busy} onClick={()=>setUnconfirmedDismissed(true)}>Не переносить КБЖУ OFF</Button>
        </div>
      </section>}
      <fieldset><legend>КБЖУ (неизвестное оставьте пустым)</legend>
        {inheritedFields.size>0&&<p className={styles.note}>По ингредиенту — справочная оценка, не данные упаковки. При смене ингредиента обновятся только эти подсказки; ручные значения останутся.</p>}
        <FloatingLabel caption={<>На</>}><select name="basis" aria-label="На" aria-describedby={describeSource('basis')} data-draft-value={values.basis} value={shownNutrition.basis} onChange={event=>update('basis',event.target.value as Nutrition['basis'],'basis')}><option value="per100g">100 г</option><option value="per100ml">100 мл</option></select>{sourceHint('basis')}</FloatingLabel>
        {basisHint&&<p className={styles.note}>{basisHint}</p>}
        <div className={styles.grid}>{productNutrientKeys.map(key=><FloatingLabel key={key} caption={<>{nutrientLabels[key]}</>}><input name={key} aria-label={nutrientLabels[key]} aria-describedby={describeSource(key)} type="number" step="any" min="0" data-draft-value={values[key]} value={shownNutrition.inherited[key]??values[key]} onChange={event=>update(key,event.target.value,key)}/>{sourceHint(key)}</FloatingLabel>)}</div>
      </fieldset>
      <div className={styles.actions}><Button type="submit" icon="check" disabled={busy}>{busy?'Сохранение…':'Сохранить'}</Button><Button variant="secondary" disabled={busy} onClick={cancel}>Отмена</Button></div>
    </form>
    {ingredientOpen&&<IngredientFormDialog repository={repository} returnFocusRef={ingredientCreateTrigger}
      onSaved={ingredient=>{setCreatedIngredient(ingredient);selectIngredient(ingredient.id,ingredient);setIngredientOpen(false)}} cancel={()=>setIngredientOpen(false)}/>}
    {barcodeOpen&&createPortal(<ScannerDialog diagnosticTrace={diagnosticTrace} lookup={async()=>undefined} onSelect={()=>{}} onBarcode={gtin=>{update('gtin',gtin);closeBarcode()}} onClose={closeBarcode}/>,document.body)}
    {labelOpen&&<Suspense fallback={<p role="status">Открываем распознавание этикетки…</p>}>
      <LabelOcrDialog diagnosticTrace={diagnosticTrace} onApply={applyLabel} onCancel={()=>setLabelOpen(false)} onDraftChange={onLabelDraftChange}
        requireNet={mode==='packaged'} existing={values}/>
    </Suspense>}
  </>
}

/** Single product editor for catalogue, recipe and planning creation. */
export function ProductFormDialog({title,portal=false,returnFocusRef,fallbackFocusRef,...props}:ProductFormProps&{
  title:string;portal?:boolean;returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}) {
  const [labelOpen,setLabelOpen]=useState(Boolean(props.startWithLabel))
  const labelDirty=useRef(false)
  const [focusSelector,setFocusSelector]=useState<string>()
  function changeLabel(open:boolean){labelDirty.current=false;setLabelOpen(open);setFocusSelector(open?'header h2':'[data-open-label]')}
  return <EntityDialogShell title={title} portal={portal} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    initialFocusSelector={!props.startWithLabel&&props.initial?'input[name=name]':'header h2'}
    focusSelector={focusSelector} closeLabel={labelOpen?'Закрыть распознавание':'Закрыть карточку товара'}
    dirtyOnClose={dialog=>labelOpen?labelDirty.current||Boolean(dialog.querySelector('[data-ocr-draft][data-draft-dirty="true"]')):!props.initial&&(props.initialLabel||props.initialOffDraft)?true:undefined}
    beforeClose={()=>{if(labelOpen){changeLabel(false);return false}return true}} onCancel={props.cancel}>
    {close=><div className={styles.dialogBody}><ProductForm {...props} hideTitle controlledLabelOpen={labelOpen} onLabelOpenChange={changeLabel} onLabelDraftChange={dirty=>{labelDirty.current=dirty}} cancel={close}/></div>}
  </EntityDialogShell>
}

const sourceFieldsText=(fields:readonly ProductField[])=>fields.map(field=>fieldLabels[field]).join(' · ')

function OffAttribution({provenance,compact=false,fields=[]}:{provenance:Provenance;compact?:boolean;fields?:readonly ProductField[]}){
  const link=safeOffProductLink(provenance.sourceUrl)
  const title=link?<a href={link} target="_blank" rel="noopener noreferrer">Open Food Facts</a>:'Open Food Facts'
  const date=formatSourceDate(provenance.retrievedAt)
  const metadata=(provenance.sourceId||date||provenance.license)?<p className={styles.sourceMetadata}>{provenance.sourceId&&<>Код: {provenance.sourceId}</>}
    {date&&<>{provenance.sourceId?' · ':''}Дата: <time dateTime={provenance.retrievedAt}>{date}</time></>}
    {provenance.license&&<>{provenance.sourceId||date?' · ':''}Лицензия: {provenance.license}</>}</p>:null
  if(compact)return <div className={styles.originGroup}><dt>{title}</dt><dd>
    {fields.length>0?<p>{sourceFieldsText(fields)}</p>:<p>Исходная карточка</p>}
    {metadata}
  </dd></div>
  return <div className={styles.sourceCompact}><Badge>Источник: {title}</Badge><InfoBadgePopover variant="question" label="Источник карточки">{metadata}
    <p>Отдельные поля могли быть уточнены по этикетке или вручную.</p></InfoBadgePopover></div>
}

function ProductOrigins({product}:{product:Product}) {
  const grouped=groupFieldSources(product.fieldSources)
  return <dl className={styles.fieldOrigins} aria-label="Источники полей">
    {product.source==='off'&&<OffAttribution provenance={product} fields={grouped.off} compact/>}
    {(grouped.label.length>0||product.source==='label')&&<div className={styles.originGroup}><dt>Этикетка</dt><dd>{grouped.label.length?sourceFieldsText(grouped.label):'Исходная карточка'}</dd></div>}
    {(grouped.manual.length>0||product.source==='manual')&&<div className={styles.originGroup}><dt>Вручную</dt><dd>{grouped.manual.length?sourceFieldsText(grouped.manual):'Исходная карточка'}</dd></div>}
    {product.source==='seed'&&<div className={styles.originGroup}><dt>Справочные данные</dt><dd>Исходная карточка</dd></div>}
  </dl>
}

function ProductThumbnail({photoId,repository}:{photoId?:string;repository:CatalogueRepository}) {
  const photo=useLiveQuery(()=>photoId?repository.getPhoto(photoId):Promise.resolve(undefined),[repository,photoId])
  const image=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    if(!photo||!image.current)return
    const target=image.current;const url=URL.createObjectURL(photo.blob);target.src=url
    return ()=>{target.removeAttribute('src');URL.revokeObjectURL(url)}
  },[photo])
  return <div className={styles.thumbnail}>{photo?<img ref={image} alt="Фото товара"/>:<Icon name="products" size={25}/>}</div>
}
function ProductPhotoCredit({photoId,repository}:{photoId?:string;repository:CatalogueRepository}) {
  const photo=useLiveQuery(()=>photoId?repository.getPhoto(photoId):Promise.resolve(undefined),[repository,photoId])
  return photo?.source==='off'?<OffPhotoCredit photo={photo}/>:null
}
function NutritionDetails({nutrition,product,inherited=[],alternate,ingredient}:{nutrition?:Nutrition;product:Product;inherited?:readonly NutrientKey[];alternate?:Nutrition;ingredient?:Ingredient}) {
  return <ExpansionItem className={styles.detail+' '+styles.ingredientDetail} heading={<>КБЖУ и источники</>}>
    <div className={styles.ingredientDetailBody}>
      {nutrition&&<NutritionMetrics nutrition={nutrition} inherited={inherited}/>}
      {alternate&&<><p>По ингредиенту (другая база, справочная оценка):</p><NutritionMetrics nutrition={alternate} inherited={nutrientKeys.filter(key=>alternate[key]!==null)}/></>}
      {(inherited.length>0||alternate)&&ingredient&&<IngredientSource ingredient={ingredient}/>}
      <ProductOrigins product={product}/>
    </div>
  </ExpansionItem>
}
/** The header owns completeness in both disclosure states. A product estimate
 * is a separate provenance warning, not another completeness status. */
function NutritionBadge({nutrition,estimated=false}:{nutrition?:Nutrition;estimated?:boolean}) {
  const count=nutrition?nutrientKeys.filter(key=>nutrition[key]!==null).length:0
  return <Badge tone={count===4&&!estimated?'success':'info'}>{count?'КБЖУ: '+count+'/4':'КБЖУ неизвестны'}</Badge>
}

const ingredientMetricLabels = {kcal:'ккал',proteinG:'белки',fatG:'жиры',carbsG:'углеводы'} as const

/** A stored URL is not proof of USDA attribution; only the genuine seed URL
 * receives that label. Never turn an imported executable URL into a link. */
function IngredientSource({ingredient}:{ingredient:Ingredient}) {
  const {source,sourceId,sourceUrl}=ingredient
  let link:URL|undefined
  try {
    const url=new URL(sourceUrl??'')
    if(url.protocol==='https:'&&!url.username&&!url.password)link=url
  }catch{/* retain plain source attribution */}
  // Starter-recipe ingredient sourceId identifies the template definition,
  // not the FDC record. Read the display ID from the verified official URL.
  const fdcId=source==='seed'&&link?.origin==='https://fdc.nal.usda.gov'?
    /^\/food-details\/(\d+)\/nutrients$/.exec(link.pathname)?.[1]:undefined
  const uniTools=source==='seed'&&link?.origin==='https://theunitools.com'&&link.pathname==='/en/data'
  const label=fdcId?'Справочные данные USDA':uniTools?'Справочные данные UniTools':{
    seed:'Справочные данные',manual:'Вручную',label:'Этикетка',off:'Open Food Facts',
  }[source]
  const displayId=fdcId??sourceId
  const title=label+(displayId?' ('+displayId+')':'')
  return <p className={styles.ingredientSource}>{link?<a href={link.href} target="_blank" rel="noopener noreferrer"><span>{title}</span><Icon name="external-link" size={20}/></a>:title}</p>
}

function NutritionMetrics({nutrition,inherited=[]}:{nutrition:Nutrition;inherited?:readonly NutrientKey[]}) {
  const metrics=nutrientKeys.map(key=>({
    key,
    value:nutrition[key]===null?null:nutrition[key].toLocaleString('ru-RU',{maximumFractionDigits:2})+(key==='kcal'?'':'\u00a0г'),
  }))
  const count=metrics.filter(metric=>metric.value!==null).length
  const extendedMetrics=count!==4||metrics.some(metric=>metric.value!==null&&metric.value.length>7)
  return <>
    <p>На {nutrition.basis==='per100ml'?'100 мл':'100 г'}</p>
    <dl className={styles.ingredientMetrics+(extendedMetrics?' '+styles.ingredientMetricsExtended:'')} aria-label={nutrition.basis==='per100ml'?'КБЖУ на 100 мл':'КБЖУ на 100 г'}>
      {metrics.map(({key,value})=><div key={key}>
        <dt>{ingredientMetricLabels[key]}</dt>
        <dd className={value===null?styles.unknownMetric:undefined}>{value!==null&&inherited.includes(key)&&<span className={styles.metricEstimate}>≈{'\u00a0'}</span>}{value??'Нет данных'}</dd>
      </div>)}
    </dl>
  </>
}

function IngredientCard({ingredient,actions}:{ingredient:Ingredient;actions:ReactNode}) {
  const nutrition=ingredient.defaultNutrition
  return <li className={styles.ingredientCard}>
    <div className={styles.rowIdentity}>
      <div className={styles.thumbnail} data-testid="ingredient-category-icon"><Icon name="brand" size={25}/></div>
      <div className={styles.rowText}>
        <h4>{ingredient.name}</h4>
        <p>{ingredient.category||'Ингредиент'}{'\u00a0·\u00a0'}{unitLabels[ingredient.baseUnit]}</p>
        <div className={styles.badges}><NutritionBadge nutrition={nutrition}/></div>
      </div>
    </div>
    <div className={styles.ingredientActions}>{actions}</div>
    <ExpansionItem className={styles.detail+' '+styles.ingredientDetail} heading={<>КБЖУ и источники</>}>
      <div className={styles.ingredientDetailBody}>
        {nutrition&&<NutritionMetrics nutrition={nutrition}/>}
        <IngredientSource ingredient={ingredient}/>
        {ingredient.aliases.length>0&&<p>Синонимы: {ingredient.aliases.join(', ')}</p>}
      </div>
    </ExpansionItem>
  </li>
}

type FormState = { kind: 'ingredient'; initial?: Ingredient; copy?: IngredientCopyDraft } | { kind: 'product'; initial?: Product; initialGtin?: string; initialLabel?: LabelReviewDraft; initialOffDraft?:OffDraft; startWithLabel?:boolean; offerHistory?:boolean } | null

export function CatalogueScreen({ repository = catalogue }: { repository?: CatalogueRepository }) {
  const ingredients = useLiveQuery(() => repository.ingredients(), [repository])
  const products = useLiveQuery(() => repository.products(), [repository])
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'ingredient' | 'product'>('ingredient')
  const contentView=useDeferredValue(view)
  const viewPending=contentView!==view
  const [form, setForm] = useState<FormState>(null)
  const [historyOffer,setHistoryOffer]=useState<{repository:PlanningRepository;productId:string;title:string;rows:ProductNutritionCorrectionRow[]}|null>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [labelOpen, setLabelOpen] = useState(false)
  const labelDirty=useRef(false)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [actionCount,setActionCount] = useState(0)
  const [favoriteChoices,setFavoriteChoices]=useState<Record<string,{value:string|undefined;settled:boolean}>>({})
  const favoriteGeneration=useRef(new Map<string,number>()),favoriteQueues=useRef(new Map<string,Promise<void>>()),favoriteConfirmed=useRef(new Map<string,string|undefined>())
  const [remove, setRemove] = useState<{ kind: 'ingredient' | 'product'; id: string; name: string } | null>(null)
  const [removeBusy,setRemoveBusy]=useState(false)
  const [removeError,setRemoveError]=useState('')
  const confirm=useRef<HTMLDialogElement>(null)
  const deleteTrigger=useRef<HTMLButtonElement|null>(null)
  const ingredientTrigger=useRef<HTMLButtonElement|null>(null)
  const productTrigger=useRef<HTMLButtonElement|null>(null)
  const catalogueSearch=useRef<HTMLInputElement>(null)
  const {notify,notifyError,claimError}=useReportNotify()
  useEffect(()=>{
    const dialog=confirm.current
    if(remove&&dialog&&!dialog.open){dialog.showModal();dialog.querySelector<HTMLButtonElement>('[data-safe-cancel]')?.focus()}
  },[remove])
  function cancelDelete(){
    confirm.current?.close()
    setRemove(null)
    deleteTrigger.current?.focus()
  }
  async function confirmDelete(){
    if(!remove||removeBusy)return
    setRemoveBusy(true);setRemoveError('')
    try{
      await trackAppOperation(()=>remove.kind==='ingredient'?repository.deleteIngredient(remove.id):repository.deleteProduct(remove.id))
      confirm.current?.close();setRemove(null);requestAnimationFrame(()=>catalogueSearch.current?.focus());notify('Запись удалена.')
    }catch(e){const message=e instanceof Error?e.message:'Не удалось удалить запись.';setRemoveError(message);notifyError(message,e)}
    finally{setRemoveBusy(false)}
  }
  useEffect(() => {
    let stopped = false
    repository.initialize().then(() => { if (!stopped) setReady(true) })
      .catch(e => { if (!stopped) setError(e instanceof Error ? e.message : 'Не удалось открыть каталог.') })
    return () => { stopped = true }
  }, [repository])
  // A preferred product is a reversible visual choice, not a purchase. Keep
  // per-ingredient requested selection separate from confirmed Dexie data.
  const settledFavorites=Object.keys(favoriteChoices).filter(id=>favoriteChoices[id]?.settled&&ingredients?.some(i=>i.id===id&&i.preferredProductId===favoriteChoices[id]?.value))
  if(settledFavorites.length)setFavoriteChoices(previous=>Object.fromEntries(Object.entries(previous).filter(([id])=>!settledFavorites.includes(id))))
  const chooseFavorite=useCallback((ingredientId:string,value:string|undefined,known:string|undefined,hasPending:boolean)=>{
    if(!hasPending)favoriteConfirmed.current.set(ingredientId,known)
    const version=(favoriteGeneration.current.get(ingredientId)??0)+1
    favoriteGeneration.current.set(ingredientId,version)
    setFavoriteChoices(old=>({...old,[ingredientId]:{value,settled:false}}))
    const previous=favoriteQueues.current.get(ingredientId)??Promise.resolve()
    const work=previous.then(async()=>{
      if(favoriteGeneration.current.get(ingredientId)!==version)return
      setActionCount(count=>count+1)
      try{
        await trackAppOperation(()=>repository.setPreferredProduct(ingredientId,value))
        favoriteConfirmed.current.set(ingredientId,value)
        if(favoriteGeneration.current.get(ingredientId)===version){
          setFavoriteChoices(old=>({...old,[ingredientId]:{value,settled:true}}))
          notify(value?'Предпочтительный товар выбран.':'Предпочтение снято.')
        }
      }catch(cause){
        if(favoriteGeneration.current.get(ingredientId)===version){
          const confirmed=favoriteConfirmed.current.get(ingredientId)
          setFavoriteChoices(old=>({...old,[ingredientId]:{value:confirmed,settled:true}}))
          notifyError(cause instanceof Error?cause.message:'Не удалось изменить предпочтение.',cause)
        }else claimError(cause)
      }finally{setActionCount(count=>count-1)}
    })
    favoriteQueues.current.set(ingredientId,work)
  },[repository,notify,notifyError,claimError])
  const visibleIngredients = useMemo(()=>searchIngredients(ingredients ?? [], query),[ingredients,query])
  const visibleProducts = useMemo(()=>searchProducts(products ?? [], ingredients ?? [], query),[products,ingredients,query])
  // Keep the previous list's identity during the urgent selection render. React
  // builds the next card tree at deferred priority; the old list is hidden/inert.
  const list=useMemo(()=>!ready || !ingredients || !products ? <p role="status">{error ? 'Каталог недоступен.' : 'Загрузка каталога…'}</p> :
      <>
        {contentView === 'ingredient' ? <>
        {!visibleIngredients.length && <p>Нет совпадений.</p>}
        <ul className={styles.list} aria-label="Ингредиенты">{visibleIngredients.map(item => <IngredientCard key={item.id} ingredient={item} actions={<ActionMenu cardTrigger label={'Действия ингредиента '+item.name} disabled={Boolean(form)||labelOpen||scannerOpen} actions={[
          {icon:'edit',label:'Изменить',onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient',initial:item})}},
          {icon:'copy',label:'Копировать',onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient',copy:ingredientCopyDraft(item,ingredients)})}},
          {icon:'delete',label:'Удалить',danger:true,onSelect:trigger=>{deleteTrigger.current=trigger;setRemoveError('');setRemove({kind:'ingredient',id:item.id,name:item.name})}},
        ]}/>}/>)}</ul>
        </> : <>
        {!visibleProducts.length && <p>Добавьте свою первую товарную карточку.</p>}
        <ul className={styles.list} aria-label="Товары">{visibleProducts.map(item => {
          const ingredient = ingredients.find(candidate => candidate.id === item.ingredientId)
          const favoriteChoice=favoriteChoices[item.ingredientId]
          const preferred = (favoriteChoice?favoriteChoice.value:ingredient?.preferredProductId) === item.id
          const displayNutrition=productNutritionDisplay(item.nutrition,ingredient?.defaultNutrition)
          return <li className={styles.productCard} key={item.id}>
            <div className={styles.productHeading}>
              <ProductThumbnail photoId={item.photoId} repository={repository}/>
              <h4>{item.brand ? item.brand + ' · ' : ''}{item.name}</h4>
              <div className={styles.productHeadingActions}>
                <IconButton density="card" icon="favorite" label={preferred?'Любимый ★':'Любимый ☆'} aria-pressed={preferred}
                  className={styles.productFavorite} variant={preferred?'tonal':'text'}
                  disabled={Boolean(form)||labelOpen||scannerOpen}
                  onClick={() => chooseFavorite(item.ingredientId,preferred?undefined:item.id,ingredient?.preferredProductId,Boolean(favoriteChoice))}/>
                <ActionMenu cardTrigger label={'Действия товара '+item.name} disabled={Boolean(form)||labelOpen||scannerOpen} actions={[
                  {icon:'edit',label:'Изменить',onSelect:trigger=>{productTrigger.current=trigger;setForm({kind:'product',initial:item,offerHistory:true})}},
                  {icon:'delete',label:'Удалить',danger:true,onSelect:trigger=>{deleteTrigger.current=trigger;setRemoveError('');setRemove({kind:'product',id:item.id,name:item.name})}},
                ]}/>
              </div>
            </div>
            <div className={styles.productMeta}>
              {ingredient&&<div className={styles.badges}><Badge tone="success">Ингредиент: {ingredient.name}</Badge></div>}
              <p>{item.packageQty !== undefined ? item.packageQty / 1000 + ' ' + unitLabels[item.packageUnit] : 'На развес / поштучно'}</p>
              {item.gtin14 && <small>GTIN: {displayGTIN(item.gtin14)}</small>}
              <ProductPhotoCredit photoId={item.photoId} repository={repository}/>
              <div className={styles.badges}>
                <NutritionBadge nutrition={displayNutrition.nutrition} estimated={displayNutrition.inherited.length>0||Boolean(displayNutrition.alternate)}/>
                {(displayNutrition.inherited.length>0||displayNutrition.alternate)&&<Badge tone="info">Оценка КБЖУ по ингредиенту</Badge>}
              </div>
            </div>
            <NutritionDetails {...displayNutrition} product={item} ingredient={ingredient}/>
          </li>
        })}</ul></>}
      </>,[ready,ingredients,products,error,contentView,visibleIngredients,visibleProducts,form,labelOpen,scannerOpen,repository,chooseFavorite,favoriteChoices])
  return <section className={styles.screen} aria-label="Каталог продуктов" aria-busy={actionCount>0}>
    <div className={styles.catalogIntro} data-testid="catalogue-header">
      <div className={styles.introHeading}><h2>Ваш каталог</h2><InfoBadgePopover variant="question" label="Ингредиенты и товары">Ингредиенты нужны для рецептов, товары — конкретные упаковки. Справочные КБЖУ USDA на 100 г могут отличаться от этикетки. Неизвестные значения можно оставить пустыми.</InfoBadgePopover></div>
      <SearchField label="Поиск в каталоге" hint="По названию, синониму, бренду или GTIN" value={query} onChange={setQuery} inputRef={catalogueSearch}/>
      <SegmentedControl label="Вид каталога" testId="tour-products-tabs" value={view} onChange={setView} options={[{value:'ingredient',label:'Ингредиенты ('+(ingredients?visibleIngredients.length:'—')+')'},{value:'product',label:'Товары ('+(products?visibleProducts.length:'—')+')'}]}/>
      <div className={styles.toolbarActions} data-testid="catalogue-actions">
        <ActionMenu label="Добавить" textTrigger={{icon:'add',testId:'tour-products-add'}} disabled={!ready||!ingredients||!products||Boolean(form)||labelOpen||scannerOpen} actions={[
          {icon:'brand',label:'Добавить ингредиент',onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient'})}},
          {icon:'products',label:'Добавить товар',disabled:!ingredients,onSelect:trigger=>{productTrigger.current=trigger;setForm({kind:'product'})}},
        ]}/>
        <Button variant="outlined" icon="scanner" aria-label="Сканировать товар" disabled={!ready || !ingredients || Boolean(form) || labelOpen || scannerOpen} onClick={event=>{productTrigger.current=event.currentTarget;setScannerOpen(true)}}>Сканировать</Button>
        <Button variant="outlined" icon="camera" aria-label="Распознать фото этикетки" disabled={!ready || !ingredients || scannerOpen || Boolean(form) || labelOpen} onClick={event=>{productTrigger.current=event.currentTarget;setLabelOpen(true)}}>Этикетка</Button>
      </div>
    </div>
    {error && <p role={ready?undefined:"alert"} className={styles.error}>{error}</p>}
    {form?.kind === 'ingredient' && <IngredientFormDialog key={form.initial?.id ?? (form.copy ? 'copy' : 'new')} portal={false}
      repository={repository} returnFocusRef={ingredientTrigger} fallbackFocusRef={catalogueSearch} initial={form.initial} copy={form.copy}
      onSaved={()=>{setView('ingredient');setQuery('');setForm(null)}} cancel={()=>setForm(null)}/>}
    {form?.kind === 'product' && <ProductFormDialog repository={repository} key={form.initial?.id??'new-product'} title={form.initial?'Редактировать товар':'Новый товар'} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch} lookupLocal={gtin=>repository.findByBarcode(gtin)} initialGtin={form.initialGtin} initialLabel={form.initialLabel}
      initialOffDraft={form.initialOffDraft} startWithLabel={form.startWithLabel}
      {...(form.initial?{initial:form.initial}:{})} ingredients={ingredients??[]} save={async(draft,photo)=>{
        const saved=await repository.saveProduct(draft,photo)
        if(form.offerHistory&&form.initial){
          // A failed optional preview must never turn a committed product save into an error.
          try{
            const historyRepository=new PlanningRepository(repository.db),rows=await historyRepository.previewProductNutritionCorrections(saved.id)
            if(rows.length)setHistoryOffer({repository:historyRepository,productId:saved.id,title:saved.name,rows})
          }catch{/* the per-fact correction remains available in the diary */}
        }
        setView('product');setQuery('');setForm(null);notify('Товар сохранён.')
      }} cancel={()=>setForm(null)} />}
    {historyOffer&&!form&&<ProductHistoryCorrectionDialog repository={historyOffer.repository} productId={historyOffer.productId} title={historyOffer.title} initial={historyOffer.rows} onCancel={()=>setHistoryOffer(null)} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch}/>}
    {labelOpen && <EntityDialogShell title="Распознавание этикетки" portal={false} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch}
      dirtyOnClose={dialog=>labelDirty.current||Boolean(dialog.querySelector('[data-ocr-draft][data-draft-dirty="true"]'))} onCancel={()=>setLabelOpen(false)} closeLabel="Закрыть распознавание">
      <Suspense fallback={<p role="status">Открываем распознавание этикетки…</p>}>
        <LabelOcrDialog onApply={label=>{setLabelOpen(false);setForm({kind:'product',initialLabel:label})}} onCancel={()=>setLabelOpen(false)} onDraftChange={dirty=>{labelDirty.current=dirty}}/>
      </Suspense>
    </EntityDialogShell>}
    {scannerOpen && <ScannerDialog lookup={gtin => repository.findByBarcode(gtin)}
      onClose={()=>{setScannerOpen(false);requestAnimationFrame(()=>productTrigger.current?.focus())}}
      onSelect={product=>{setScannerOpen(false);setForm({kind:'product',initial:product})}}
      onCreate={(gtin,offDraft)=>{setScannerOpen(false);setForm({kind:'product',initialGtin:gtin,initialOffDraft:offDraft})}}
      onCreateManual={()=>{setScannerOpen(false);setForm({kind:'product'})}}
      onCreateLabel={(gtin,offDraft)=>{setScannerOpen(false);setForm({kind:'product',initialGtin:gtin,initialOffDraft:offDraft,startWithLabel:true})}}
      onSupplementLabel={product=>{setScannerOpen(false);setForm({kind:'product',initial:product,startWithLabel:true})}} />}
    {remove && <dialog ref={confirm} className={styles.deleteDialog} aria-label="Удаление записи" aria-busy={removeBusy} onCancel={event=>{event.preventDefault();if(!removeBusy)cancelDelete()}}>
      <h3>Удалить запись?</h3><p>«{remove.name}» будет удалена из каталога.</p>
      {removeError&&<p className={styles.error}>{removeError}</p>}
      <div className={styles.actions}><Button variant="danger" icon="delete" disabled={removeBusy} onClick={()=>void confirmDelete()}>Удалить</Button><Button data-safe-cancel variant="secondary" disabled={removeBusy} onClick={cancelDelete}>Отмена</Button></div>
    </dialog>}
    {viewPending&&<p role="status">Открываем выбранный раздел…</p>}
    <div className={styles.listContent} hidden={viewPending} inert={viewPending} aria-busy={viewPending}>{list}</div>
  </section>
}
