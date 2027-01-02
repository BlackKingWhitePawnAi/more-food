import {SectionSkeleton,useInitialSectionReady} from '../../ui/SectionSkeleton'
import {OriginalLanguageEditor,OriginalLanguageBadge,originalLanguageName,useOriginalTextLanguage,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {originalTextStorage} from '../../i18n/free-text/storage'
import {productPresentation} from '../../i18n/content/products'
import {catalogueFailureMessage,catalogueFailureField} from '../../i18n/catalogueFailure'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {useLocale} from '../../i18n/react'
import type {Translate} from '../../i18n/types'
import {message,messageIdentity,renderMessage,type MessageInput} from '../../i18n/message'
import {ingredientPresentation} from '../../i18n/content/ingredients'
import {SegmentedControl} from '../../ui/SegmentedControl'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import {ActionMenu} from '../../ui/ActionMenu'
import {SearchField} from '../../ui/SearchField'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { hasBusyAppOperation, trackAppOperation } from '../../app/updateGuard'
import { clearFieldError, focusField, markFieldError, refreshFieldError, validateRequiredFieldsMessage } from '../../ui/formValidation'
import { EntityDialogShell } from '../../ui/EntityDialogShell'
import { RequiredText } from '../../ui/RequiredText'
import { createPortal } from 'react-dom'
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { BaseUnit, Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft, ProductField, Provenance } from '../../domain/catalogue/types'
import { searchIngredients, searchProducts } from '../../domain/catalogue/search'
import {ingredientNutritionSuggestions,productNutritionDisplay,nutritionBasisHintCode} from '../../domain/catalogue/nutritionDefaults'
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
import { groupFieldSources } from './provenanceDisplay'
import { ProductOffLookup } from './ProductOffLookup'
import { initialProductState, mergeLabel, mergeOffDraft, renderConflictValue, applyUnconfirmedOffNutrition, safeOffProductLink, productNutrientKeys, type ProductValues, type ProductFieldSources, type LabelConflict } from './productDraftMerge'

const unitLabel=(t:Translate,unit:BaseUnit)=>t(`recipe.unit.${unit}`)
const LabelOcrDialog = lazy(() => import('../label-ocr/LabelOcrDialog').then(module => ({ default:module.LabelOcrDialog })))
const defaultNutrition: Nutrition = { basis: 'per100g', kcal: null, proteinG: null, fatG: null, carbsG: null }
const nutrientKeys=productNutrientKeys
const nutrientLabel=(t:Translate,key:NutrientKey)=>key==='kcal'?t('catalogue.metric.kcal'):t(`recipe.nutrition.${key}`)
const fieldLabel=(t:Translate,field:ProductField)=>field==='name'?t('catalogue.name'):field==='brand'?t('catalogue.brand'):field==='package'?t('catalogue.packageField'):field==='composition'?t('catalogue.composition'):field==='basis'?t('catalogue.basisField'):nutrientLabel(t,field)
const fieldSourceLabel=(t:Translate,source:'off'|'label'|'manual')=>source==='off'?'Open Food Facts':source==='label'?t('catalogue.label'):t('catalogue.manualField')

function value(form: FormData, name: string): string {
  return String(form.get(name) ?? '').trim()
}
function numeric(form: FormData, name: string,t:Translate): number | undefined {
  const raw = value(form, name)
  if (!raw) return undefined
  const parsed = Number(raw.replace(',', '.'))
  if (!Number.isFinite(parsed)) throw new CatalogueError(t('catalogue.invalidNumber'),'numeric',name)
  return parsed
}
function nutritionFromForm(form: FormData,t:Translate): Nutrition | undefined {
  const nutrition: Nutrition = {
    basis: value(form, 'basis') === 'per100ml' ? 'per100ml' : 'per100g',
    kcal: numeric(form, 'kcal',t) ?? null, proteinG: numeric(form, 'proteinG',t) ?? null,
    fatG: numeric(form, 'fatG',t) ?? null, carbsG: numeric(form, 'carbsG',t) ?? null,
  }
  return nutrientKeys.some(key => nutrition[key] !== null) ? nutrition : undefined
}
const fieldNames:Record<string,string> = {
  name:'название',ingredientId:'ингредиент',qty:'размер упаковки',unit:'единицу',
  density:'плотность',weight:'вес штуки',step:'шаг покупки',shelfLife:'срок хранения',
  kcal:'калорийность',proteinG:'белки',fatG:'жиры',carbsG:'углеводы',
  gtinConfirmation:'новый GTIN для данных из Open Food Facts',
}
function highlightCatalogueError(form:HTMLFormElement,message:MessageInput,error?:unknown) {
  const targetName=catalogueFailureField(error)
  const target=targetName==='gtin'?form.querySelector('[data-scan-gtin]'):targetName?form.elements.namedItem(targetName):undefined
  if(target instanceof HTMLElement&&!target.matches(':disabled'))markFieldError(form,target,message)
}
function refreshCatalogueError(form:HTMLFormElement,target:EventTarget) {
  if(target instanceof HTMLElement)queueMicrotask(()=>{if(form.contains(target))refreshFieldError(form,target,fieldNames)})
}

function NutritionFields({ nutrition = defaultNutrition }: { nutrition?: Nutrition }) {
  const {t}=useLocale()
  return <fieldset><legend>{t('catalogue.nutritionLegend')}</legend>
    <FloatingLabel caption={<>{t('catalogue.basis')}</>}><select data-testid="catalogue.ingredient.basis" name="basis" defaultValue={nutrition.basis}>
      <option value="per100g">{t('catalogue.per100g')}</option><option value="per100ml">{t('catalogue.per100ml')}</option>
    </select></FloatingLabel>
    <div className={styles.grid}>{nutrientKeys.map(key => <FloatingLabel key={key} caption={<>{nutrientLabel(t,key)}</>}><input data-testid="catalogue.ingredient.nutrient" data-inspector-variant={key} name={key} type="number" step="any" min="0" defaultValue={nutrition[key] ?? ''} />
    </FloatingLabel>)}</div>
  </fieldset>
}

function UnitOptions() {
  const {t}=useLocale()
  return <>{(['g','ml','pcs'] as const).map(id => <option value={id} key={id}>{unitLabel(t,id)}</option>)}</>
}
function IngredientForm({ initial, copy, save, cancel, hideTitle=false }: {
  initial?: Ingredient; copy?: IngredientCopyDraft; hideTitle?:boolean; save: (draft: IngredientDraft) => Promise<void>; cancel: () => void
}) {
  const {t}=useLocale()
  const defaults = initial ?? copy
  const [originalName,setOriginalName]=useState(defaults?.name??'')
  const sourceLanguage=useOriginalTextLanguages({kind:'ingredient',initialId:initial?.id,initialText:{name:initial?.name}})
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => { if (copy) nameInput.current?.focus() }, [copy])
  const saving=useRef(false)
  const [busy, setBusy] = useState(false)
  const {notify,notifyError}=useReportNotify()
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();event.stopPropagation()
    if (saving.current) return
    const form=event.currentTarget
    const invalid=validateRequiredFieldsMessage(form,{names:fieldNames,labelKeys:{name:'catalogue.name',unit:'catalogue.baseUnit',density:'catalogue.density',weight:'catalogue.pieceWeight'}})
    if(invalid){notify(invalid,'error');return}
    saving.current=true
    setBusy(true)
    try {
      const data = new FormData(form)
      const nutrition = nutritionFromForm(data,t) ?? (copy?.defaultNutrition ? { ...defaultNutrition, basis: value(data, 'basis') === 'per100ml' ? 'per100ml' : 'per100g' } : undefined)
      const density = numeric(data, 'density',t)
      const weight = numeric(data, 'weight',t)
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
      await trackAppOperation(async()=>{
        await save(draft)
        if(!await sourceLanguage.save(draft.id,{name:draft.name}))notify(message('sourceLanguage.saveFailed'),'error')
      })
    } catch (e) { const errorMessage=catalogueFailureMessage(e)??message('catalogue.ingredientSaveError');highlightCatalogueError(form,errorMessage,e);notifyError(errorMessage,e) }
    finally { saving.current=false;setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form} noValidate aria-busy={busy} data-draft-dirty={sourceLanguage.dirty||undefined} onChange={event=>refreshCatalogueError(event.currentTarget,event.target)}>
    {!hideTitle&&<h3>{initial ? t('catalogue.editIngredient') : copy ? t('catalogue.copyIngredient') : t('catalogue.newIngredient')}</h3>}
    {copy && <p className={styles.note}>{t('catalogue.copyNote')}</p>}
    <FloatingLabel caption={<><RequiredText>{t('catalogue.name')}</RequiredText></>}><input data-testid="catalogue.ingredient.name" ref={nameInput} name="name" lang={sourceLanguage.language('name',originalName.trim())} dir="auto" required defaultValue={defaults?.name ?? ''} onChange={event=>setOriginalName(event.currentTarget.value)} /></FloatingLabel>
    <FloatingLabel caption={<>{t('catalogue.aliases')}</>}><input data-testid="catalogue.catalogueScreen.aliases" name="aliases" defaultValue={defaults?.aliases.join(', ') ?? ''} /></FloatingLabel>
    <div className={styles.grid}>
      <FloatingLabel caption={<>{t('catalogue.category')}</>}><input data-testid="catalogue.catalogueScreen.category" name="category" defaultValue={defaults?.category ?? ''} /></FloatingLabel>
      <FloatingLabel caption={<>{initial?t('catalogue.baseUnit'):<RequiredText>{t('catalogue.baseUnit')}</RequiredText>}</>}><select data-testid="catalogue.ingredient.unit" name="unit" required={!initial} disabled={Boolean(initial)} defaultValue={defaults?.baseUnit ?? 'g'}><UnitOptions /></select></FloatingLabel>
      <FloatingLabel caption={<>{t('catalogue.density')}</>}><input data-testid="catalogue.ingredient.density" name="density" type="number" step="any" min="0" defaultValue={defaults?.densityGPerMl ?? ''} /></FloatingLabel>
      <FloatingLabel caption={<>{t('catalogue.pieceWeight')}</>}><input data-testid="catalogue.ingredient.pieceWeight" name="weight" type="number" step="any" min="0" defaultValue={defaults?.pieceWeightG ?? ''} /></FloatingLabel>
    </div>
    <NutritionFields nutrition={defaults?.defaultNutrition ?? defaultNutrition} />
    <OriginalLanguageEditor controller={sourceLanguage} fields={[{field:'name',label:t('catalogue.name'),text:originalName.trim()}]} disabled={busy}/>
    <div className={styles.actions}><Button data-testid="catalogue.ingredient.save" disabled={busy} type="submit" icon="check">{busy?t('catalogue.saving'):t('catalogue.save')}</Button><Button data-testid="catalogue.ingredient.cancel" variant="secondary" disabled={busy} onClick={cancel}>{t('common.cancel')}</Button></div>
  </form>
}

export function IngredientFormDialog({title,repository=catalogue,initial,copy,onSaved,cancel,refreshRecipeId,
  returnFocusRef,fallbackFocusRef,portal=true}:{
  title?:string;repository?:CatalogueRepository;initial?:Ingredient;copy?:IngredientCopyDraft;refreshRecipeId?:string;
  onSaved:(ingredient:Ingredient)=>void;cancel:()=>void;portal?:boolean;
  returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}){
  const {t}=useLocale()
  const notify=useNotify()
  return <EntityDialogShell testId="catalogue.ingredient.editor" title={title??(initial?t('catalogue.editIngredient'):copy?t('catalogue.copyIngredient'):t('catalogue.newIngredient'))}
    onCancel={cancel} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef} portal={portal}
    initialFocusSelector="input[name=name]" closeLabel={t('catalogue.closeIngredient')}>
    {close=><div className={styles.dialogBody}><IngredientForm hideTitle initial={initial} copy={copy}
      save={async draft=>{const ingredient=await repository.saveIngredient(draft,{refreshRecipeId});notify(message('catalogue.ingredientSaved'));onSaved(ingredient)}} cancel={close}/></div>}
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
  const {t,locale}=useLocale()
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
  const sourceLanguage=useOriginalTextLanguages({kind:'product',initialId:initial?.id,initialText:{name:initial?.name,composition:initial?.composition}})
  const savedProducts=useLiveQuery(()=>repository.products(),[repository],[])
  const brands=brandSuggestions(savedProducts.map(product=>product.brand),values.brand)
  const [nutritionTouched,setNutritionTouched]=useState<ReadonlySet<NutrientKey>>(()=>new Set())
  const [barcodeOpen,setBarcodeOpen]=useState(false)
  const scanTrigger=()=>formRef.current?.querySelector<HTMLButtonElement>('[data-scan-gtin]')??undefined
  function closeBarcode(){setBarcodeOpen(false);requestAnimationFrame(()=>scanTrigger()?.focus({preventScroll:true}))}
  const [offDraft,setOffDraft]=useState(initialOffDraft)
  const [offWarnings,setOffWarnings]=useState<MessageInput[]>([])
  const [localLabelOpen,setLocalLabelOpen]=useState(startWithLabel)
  const labelOpen=controlledLabelOpen??localLabelOpen
  const setLabelOpen=onLabelOpenChange??setLocalLabelOpen
  const [lastLabel,setLastLabel]=useState(initialLabel)
  const [labelPhoto,setLabelPhoto]=useState(initialLabel?.primaryPhoto)
  const [offPhoto,setOffPhoto]=useState<Photo>()
  const [pendingLabelPhoto,setPendingLabelPhoto]=useState<File>()
  const [manualPhotoChosen,setManualPhotoChosen]=useState(false)
  const [photoNote,setPhotoNote]=useState<MessageInput[]>([])
  const [conflicts,setConflicts]=useState<LabelConflict[]>([])
  const [unitChosen,setUnitChosen]=useState(Boolean(initial?.packageQty||initialLabel||initialOffDraft?.packageQty))
  const [basisChosen,setBasisChosen]=useState(Boolean(initial?.nutrition||initialLabel?.nutrition||initialOffDraft?.nutrition))
  const [offBasis,setOffBasis]=useState<Nutrition['basis']>()
  const [unconfirmedDismissed,setUnconfirmedDismissed]=useState(false)
  const [validationError,setValidationError]=useState(false)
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
    setIngredientId(nextId);setValidationError(false);setConflicts(old=>old.filter(conflict=>conflict.source!=='off'))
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
    if(comparisonChanged('name',draftState.values,merged.state.values))sourceLanguage.resetField('name')
    if(comparisonChanged('composition',draftState.values,merged.state.values))sourceLanguage.resetField('composition')
    setDraftState(merged.state)
    if(merged.state.sources.basis==='label')setBasisChosen(true)
    setConflicts(old=>[...old.filter(item=>item.source==='off'&&!comparisonChanged(item.field,draftState.values,merged.state.values)),...merged.conflicts])
    setLastLabel(label);setLabelOpen(false)
    setValidationError(false);if(formRef.current)clearFieldError(formRef.current)
    if(label.primaryPhoto){
      const form=formRef.current
      const chosen=form?.querySelector<HTMLInputElement>('input[name=photo]')?.files?.[0]
      if(chosen||labelPhoto||initial?.photoId)setPhotoNote([message('catalogue.keepPhoto')])
      else if(offPhoto){setPendingLabelPhoto(label.primaryPhoto);setPhotoNote([message('catalogue.keepOffPhoto')])}
      else {setLabelPhoto(label.primaryPhoto);setPhotoNote([])}
    }
    if(mode==='loose')setPhotoNote(previous=>[...previous,message('catalogue.keepLoose')])
  }
  function comparisonChanged(field:ProductField,before:ProductValues,after:ProductValues):boolean {
    if(field==='package')return before.qty!==after.qty||before.unit!==after.unit
    if(field==='basis')return before.basis!==after.basis||productNutrientKeys.some(key=>before[key]!==after[key])
    if(productNutrientKeys.some(key=>key===field)&&before.basis!==after.basis)return true
    return before[field]!==after[field]
  }
  function acceptOffDraft(draft:OffDraft,requestedGtin:string):MessageInput|undefined {
    // Keep one original OFF attribution in a draft. Never blend two
    // different product sources under a single provenance record.
    if(offDraft)return message('catalogue.offAlready')
    const result=mergeOffDraft(draftState,draft,{requestedGtin,mode,unitChosen,basisChosen,ingredient})
    if(!result.ok)return result.reasonMessage
    setOffDraft({...draft,provenance:result.provenance,unconfirmedNutrition:result.unconfirmedNutrition})
    if(comparisonChanged('name',draftState.values,result.state.values))sourceLanguage.resetField('name')
    if(comparisonChanged('composition',draftState.values,result.state.values))sourceLanguage.resetField('composition')
    setOffWarnings(result.warningMessages);setDraftState(result.state)
    setConflicts(old=>[...old.filter(item=>!comparisonChanged(item.field,draftState.values,result.state.values)),...result.conflicts])
    if(result.state.sources.package==='off')setUnitChosen(true)
    if(result.state.sources.basis==='off')setBasisChosen(true)
    setOffBasis(undefined);setUnconfirmedDismissed(false);setGtinConfirmed(false);setValidationError(false);if(formRef.current)clearFieldError(formRef.current)
  }
  const unconfirmedNutrition=!unconfirmedDismissed?offDraft?.unconfirmedNutrition:undefined
  const shownNutrition=ingredientNutritionSuggestions({actual:values,basis:values.basis,basisChosen,ingredient:ingredient?.defaultNutrition,touched:nutritionTouched,blocked:Boolean(unconfirmedNutrition),baseUnit:initial?undefined:ingredient?.baseUnit??shownPackageUnit})
  const inheritedFields=new Set<ProductField>(productNutrientKeys.filter(key=>shownNutrition.inherited[key]!==undefined))
  if(inheritedFields.size&&!basisChosen&&!productNutrientKeys.some(key=>values[key].trim()))inheritedFields.add('basis')
  const hasNutrition=productNutrientKeys.some(key=>values[key].trim())
  const basisHint=hasNutrition?nutritionBasisHintCode(shownNutrition.basis,ingredient):undefined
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
    setValidationError(false)
  }
  function applyConflict(conflict:LabelConflict){
    const next=conflict.apply(draftState)
    if(next===draftState){setConflicts(old=>old.filter(item=>item!==conflict));notify(message('catalogue.staleConflict'),'info');return}
    if(comparisonChanged('name',draftState.values,next.values))sourceLanguage.resetField('name')
    if(comparisonChanged('composition',draftState.values,next.values))sourceLanguage.resetField('composition')
    setDraftState(next)
    if(conflict.source==='off')setGtinConfirmed(false)
    if(conflict.field==='package')setUnitChosen(true)
    if(conflict.field==='basis')setBasisChosen(true)
    setConflicts(old=>old.filter(item=>item!==conflict&&!comparisonChanged(item.field,draftState.values,next.values)))
    setValidationError(false)
  }
  function sourceHint(field:ProductField){
    const source=sources[field]
    return source?<small id={sourceId+field} aria-hidden="true" className={styles.fieldSource}>{t('catalogue.source',{source:fieldSourceLabel(t,source)})}</small>:inheritedFields.has(field)?<small id={sourceId+field} aria-hidden="true" className={styles.fieldSource}>{t('catalogue.ingredientEstimate')}</small>:null
  }

  const describeSource=(field:ProductField)=>sources[field]||inheritedFields.has(field)?sourceId+field:undefined

  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();event.stopPropagation()
    if(saving.current||labelOpen||barcodeOpen||ingredientOpen)return
    if(hasBusyAppOperation(event.currentTarget)){notify(message('catalogue.waitOperation'),'info');return}
    const form=event.currentTarget
    const invalid=validateRequiredFieldsMessage(form,{names:fieldNames,labelKeys:{name:'catalogue.name',ingredientId:'catalogue.ingredient',qty:'catalogue.packageSize',unit:'catalogue.packageUnit',shelfLife:'catalogue.shelfLife'},focus:Boolean(ingredient)})
    if(!ingredient){
      const errorMessage=message('catalogue.chooseIngredientError')
      setValidationError(true)
      const target=document.getElementById(ingredientControlId)
      if(target)focusField(target)
      notify(errorMessage,'error');return
    }
    setValidationError(false)
    if(invalid){notify(invalid,'error');return}
    if(offGtinMismatch&&!gtinConfirmed){
      const errorMessage=message('catalogue.confirmGtinError')
      if(gtinConfirmation.current)markFieldError(form,gtinConfirmation.current,errorMessage)
      notify(errorMessage,'error');return
    }
    saving.current=true;setBusy(true)
    try {
      const data=new FormData(form)
      // The editable overlay is reference-only: actual untouched ingredient
      // values remain unknown on this SKU. Existing nutrition fallback keeps
      // their contribution explicitly estimated, including partial/zero.
      for(const key of productNutrientKeys)if(inheritedFields.has(key))data.set(key,'')
      data.set('basis',values.basis)
      const nutrition=nutritionFromForm(data,t)
      const brand=value(data,'brand'),gtin=value(data,'gtin'),composition=value(data,'composition')
      const shelfLifeDays=numeric(data, 'shelfLife',t)
      const packageQuantity=mode==='packaged'?numeric(data, 'qty',t):undefined
      const step=mode==='loose'?numeric(data, 'step',t):undefined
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
      await trackAppOperation(async()=>{
        await save(draft,photo)
        if(!await sourceLanguage.save(draft.id,{name:draft.name,composition: draft.composition??''}))notify(message('sourceLanguage.saveFailed'),'error')
      })
    }catch(e){const errorMessage=catalogueFailureMessage(e)??message('catalogue.productSaveError');highlightCatalogueError(form,errorMessage,e);notifyError(errorMessage,e)}
    finally{saving.current=false;setBusy(false)}
  }
  return <>
    <form ref={formRef} onSubmit={submit} className={styles.form} hidden={labelOpen} noValidate aria-busy={busy} data-draft-dirty={Boolean(labelPhoto||offPhoto||pendingLabelPhoto||nutritionTouched.size||sourceLanguage.dirty)||undefined}
      onChange={event=>refreshCatalogueError(event.currentTarget,event.target)}>
      {!hideTitle&&<h3>{initial?t('catalogue.editProduct'):t('catalogue.newProduct')}</h3>}
      {provenance.source==='off'&&<OffAttribution provenance={provenance}/>}
      {offDraft&&<div className={styles.offReview} aria-label={t('catalogue.offReview')}>
        <div className={styles.reviewHeading}><span>{t('catalogue.checkPackage')}</span><InfoBadgePopover variant="question" label={t('catalogue.offReview')}>
          <p>{t('catalogue.offCheckHelp')}</p>
          {offDraft.missing.length>0&&<p>{t('catalogue.offMissing',{fields:offDraft.missing.join(', ')})}</p>}
          {offDraft.ambiguous.length>0&&<p>{t('catalogue.offAmbiguous',{fields:offDraft.ambiguous.join(', ')})}</p>}
        </InfoBadgePopover></div>
        <div className={styles.badges}>
          {offDraft.missing.length>0&&<Badge tone="neutral">{t('catalogue.offMissingCount',{count:offDraft.missing.length})}</Badge>}
          {offDraft.ambiguous.length>0&&<Badge tone="info">{t('catalogue.offAmbiguousCount',{count:offDraft.ambiguous.length})}</Badge>}
        </div>
        {offWarnings.map(warning=><p className={styles.note} key={messageIdentity(warning)}>{renderMessage(t,warning)}</p>)}
      </div>}
      {provenance.source==='label'&&<div className={styles.sourceCompact}><Badge>{t('catalogue.labelSource')}</Badge></div>}
      <div className={styles.labelAction}><Button data-testid="catalogue.catalogueScreen.recognizeLabel" data-open-label variant="tonal" icon="camera" disabled={busy} onClick={()=>setLabelOpen(true)}>{t('catalogue.recognizeLabel')}</Button>
        <InfoBadgePopover variant="question" label={t('catalogue.labelFill')}>{t('catalogue.labelFillHelp')}</InfoBadgePopover>
      </div>
      {lastLabel&&<ExpansionItem data-testid="catalogue.catalogueScreen.recognizedText" heading={<>{t('catalogue.recognizedText')}</>}><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{[lastLabel.rawFront,lastLabel.rawBack].filter(Boolean).join('\n')}</pre></ExpansionItem>}
      {(['label','off'] as const).map(source=>{
        const options=conflicts.filter(item=>(item.source??'label')===source)
        if(!options.length)return null
        const title=source==='off'?t('catalogue.offConflicts'):t('catalogue.labelConflicts')
        return <section key={source} aria-label={title} className={styles.sourceNotice}>
          <h4>{title}</h4><p>{t('catalogue.conflictHelp')}</p>
          {options.map(conflict=><div key={conflict.field} className={styles.conflict}>
            <strong>{fieldLabel(t,conflict.field)}</strong><p>{t('catalogue.currentValue',{value:renderConflictValue(t,conflict,'current')})}</p><p>{t('catalogue.proposedValue',{source:source==='off'?'Open Food Facts':t('catalogue.label'),value:renderConflictValue(t,conflict,'proposed')})}</p>
            <div className={styles.actions}><Button data-testid="catalogue.catalogueScreen.applyField" variant="tonal" onClick={()=>applyConflict(conflict)}>{source==='off'?t('catalogue.applyOff',{field:fieldLabel(t,conflict.field)}):t('catalogue.applyField',{field:fieldLabel(t,conflict.field)})}</Button><Button data-testid="catalogue.catalogueScreen.retainField" variant="secondary" onClick={()=>setConflicts(previous=>previous.filter(item=>item!==conflict))}>{t('catalogue.retainField',{field:fieldLabel(t,conflict.field)})}</Button></div>
          </div>)}
        </section>
      })}
      {photoNote.length>0&&<p className={styles.note}>{photoNote.map(note=>renderMessage(t,note)).join(' ')}</p>}
      <SearchSelect testId="catalogue.product.ingredient" label={t('catalogue.ingredient')} id={ingredientControlId} name="ingredientId" required
        value={ingredientId} disabled={Boolean(initial)} options={ingredientOptions(ingredients,undefined,locale)}
        placeholder={t('catalogue.chooseIngredient')} error={validationError?t('catalogue.chooseIngredientError'):undefined}
        createLabel={t('catalogue.createIngredient')} createTestId="catalogue.product.createIngredient" onCreate={!initial&&allowIngredientCreate?trigger=>{ingredientCreateTrigger.current=trigger;setIngredientOpen(true)}:undefined}
        onChange={nextId=>selectIngredient(nextId,ingredients.find(item=>item.id===nextId))} />
      <div className={styles.grid}>
        <FloatingLabel caption={<><RequiredText>{t('catalogue.name')}</RequiredText></>}><input data-testid="catalogue.product.name" name="name" lang={sourceLanguage.language('name',values.name.trim())} dir="auto" aria-label={t('catalogue.name')} aria-describedby={describeSource('name')} value={values.name} onChange={event=>update('name',event.target.value,'name')} required />{sourceHint('name')}</FloatingLabel>
        <FreeTextAutocomplete testId="catalogue.product.brand" label={t('catalogue.brand')} name="brand" describedBy={describeSource('brand')} value={values.brand} options={brands}
          onChange={brand=>update('brand',brand,'brand')} hint={sourceHint('brand')} disabled={busy}/>
        <div className={styles.sourceNotice} role="group" aria-label={t('catalogue.barcodeOptional')}>
          <span>{values.gtin?t('catalogue.barcodeValue',{code:displayGTIN(values.gtin)}):t('catalogue.barcodeMissing')}</span>
          <input type="hidden" name="gtin" value={values.gtin}/>
          <div className={styles.actions}>
            <Button data-testid="catalogue.product.barcode" data-scan-gtin icon="scanner" variant="tonal" disabled={busy} onClick={()=>setBarcodeOpen(true)}>{values.gtin?t('catalogue.rescan'):t('catalogue.scanBarcode')}</Button>
            {values.gtin&&<Button data-testid="catalogue.catalogueScreen.removeBarcode" variant="text" onClick={()=>update('gtin','')}>{t('catalogue.removeBarcode')}</Button>}
          </div>
        </div>
        {!initial&&!offDraft&&lookupLocal&&<ProductOffLookup key={values.gtin} barcode={values.gtin} lookupLocal={lookupLocal} disabled={busy} active={!labelOpen}
          onApply={acceptOffDraft} onInvalidBarcode={()=>scanTrigger()?.focus()} />}
        {offGtinMismatch&&<div className={styles.sourceNotice} style={{gridColumn:'1 / -1'}}>
          <p id={gtinWarningId}>{t('catalogue.gtinMismatch',{code:provenance.sourceId??''})}{' '}{offPhoto?t('catalogue.gtinPhoto'):''}{t('catalogue.gtinMismatchHelp')}</p>
          <label className={styles.check}><input data-testid="catalogue.product.confirmGtin" ref={gtinConfirmation} type="checkbox" name="gtinConfirmation" required checked={gtinConfirmed}
            aria-describedby={gtinWarningId} onChange={event=>setGtinConfirmed(event.target.checked)}/><RequiredText>{t('catalogue.confirmGtin')}</RequiredText></label>
        </div>}
        <FloatingLabel caption={<><RequiredText>{t('catalogue.purchaseMode')}</RequiredText></>}><select data-testid="catalogue.catalogueScreen.purchaseMode" required value={mode} onChange={event=>{setMode(event.target.value as Product['purchaseMode']);setConflicts(old=>old.filter(item=>item.field!=='package'&&item.source!=='off'))}}><option value="packaged">{t('catalogue.packaged')}</option><option value="loose">{t('catalogue.loose')}</option></select></FloatingLabel>
        {mode==='packaged'?<><FloatingLabel caption={<><RequiredText>{t('catalogue.packageSize')}</RequiredText></>}><input data-testid="catalogue.product.packageQty" name="qty" aria-label={t('catalogue.packageSize')} aria-describedby={describeSource('package')} type="number" min="0.001" step="0.001" required value={values.qty} onChange={event=>update('qty',event.target.value,'package')} />{sourceHint('package')}</FloatingLabel>
          <FloatingLabel caption={<><RequiredText>{t('catalogue.packageUnit')}</RequiredText></>}><select data-testid="catalogue.product.packageUnit" name="unit" required data-draft-value={values.unit} value={shownPackageUnit} onChange={event=>update('unit',event.target.value as BaseUnit,'package')}><UnitOptions/></select></FloatingLabel></>:
          <FloatingLabel caption={<>{t('catalogue.purchaseStep',{unit:ingredient?unitLabel(t,ingredient.baseUnit):''})}</>}><input data-testid="catalogue.catalogueScreen.purchaseStep" name="step" type="number" min="0.001" step="0.001" value={values.step} onChange={event=>update('step',event.target.value)} /></FloatingLabel>}
        <FloatingLabel caption={<>{t('catalogue.shelfLife')}</>}><input data-testid="catalogue.product.shelfLife" name="shelfLife" type="number" step="1" min="0" value={values.shelfLife} onChange={event=>update('shelfLife',event.target.value)} /></FloatingLabel>
      </div>
      <FloatingLabel caption={<>{t('catalogue.composition')}</>}><textarea data-testid="catalogue.catalogueScreen.composition" name="composition" lang={sourceLanguage.language('composition',values.composition.trim())} dir="auto" aria-label={t('catalogue.composition')} aria-describedby={describeSource('composition')} value={values.composition} onChange={event=>update('composition',event.target.value,'composition')}/>{sourceHint('composition')}</FloatingLabel>
      <OriginalLanguageEditor controller={sourceLanguage} fields={[
        {field:'name',label:t('catalogue.name'),text:values.name.trim()},
        {field:'composition',label:t('catalogue.composition'),text:values.composition.trim()}
      ]} disabled={busy}/>
      {offDraft&&<OffPhotoImport diagnosticTrace={diagnosticTrace} draft={offDraft} selected={offPhoto} manualPhotoChosen={manualPhotoChosen} disabled={busy} active={!labelOpen}
        onSelect={photo=>{setOffPhoto(photo);setGtinConfirmed(false);if(photo){setLabelPhoto(undefined);setPendingLabelPhoto(undefined);setPhotoNote([])}}}/>}
      {pendingLabelPhoto&&<section className={styles.sourceNotice} aria-label={t('catalogue.choosePhoto')}>
        <p>{t('catalogue.photoConflict')}</p>
        <div className={styles.actions}><Button data-testid="catalogue.catalogueScreen.useLabelPhoto" variant="tonal" disabled={busy} onClick={()=>{
          setLabelPhoto(pendingLabelPhoto);setPendingLabelPhoto(undefined);setOffPhoto(undefined);setGtinConfirmed(false);setPhotoNote([message('catalogue.labelPhotoSelected')])
        }}>{t('catalogue.useLabelPhoto')}</Button><Button data-testid="catalogue.catalogueScreen.retainOffPhoto" variant="secondary" onClick={()=>{setPendingLabelPhoto(undefined);setPhotoNote([message('catalogue.offPhotoSelected')])}}>{t('catalogue.retainOffPhoto')}</Button></div>
      </section>}
      <label>{t('catalogue.labelPhotoLimit')} <input data-testid="catalogue.catalogueScreen.labelPhotoLimit" name="photo" type="file" accept="image/jpeg,image/png,image/webp"
        onChange={event=>{
          const chosen=Boolean(event.currentTarget.files?.length)
          setManualPhotoChosen(chosen)
          if(chosen){setPendingLabelPhoto(undefined);if(offPhoto){setOffPhoto(undefined);setGtinConfirmed(false);setPhotoNote([message('catalogue.manualPhotoReplaces')])}}
        }}/></label>
      {manualPhotoChosen&&<Button data-testid="catalogue.catalogueScreen.removeSelectedPhoto" variant="secondary" disabled={busy} onClick={()=>{
        const file=formRef.current?.querySelector<HTMLInputElement>('input[name=photo]')
        if(file)file.value=''
        setManualPhotoChosen(false);setPhotoNote([])
      }}>{t('catalogue.removeSelectedPhoto')}</Button>}
      {labelPhoto&&<label className={styles.check}><input data-testid="catalogue.product.skipLabelPhoto" type="checkbox" name="removeLabelPhoto"/><span>{t('catalogue.skipLabelPhoto')}</span></label>}
      {initial?.photoId&&<label className={styles.check}><input data-testid="catalogue.product.removeSavedPhoto" type="checkbox" name="removePhoto"/><span>{t('catalogue.removeSavedPhoto')}</span></label>}
      {unconfirmedNutrition&&<section className={styles.sourceNotice} aria-label={t('catalogue.unconfirmedNutrition')}>
        <h4>{t('catalogue.unconfirmedBasis')}</h4>
        <p>{t('catalogue.unconfirmedHelp')}</p>
        <dl className={styles.nutrientGrid}>{productNutrientKeys.map(key=><div key={key}><dt>{nutrientLabel(t,key)}</dt><dd>{unconfirmedNutrition[key]===null?t('catalogue.unknown'):unconfirmedNutrition[key].toLocaleString(locale)}</dd></div>)}</dl>
        <div className={styles.actions}><SegmentedControl testId="catalogue.catalogueScreen.confirmedOffBasis" label={t('catalogue.confirmedOffBasis')} value={offBasis} onChange={setOffBasis} options={[{value:'per100g',label:t('catalogue.on100g')},{value:'per100ml',label:t('catalogue.on100ml')}]}/>
        </div>
        {needsBasisReplacement?<p>{t('catalogue.basisReplacement',{basis:values.basis==='per100g'?t('catalogue.per100g'):t('catalogue.per100ml')})}</p>:
          <p>{t('catalogue.retainNutrition')}</p>}
        <div className={styles.actions}>
          {needsBasisReplacement?<Button data-testid="catalogue.catalogueScreen.confirmReplaceNutrition" variant="tonal" disabled={busy} onClick={()=>applyOffNutrition(true)}>{t('catalogue.confirmReplaceNutrition')}</Button>:
            <Button data-testid="catalogue.catalogueScreen.confirmImportNutrition" variant="tonal" icon="check" disabled={busy||!offBasis} onClick={()=>applyOffNutrition()}>{t('catalogue.confirmImportNutrition')}</Button>}
          <Button data-testid="catalogue.catalogueScreen.skipOffNutrition" variant="secondary" disabled={busy} onClick={()=>setUnconfirmedDismissed(true)}>{t('catalogue.skipOffNutrition')}</Button>
        </div>
      </section>}
      <fieldset><legend>{t('catalogue.nutritionLegend')}</legend>
        {inheritedFields.size>0&&<p className={styles.note}>{t('catalogue.inheritedNutritionHelp')}</p>}
        <FloatingLabel caption={<>{t('catalogue.basis')}</>}><select data-testid="catalogue.product.basis" name="basis" aria-label={t('catalogue.basis')} aria-describedby={describeSource('basis')} data-draft-value={values.basis} value={shownNutrition.basis} onChange={event=>update('basis',event.target.value as Nutrition['basis'],'basis')}><option value="per100g">{t('catalogue.per100g')}</option><option value="per100ml">{t('catalogue.per100ml')}</option></select>{sourceHint('basis')}</FloatingLabel>
        {basisHint&&<p className={styles.note}>{t(`catalogue.basisHint.${basisHint}`)}</p>}
        <div className={styles.grid}>{productNutrientKeys.map(key=><FloatingLabel key={key} caption={<>{nutrientLabel(t,key)}</>}><input data-testid="catalogue.product.nutrient" data-inspector-variant={key} name={key} aria-label={nutrientLabel(t,key)} aria-describedby={describeSource(key)} type="number" step="any" min="0" data-draft-value={values[key]} value={shownNutrition.inherited[key]??values[key]} onChange={event=>update(key,event.target.value,key)}/>{sourceHint(key)}</FloatingLabel>)}</div>
      </fieldset>
      <div className={styles.actions}><Button data-testid="catalogue.product.save" type="submit" icon="check" disabled={busy}>{busy?t('catalogue.saving'):t('catalogue.save')}</Button><Button data-testid="catalogue.product.cancel" variant="secondary" disabled={busy} onClick={cancel}>{t('common.cancel')}</Button></div>
    </form>
    {ingredientOpen&&<IngredientFormDialog repository={repository} returnFocusRef={ingredientCreateTrigger}
      onSaved={ingredient=>{setCreatedIngredient(ingredient);selectIngredient(ingredient.id,ingredient);setIngredientOpen(false)}} cancel={()=>setIngredientOpen(false)}/>}
    {barcodeOpen&&createPortal(<ScannerDialog diagnosticTrace={diagnosticTrace} lookup={async()=>undefined} onSelect={()=>{}} onBarcode={gtin=>{update('gtin',gtin);closeBarcode()}} onClose={closeBarcode}/>,document.body)}
    {labelOpen&&<Suspense fallback={<p role="status">{t('catalogue.openingOcr')}</p>}>
      <LabelOcrDialog diagnosticTrace={diagnosticTrace} onApply={applyLabel} onCancel={()=>setLabelOpen(false)} onDraftChange={onLabelDraftChange}
        requireNet={mode==='packaged'} existing={values}/>
    </Suspense>}
  </>
}

/** Single product editor for catalogue, recipe and planning creation. */
export function ProductFormDialog({title,portal=false,returnFocusRef,fallbackFocusRef,...props}:ProductFormProps&{
  title:string;portal?:boolean;returnFocusRef?:{readonly current:HTMLElement|null};fallbackFocusRef?:{readonly current:HTMLElement|null}
}) {
  const {t}=useLocale()
  const [labelOpen,setLabelOpen]=useState(Boolean(props.startWithLabel))
  const labelDirty=useRef(false)
  const [focusSelector,setFocusSelector]=useState<string>()
  function changeLabel(open:boolean){labelDirty.current=false;setLabelOpen(open);setFocusSelector(open?'header h2':'[data-open-label]')}
  return <EntityDialogShell testId="catalogue.product.editor" title={title} portal={portal} returnFocusRef={returnFocusRef} fallbackFocusRef={fallbackFocusRef}
    initialFocusSelector={!props.startWithLabel&&props.initial?'input[name=name]':'header h2'}
    focusSelector={focusSelector} closeLabel={labelOpen?t('catalogue.closeOcr'):t('catalogue.closeProduct')}
    dirtyOnClose={dialog=>labelOpen?labelDirty.current||Boolean(dialog.querySelector('[data-ocr-draft][data-draft-dirty="true"]')):!props.initial&&(props.initialLabel||props.initialOffDraft)?true:undefined}
    beforeClose={()=>{if(labelOpen){changeLabel(false);return false}return true}} onCancel={props.cancel}>
    {close=><div className={styles.dialogBody}><ProductForm {...props} hideTitle controlledLabelOpen={labelOpen} onLabelOpenChange={changeLabel} onLabelDraftChange={dirty=>{labelDirty.current=dirty}} cancel={close}/></div>}
  </EntityDialogShell>
}

const sourceFieldsText=(t:Translate,fields:readonly ProductField[])=>fields.map(field=>fieldLabel(t,field)).join(' · ')

function OffAttribution({provenance,compact=false,fields=[]}:{provenance:Provenance;compact?:boolean;fields?:readonly ProductField[]}){
  const {t,locale}=useLocale()
  const link=safeOffProductLink(provenance.sourceUrl)
  const title=link?<a data-testid="catalogue.source.off" href={link} target="_blank" rel="noopener noreferrer">Open Food Facts</a>:'Open Food Facts'
  const sourceDate=new Date(provenance.retrievedAt??'')
  const date=Number.isFinite(sourceDate.getTime())?sourceDate.toLocaleDateString(locale==='ru'?'ru-RU':locale,{dateStyle:'medium'}):undefined
  const metadata=(provenance.sourceId||date||provenance.license)?<p className={styles.sourceMetadata}>{provenance.sourceId&&<>{t('catalogue.sourceCode',{code:provenance.sourceId})}</>}
    {date&&<>{provenance.sourceId?' · ':''}{t('catalogue.sourceDateLabel')}{' '}<time dateTime={provenance.retrievedAt}>{date}</time></>}
    {provenance.license&&<>{provenance.sourceId||date?' · ':''}{t('catalogue.sourceLicense',{license:provenance.license})}</>}</p>:null
  if(compact)return <div className={styles.originGroup}><dt>{title}</dt><dd>
    {fields.length>0?<p>{sourceFieldsText(t,fields)}</p>:<p>{t('catalogue.originalCard')}</p>}
    {metadata}
  </dd></div>
  return <div className={styles.sourceCompact}><Badge>{t('catalogue.sourcePrefix')}{' '}{title}</Badge><InfoBadgePopover variant="question" label={t('catalogue.cardSource')}>{metadata}
    <p>{t('catalogue.sourceHelp')}</p></InfoBadgePopover></div>
}

function ProductOrigins({product}:{product:Product}) {
  const {t}=useLocale()
  const grouped=groupFieldSources(product.fieldSources)
  return <dl className={styles.fieldOrigins} aria-label={t('catalogue.fieldSources')}>
    {product.source==='off'&&<OffAttribution provenance={product} fields={grouped.off} compact/>}
    {(grouped.label.length>0||product.source==='label')&&<div className={styles.originGroup}><dt>{t('catalogue.label')}</dt><dd>{grouped.label.length?sourceFieldsText(t,grouped.label):t('catalogue.originalCard')}</dd></div>}
    {(grouped.manual.length>0||product.source==='manual')&&<div className={styles.originGroup}><dt>{t('catalogue.manual')}</dt><dd>{grouped.manual.length?sourceFieldsText(t,grouped.manual):t('catalogue.originalCard')}</dd></div>}
    {product.source==='seed'&&<div className={styles.originGroup}><dt>{t('catalogue.reference')}</dt><dd>{t('catalogue.originalCard')}</dd></div>}
  </dl>
}

function ProductThumbnail({photoId,repository}:{photoId?:string;repository:CatalogueRepository}) {
  const {t}=useLocale()
  const photo=useLiveQuery(()=>photoId?repository.getPhoto(photoId):Promise.resolve(undefined),[repository,photoId])
  const image=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    if(!photo||!image.current)return
    const target=image.current;const url=URL.createObjectURL(photo.blob);target.src=url
    return ()=>{target.removeAttribute('src');URL.revokeObjectURL(url)}
  },[photo])
  return <div className={styles.thumbnail}>{photo?<img ref={image} alt={t('catalogue.productPhoto')}/>:<Icon name="products" size={25}/>}</div>
}
function ProductPhotoCredit({photoId,repository}:{photoId?:string;repository:CatalogueRepository}) {
  const photo=useLiveQuery(()=>photoId?repository.getPhoto(photoId):Promise.resolve(undefined),[repository,photoId])
  return photo?.source==='off'?<OffPhotoCredit photo={photo}/>:null
}
function NutritionDetails({nutrition,product,inherited=[],alternate,ingredient}:{nutrition?:Nutrition;product:Product;inherited?:readonly NutrientKey[];alternate?:Nutrition;ingredient?:Ingredient}) {
  const {t}=useLocale()
  return <ExpansionItem data-testid="catalogue.ingredient.sources" className={styles.detail+' '+styles.ingredientDetail} heading={<>{t('catalogue.nutritionSources')}</>}>
    <div className={styles.ingredientDetailBody}>
      {nutrition&&<NutritionMetrics nutrition={nutrition} inherited={inherited}/>}
      {alternate&&<><p>{t('catalogue.alternateEstimate')}</p><NutritionMetrics nutrition={alternate} inherited={nutrientKeys.filter(key=>alternate[key]!==null)}/></>}
      {(inherited.length>0||alternate)&&ingredient&&<IngredientSource ingredient={ingredient}/>}
      <ProductOrigins product={product}/>
    </div>
  </ExpansionItem>
}
/** The header owns completeness in both disclosure states. A product estimate
 * is a separate provenance warning, not another completeness status. */
function NutritionBadge({nutrition,estimated=false}:{nutrition?:Nutrition;estimated?:boolean}) {
  const count=nutrition?nutrientKeys.filter(key=>nutrition[key]!==null).length:0
  const {t}=useLocale()
  return <Badge tone={count===4&&!estimated?'success':'info'}>{count?t('catalogue.nutritionCount',{count}):t('catalogue.nutritionUnknown')}</Badge>
}

const ingredientMetricLabel=(t:Translate,key:NutrientKey)=>key==='kcal'?t('catalogue.metric.kcal'):key==='proteinG'?t('catalogue.metric.proteinG'):key==='fatG'?t('catalogue.metric.fatG'):t('catalogue.metric.carbsG')

/** A stored URL is not proof of USDA attribution; only the genuine seed URL
 * receives that label. Never turn an imported executable URL into a link. */
function IngredientSource({ingredient}:{ingredient:Ingredient}) {
  const {t}=useLocale()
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
  const label=fdcId?t('catalogue.usdaReference'):uniTools?t('catalogue.uniToolsReference'):{
    seed:t('catalogue.reference'),manual:t('catalogue.manual'),label:t('catalogue.label'),off:'Open Food Facts',
  }[source]
  const displayId=fdcId??sourceId
  const title=label+(displayId?' ('+displayId+')':'')
  return <p className={styles.ingredientSource}>{link?<a data-testid="catalogue.source.reference" href={link.href} target="_blank" rel="noopener noreferrer"><span>{title}</span><Icon name="external-link" size={20}/></a>:title}</p>
}

function NutritionMetrics({nutrition,inherited=[]}:{nutrition:Nutrition;inherited?:readonly NutrientKey[]}) {
  const {t,locale}=useLocale()
  const metrics=nutrientKeys.map(key=>({
    key,
    value:nutrition[key]===null?null:nutrition[key].toLocaleString(locale,{maximumFractionDigits:2})+(key==='kcal'?'':'\u00a0'+unitLabel(t,'g')),
  }))
  const count=metrics.filter(metric=>metric.value!==null).length
  const extendedMetrics=count!==4||metrics.some(metric=>metric.value!==null&&metric.value.length>7)
  return <>
    <p>{nutrition.basis==='per100ml'?t('catalogue.on100ml'):t('catalogue.on100g')}</p>
    <dl className={styles.ingredientMetrics+(extendedMetrics?' '+styles.ingredientMetricsExtended:'')} aria-label={nutrition.basis==='per100ml'?t('catalogue.nutrition100ml'):t('catalogue.nutrition100g')}>
      {metrics.map(({key,value})=><div key={key}>
        <dt>{ingredientMetricLabel(t,key)}</dt>
        <dd className={value===null?styles.unknownMetric:undefined}>{value!==null&&inherited.includes(key)&&<span className={styles.metricEstimate}>≈{'\u00a0'}</span>}{value??t('catalogue.noData')}</dd>
      </div>)}
    </dl>
  </>
}

function OriginalProductName({product,displayName,generated}:{product:Product;displayName:string;generated:boolean}){
  const {locale}=useLocale()
  const translated=displayName!==product.name
  const language=useOriginalTextLanguage({kind:'product',id:product.id,field:'name',text:generated?'':product.name})
  return <span lang={generated?locale:language} dir={translated?undefined:'auto'}>{displayName}</span>
}

function IngredientCard({ingredient,actions}:{ingredient:Ingredient;actions:ReactNode}) {
  const {locale,t}=useLocale()
  const display=ingredientPresentation(ingredient,locale)
  const originalLanguage=useOriginalTextLanguage({kind:'ingredient',id:ingredient.id,field:'name',text:display.vocabulary?'':ingredient.name})
  const nutrition=ingredient.defaultNutrition
  return <li className={styles.ingredientCard}>
    <div className={styles.rowIdentity}>
      <div className={styles.thumbnail} data-testid="ingredient-category-icon"><Icon name="brand" size={25}/></div>
      <div className={styles.rowText}>
        <h4 lang={display.vocabulary?locale:originalLanguage} dir={display.vocabulary?undefined:'auto'}>{display.name}</h4>
        <p>{display.category||t('catalogue.ingredient')}{'\u00a0·\u00a0'}{unitLabel(t,ingredient.baseUnit)}</p>
        <div className={styles.badges}><NutritionBadge nutrition={nutrition}/>{originalLanguage&&<Badge tone="neutral">{t('sourceLanguage.badge',{language:originalLanguageName(originalLanguage)})}</Badge>}</div>
      </div>
    </div>
    <div className={styles.ingredientActions}>{actions}</div>
    <ExpansionItem data-testid="catalogue.product.sources" className={styles.detail+' '+styles.ingredientDetail} heading={<>{t('catalogue.nutritionSources')}</>}>
      <div className={styles.ingredientDetailBody}>
        {nutrition&&<NutritionMetrics nutrition={nutrition}/>}
        <IngredientSource ingredient={ingredient}/>
        {ingredient.aliases.length>0&&<p>{t('catalogue.aliasValue',{aliases:ingredient.aliases.join(', ')})}</p>}
      </div>
    </ExpansionItem>
  </li>
}

type FormState = { kind: 'ingredient'; initial?: Ingredient; copy?: IngredientCopyDraft } | { kind: 'product'; initial?: Product; initialGtin?: string; initialLabel?: LabelReviewDraft; initialOffDraft?:OffDraft; startWithLabel?:boolean; offerHistory?:boolean } | null

export function CatalogueScreen({ repository = catalogue }: { repository?: CatalogueRepository }) {
  const {locale,t}=useLocale()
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
  const [error, setError] = useState<MessageInput>('')
  const [ready, setReady] = useState(false)
  const [actionCount,setActionCount] = useState(0)
  const [favoriteChoices,setFavoriteChoices]=useState<Record<string,{value:string|undefined;settled:boolean}>>({})
  const favoriteGeneration=useRef(new Map<string,number>()),favoriteQueues=useRef(new Map<string,Promise<void>>()),favoriteConfirmed=useRef(new Map<string,string|undefined>())
  const [remove, setRemove] = useState<{ kind: 'ingredient' | 'product'; id: string; name: string } | null>(null)
  const [removeBusy,setRemoveBusy]=useState(false)
  const [removeError,setRemoveError]=useState<MessageInput>('')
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
      await trackAppOperation(async()=>{
        await (remove.kind==='ingredient'?repository.deleteIngredient(remove.id):repository.deleteProduct(remove.id))
        if(remove.kind==='ingredient')await originalTextStorage.clear({kind:'ingredient',id:remove.id,field:'name'})
        else {await originalTextStorage.clear({kind:'product',id:remove.id,field:'name'});await originalTextStorage.clear({kind:'product',id:remove.id,field:'composition'})}
      })
      confirm.current?.close();setRemove(null);requestAnimationFrame(()=>catalogueSearch.current?.focus());notify(message('catalogue.deleted'))
    }catch(e){const errorMessage=catalogueFailureMessage(e)??message('catalogue.deleteError');setRemoveError(errorMessage);notifyError(errorMessage,e)}
    finally{setRemoveBusy(false)}
  }
  useEffect(() => {
    let stopped = false
    repository.initialize().then(() => { if (!stopped) setReady(true) })
      .catch(e => { if (!stopped) setError(catalogueFailureMessage(e)??message('catalogue.openError')) })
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
          notify(value?message('catalogue.preferredSet'):message('catalogue.preferredRemoved'))
        }
      }catch(cause){
        if(favoriteGeneration.current.get(ingredientId)===version){
          const confirmed=favoriteConfirmed.current.get(ingredientId)
          setFavoriteChoices(old=>({...old,[ingredientId]:{value:confirmed,settled:true}}))
          notifyError(catalogueFailureMessage(cause)??message('catalogue.preferenceError'),cause)
        }else claimError(cause)
      }finally{setActionCount(count=>count-1)}
    })
    favoriteQueues.current.set(ingredientId,work)
  },[repository,notify,notifyError,claimError])
  const visibleIngredients = useMemo(()=>searchIngredients(ingredients ?? [], query, ingredient=>ingredientPresentation(ingredient,locale),locale),[ingredients,query,locale])
  const visibleProducts = useMemo(()=>searchProducts(products ?? [], ingredients ?? [], query,(product,ingredient)=>productPresentation(product,ingredient,locale),locale),[products,ingredients,query,locale])
  // Keep the previous list's identity during the urgent selection render. React
  // builds the next card tree at deferred priority; the old list is hidden/inert.
  const list=useMemo(()=>!ready || !ingredients || !products ? <p role="status">{error ? t('catalogue.unavailable') : t('catalogue.loading')}</p> :
      <>
        {contentView === 'ingredient' ? <>
        {!visibleIngredients.length && <p>{t('catalogue.noMatches')}</p>}
        <ul className={styles.list} aria-label={t('catalogue.ingredients')}>{visibleIngredients.map(item => <IngredientCard key={item.id} ingredient={item} actions={<ActionMenu testId="catalogue.ingredient.actions" cardTrigger label={t('catalogue.ingredientActions',{name:ingredientPresentation(item,locale).name})} disabled={Boolean(form)||labelOpen||scannerOpen} actions={[
          {testId:'catalogue.ingredient.edit',icon:'edit',label:t('catalogue.edit'),onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient',initial:item})}},
          {testId:'catalogue.ingredient.copy',icon:'copy',label:t('catalogue.copy'),onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient',copy:ingredientCopyDraft(item,ingredients,suffix=>suffix===1?t('catalogue.copyName',{name:ingredientPresentation(item,locale).name}):t('catalogue.copyNameNumber',{name:ingredientPresentation(item,locale).name,suffix}))})}},
          {testId:'catalogue.ingredient.delete',icon:'delete',label:t('catalogue.delete'),danger:true,onSelect:trigger=>{deleteTrigger.current=trigger;setRemoveError('');setRemove({kind:'ingredient',id:item.id,name:ingredientPresentation(item,locale).name})}},
        ]}/>}/>)}</ul>
        </> : <>
        {!visibleProducts.length && <p>{t('catalogue.firstProduct')}</p>}
        <ul className={styles.list} aria-label={t('catalogue.products')}>{visibleProducts.map(item => {
          const ingredient = ingredients.find(candidate => candidate.id === item.ingredientId)
          const favoriteChoice=favoriteChoices[item.ingredientId]
          const preferred = (favoriteChoice?favoriteChoice.value:ingredient?.preferredProductId) === item.id
          const displayNutrition=productNutritionDisplay(item.nutrition,ingredient?.defaultNutrition)
          const presentation=productPresentation(item,ingredient,locale),displayName=presentation.name
          return <li className={styles.productCard} key={item.id}>
            <div className={styles.productHeading}>
              <ProductThumbnail photoId={item.photoId} repository={repository}/>
              <h4>{item.brand ? item.brand + ' · ' : ''}<OriginalProductName product={item} displayName={displayName} generated={presentation.generated}/></h4>
              <div className={styles.productHeadingActions}>
                <IconButton data-testid="catalogue.catalogueScreen.favoriteOff" density="card" icon="favorite" label={preferred?t('catalogue.favoriteOn'):t('catalogue.favoriteOff')} aria-pressed={preferred}
                  className={styles.productFavorite} variant={preferred?'tonal':'text'}
                  disabled={Boolean(form)||labelOpen||scannerOpen}
                  onClick={() => chooseFavorite(item.ingredientId,preferred?undefined:item.id,ingredient?.preferredProductId,Boolean(favoriteChoice))}/>
                <ActionMenu testId="catalogue.product.actions" cardTrigger label={t('catalogue.productActions',{name:displayName})} disabled={Boolean(form)||labelOpen||scannerOpen} actions={[
                  {testId:'catalogue.product.edit',icon:'edit',label:t('catalogue.edit'),onSelect:trigger=>{productTrigger.current=trigger;setForm({kind:'product',initial:item,offerHistory:true})}},
                  {testId:'catalogue.product.delete',icon:'delete',label:t('catalogue.delete'),danger:true,onSelect:trigger=>{deleteTrigger.current=trigger;setRemoveError('');setRemove({kind:'product',id:item.id,name:displayName})}},
                ]}/>
              </div>
            </div>
            <div className={styles.productMeta}>
              {ingredient&&<div className={styles.badges}><Badge tone="success">{t('catalogue.linkedIngredient',{name:ingredientPresentation(ingredient,locale).name})}</Badge></div>}
              <p>{item.packageQty !== undefined ? item.packageQty / 1000 + ' ' + unitLabel(t,item.packageUnit) : t('catalogue.loose')}</p>
              {item.gtin14 && <small>GTIN: {displayGTIN(item.gtin14)}</small>}
              <ProductPhotoCredit photoId={item.photoId} repository={repository}/>
              <div className={styles.badges}>
                <NutritionBadge nutrition={displayNutrition.nutrition} estimated={displayNutrition.inherited.length>0||Boolean(displayNutrition.alternate)}/>{!presentation.generated&&<OriginalLanguageBadge kind="product" id={item.id} field="name" text={item.name}/>}
                {(displayNutrition.inherited.length>0||displayNutrition.alternate)&&<Badge tone="info">{t('catalogue.nutritionEstimate')}</Badge>}
              </div>
            </div>
            <NutritionDetails {...displayNutrition} product={item} ingredient={ingredient}/>
          </li>
        })}</ul></>}
      </>,[ready,ingredients,products,error,contentView,visibleIngredients,visibleProducts,form,labelOpen,scannerOpen,repository,chooseFavorite,favoriteChoices,t,locale])
  const initialReady=useInitialSectionReady(Boolean(error||ready&&ingredients&&products))
  return <section data-section-content data-section-ready={initialReady} className={styles.screen} aria-label={t('catalogue.screen')} aria-busy={actionCount>0}>
    <div className={styles.catalogIntro} data-testid="catalogue-header">
      <div className={styles.introHeading}><h2>{t('catalogue.title')}</h2><InfoBadgePopover variant="question" label={t('catalogue.ingredientsProducts')}>{t('catalogue.intro')}</InfoBadgePopover></div>
      <SearchField testId="catalogue.list.search" label={t('catalogue.search')} hint={t('catalogue.searchHint')} value={query} onChange={setQuery} inputRef={catalogueSearch}/>
      <SegmentedControl label={t('catalogue.view')} testId="tour-products-tabs" value={view} onChange={setView} options={[{value:'ingredient',label:t('catalogue.ingredientCount',{value:ingredients?visibleIngredients.length:'—'})},{value:'product',label:t('catalogue.productCount',{value:products?visibleProducts.length:'—'})}]}/>
      <div className={styles.toolbarActions} data-testid="catalogue-actions">
        <ActionMenu label={t('catalogue.add')} textTrigger={{icon:'add',testId:'tour-products-add'}} disabled={!ready||!ingredients||!products||Boolean(form)||labelOpen||scannerOpen} actions={[
          {testId:'catalogue.list.ingredient',icon:'brand',label:t('catalogue.addIngredient'),onSelect:trigger=>{ingredientTrigger.current=trigger;setForm({kind:'ingredient'})}},
          {testId:'catalogue.list.product',icon:'products',label:t('catalogue.addProduct'),disabled:!ingredients,onSelect:trigger=>{productTrigger.current=trigger;setForm({kind:'product'})}},
        ]}/>
        <Button data-testid="catalogue.list.scanner" variant="outlined" icon="scanner" aria-label={t('catalogue.scanProduct')} disabled={!ready || !ingredients || Boolean(form) || labelOpen || scannerOpen} onClick={event=>{productTrigger.current=event.currentTarget;setScannerOpen(true)}}>{t('catalogue.scan')}</Button>
        <Button data-testid="catalogue.list.label" variant="outlined" icon="camera" aria-label={t('catalogue.recognizeLabel')} disabled={!ready || !ingredients || scannerOpen || Boolean(form) || labelOpen} onClick={event=>{productTrigger.current=event.currentTarget;setLabelOpen(true)}}>{t('catalogue.label')}</Button>
      </div>
    </div>
    {error && <p role={ready?undefined:"alert"} className={styles.error}>{renderMessage(t,error)}</p>}
    {form?.kind === 'ingredient' && <IngredientFormDialog key={form.initial?.id ?? (form.copy ? 'copy' : 'new')} portal={false}
      repository={repository} returnFocusRef={ingredientTrigger} fallbackFocusRef={catalogueSearch} initial={form.initial} copy={form.copy}
      onSaved={()=>{setView('ingredient');setQuery('');setForm(null)}} cancel={()=>setForm(null)}/>}
    {form?.kind === 'product' && <ProductFormDialog repository={repository} key={form.initial?.id??'new-product'} title={form.initial?t('catalogue.editProduct'):t('catalogue.newProduct')} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch} lookupLocal={gtin=>repository.findByBarcode(gtin)} initialGtin={form.initialGtin} initialLabel={form.initialLabel}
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
        setView('product');setQuery('');setForm(null);notify(message('catalogue.productSaved'))
      }} cancel={()=>setForm(null)} />}
    {historyOffer&&!form&&<ProductHistoryCorrectionDialog repository={historyOffer.repository} productId={historyOffer.productId} title={historyOffer.title} initial={historyOffer.rows} onCancel={()=>setHistoryOffer(null)} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch}/>}
    {labelOpen && <EntityDialogShell testId="catalogue.label.dialog" title={t('catalogue.ocrTitle')} portal={false} returnFocusRef={productTrigger} fallbackFocusRef={catalogueSearch}
      dirtyOnClose={dialog=>labelDirty.current||Boolean(dialog.querySelector('[data-ocr-draft][data-draft-dirty="true"]'))} onCancel={()=>setLabelOpen(false)} closeLabel={t('catalogue.closeOcr')}>
      <Suspense fallback={<p role="status">{t('catalogue.openingOcr')}</p>}>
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
    {remove && <dialog ref={confirm} className={styles.deleteDialog} aria-label={t('catalogue.deleteTitle')} aria-busy={removeBusy} onCancel={event=>{event.preventDefault();if(!removeBusy)cancelDelete()}}>
      <h3>{t('catalogue.confirmDelete')}</h3><p>{t('catalogue.deleteMessage',{name:remove.name})}</p>
      {removeError&&<p className={styles.error}>{renderMessage(t,removeError)}</p>}
      <div className={styles.actions}><Button data-testid="catalogue.catalogueScreen.delete" variant="danger" icon="delete" disabled={removeBusy} onClick={()=>void confirmDelete()}>{t('catalogue.delete')}</Button><Button data-testid="catalogue.delete.cancel" data-safe-cancel variant="secondary" disabled={removeBusy} onClick={cancelDelete}>{t('common.cancel')}</Button></div>
    </dialog>}
    {viewPending&&<SectionSkeleton section="products" label={t('shell.loadingData')} bodyOnly/>}
    <div className={styles.listContent} hidden={viewPending} inert={viewPending} aria-busy={viewPending}>{list}</div>
  </section>
}
