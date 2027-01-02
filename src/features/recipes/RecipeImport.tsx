import {OriginalLanguageEditor,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {productPresentation} from '../../i18n/content/products'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, markFieldError } from '../../ui/formValidation'
import { useNotify } from '../../ui/notify'
import { useOperationReport } from '../../app/operations'
import {useQuestion} from '../../ui/QuestionDialog'
import { previewCatalogueItem } from '../../infrastructure/recipes/resolve'
import { productSizeMatches } from '../../infrastructure/import/matching'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {useLocale} from '../../i18n/react'
import {formatNumber} from '../../i18n/translate'
import type {Translate,MessageKey} from '../../i18n/types'
import type {BuiltInLocale} from '../../i18n/locale'
import {message,messageWith,renderMessage,type MessageInput,type MessageDescriptor} from '../../i18n/message'
import {aiImportError} from './importMessages'
import {recipeDomainMessage,recipeFailureMessage} from './recipeMessages'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionTotals } from '../../domain/nutrition'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import {normalizeQuantity,isPositiveQuantityAmount,type InputUnit} from '../../domain/quantities'
import { RECIPE_CATEGORIES, type RecipeCategory, type ResolvedRecipe } from '../../domain/recipes'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import { AI_RECIPE_PROMPT_V2, AI_RECIPE_PROMPT_V2_EN, MAX_AI_JSON_BYTES, fetchAiRecipeJson, parseAiRecipeJson, parsePastedAiRecipeJson, aiRecipeImportDraft, type AiRecipe } from '../../infrastructure/import/aiRecipe'
import { Icon, type IconName } from '../../app/Icon'
import { trackAppOperation } from '../../app/updateGuard'
import { beginDiagnostic } from '../../infrastructure/diagnostics/journal'
import {
  parseRecipeText, reviewImportedDraft,
  type ExtractedItem, type ImportedRecipeDraft, type ImportedRowDecision, type ImportedUnit,
} from '../../infrastructure/import'
import styles from './RecipeImport.module.css'
import { Badge, Button, ExpansionItem } from '../../ui/components'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { ingredientOptions } from '../catalogue/ingredientOptions'
import { IngredientFormDialog, ProductFormDialog } from '../catalogue/CatalogueScreen'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'

const units={g:'importText.unit.g',kg:'importText.unit.kg',ml:'importText.unit.ml',l:'importText.unit.l',pcs:'importText.unit.pcs',package:'importText.unit.package',percent:'importText.unit.percent'} as const satisfies Record<InputUnit,MessageKey>

type RowMode = 'calculate'|'kept'|'removed'
interface RowState {
  ingredientId:string
  productId:string
  amount:string
  unit:ImportedUnit|''
  mode:RowMode
  reason:string
  confirmPackageSizeCorrection:boolean
  crossCheckAccepted:boolean
  provenance:'source'|'user'|'verified-reference'|'estimate'
  conversionNote?:string
}
const allUnits={...units,tbsp:'recipeIntegration.unit.tbsp',tsp:'recipeIntegration.unit.tsp',glass:'recipeIntegration.unit.glass',pinch:'recipeIntegration.unit.pinch',clove:'recipeIntegration.unit.clove',slice:'recipeIntegration.unit.slice',sprig:'recipeIntegration.unit.sprig',other:'recipeIntegration.unit.other',unknown:'recipeIntegration.unknown'} as const satisfies Record<ImportedUnit,MessageKey>
export function displayIntentUnit(unit:string|undefined,t:Translate){
  return unit&&Object.hasOwn(allUnits,unit)?t(allUnits[unit as ImportedUnit]):unit??''
}
export type RecipeImportTitleKey='recipeIntegration.review'|'recipeIntegration.ai'|'recipeIntegration.complete'|'recipeIntegration.import'
const domainImportError = recipeDomainMessage
class WizardIssue extends Error{
  constructor(readonly descriptor:MessageDescriptor){super(descriptor.key)}
}
function quantitativeUnit(unit:RowState['unit']):unit is InputUnit{return unit!==''&&Object.hasOwn(units,unit)}
function initialRow(source:ExtractedItem):RowState{
  const ambiguous=source.issues.some(issue=>issue.code==='ambiguous-amount')
  const range=source.range
  const suggested=range?String(range.min/2+range.max/2):source.amountText??''
  return {ingredientId:source.matchStatus==='exact'?source.ingredientId??'':'',productId:source.matchStatus==='exact'?source.productId??'':'',
    amount:ambiguous?'':suggested,unit:source.unit??'',mode:'calculate',reason:'',confirmPackageSizeCorrection:false,
    crossCheckAccepted:!source.quantityCrossCheck,provenance:range?'estimate':'source'}
}
function sourceName(source:ExtractedItem,t:Translate){const value=source.name?.trim()||source.rawText.trim()||t('recipeIntegration.ingredient');return value.length>120?value.slice(0,120)+'…':value}
function displayAmount(row:RowState,source:ExtractedItem,t:Translate,locale:BuiltInLocale){
  if(row.amount.trim())return row.amount+(row.unit?' '+((locale==='ru'&&row.unit===source.unit&&source.rawUnitText)||displayIntentUnit(row.unit,t)):'')
  return source.quantity?.kind==='to_taste'?t('recipeIntegration.taste'):t('recipeIntegration.noAmount')
}
function describeQuantity(quantity:NonNullable<ExtractedItem['quantity']>,unit:ImportedUnit|null,t:Translate){
  const label=unit?' '+displayIntentUnit(unit,t):''
  return quantity.kind==='exact'?String(quantity.value)+label:quantity.kind==='range'?String(quantity.min)+'–'+String(quantity.max)+label:quantity.kind==='to_taste'?t('recipeIntegration.taste'):t('recipeIntegration.unspecified')
}
const quantityText=(locale:BuiltInLocale,value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
function unitFamily(unit:RowState['unit'],product?:Product){
  if(unit==='g'||unit==='kg')return 'g'
  if(unit==='ml'||unit==='l')return 'ml'
  if(unit==='pcs')return 'pcs'
  if(unit==='package'||unit==='percent')return product?.packageUnit
  return undefined
}
function usesCatalogueFactor(row:RowState,ingredients:readonly Ingredient[],products:readonly Product[]){
  const ingredient=ingredients.find(item=>item.id===row.ingredientId)
  const product=products.find(item=>item.id===row.productId)
  const family=unitFamily(row.unit,product)
  return Boolean(ingredient&&family&&family!==ingredient.baseUnit)
}
function estimateShown(source:ExtractedItem,row:RowState,ingredients:readonly Ingredient[],products:readonly Product[]){
  return row.provenance==='estimate'||row.provenance==='source'&&Boolean(source.quantity?.approximate)
    ||row.mode==='calculate'&&usesCatalogueFactor(row,ingredients,products)
}
function NutritionPreview({title,totals}:{title:string;totals:NutritionTotals}){
  const {locale,t}=useLocale()
  return <section className={styles.source} aria-label={title}><strong>{title}</strong><dl className={styles.nutritionGrid}>
    {NUTRIENT_KEYS.map(key=>{const value=totals[key];return <div key={key}><dt>{t(`recipe.nutrition.${key}`)}</dt><dd>
      {value.status==='unknown'?'—':<>{value.estimated&&<span role="img" aria-label={t('recipeIntegration.estimate')}>≈ </span>}{value.status==='partial'&&<span role="img" aria-label={t('recipeIntegration.atLeast')}>≥ </span>}{quantityText(locale,value.known)}</>}
      {value.status==='partial'&&<small>{t('recipeIntegration.nutritionPartial')}</small>}{value.status==='unknown'&&<small>{t('recipeIntegration.unknown')}</small>}
    </dd></div>})}
  </dl></section>
}
function incompleteNutritionCount(recipe:ResolvedRecipe){
  const affected=new Set((recipe.ingredientIntents??[]).filter(item=>item.status==='kept_unresolved').map(item=>item.id))
  // A warning about an unsuccessful higher-priority source is not a missing
  // nutrient if another source supplied it. Count actual incomplete items.
  for(const item of recipe.items){
    const isolated=calculateNutrition({servings:1,items:[item]})
    if(!isolated.ok){affected.add(item.id);continue}
    const totals=isolated.value.whole
    if(NUTRIENT_KEYS.some(key=>totals[key].status!=='complete'))affected.add(item.id)
  }
  const aggregate=calculateNutrition(recipe)
  if(aggregate.ok)for(const warning of aggregate.value.warnings){
    // Aggregate overflow may happen even when an isolated item is valid.
    if(warning.reason==='missing-data'||warning.reason==='overflow'&&aggregate.value.whole[warning.nutrient].status!=='complete')affected.add(warning.itemId)
  }
  return affected.size
}
function decision(source:ExtractedItem,row:RowState,ingredients:readonly Ingredient[],products:readonly Product[]):ImportedRowDecision|null{
  if(row.mode==='removed')return row.reason.trim()?{rowId:source.id,confirmed:true,excluded:true,reason:row.reason.trim()}:null
  if(!row.crossCheckAccepted)return null
  if(row.mode==='kept')return {rowId:source.id,confirmed:true,keptUnresolved:true,
    ...(row.ingredientId?{ingredientId:row.ingredientId}:{}),...(row.productId?{productId:row.productId}:{}),
    ...(row.amount.trim()?{amount:row.amount}:{}),...(row.unit?{unit:row.unit}:{}),provenance:row.provenance}
  if(!row.ingredientId||!row.amount.trim()||!quantitativeUnit(row.unit))return null
  return {rowId:source.id,confirmed:true,ingredientId:row.ingredientId,...(row.productId?{productId:row.productId}:{}),
    amount:row.amount,unit:row.unit,provenance:usesCatalogueFactor(row,ingredients,products)?'estimate':row.provenance,...(row.confirmPackageSizeCorrection?{confirmPackageSizeCorrection:true}:{})}
}
function productLabel(product: Product,t:Translate,locale:BuiltInLocale,ingredient?:Ingredient): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? t('importText.packageDisplay',{count:product.packageQty/1000,unit:displayIntentUnit(product.packageUnit,t)}) : t('importText.bulk')
  return [productPresentation(product,ingredient,locale).name, product.brand, size].filter(Boolean).join(' · ')
}

function parsePositive(value: string): number {
  const text = value.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN
}

function gramsText(milli:number){const fraction=String(milli%1000).padStart(3,'0').replace(/0+$/,'');return String(Math.floor(milli/1000))+(fraction?'.'+fraction:'')}

/** Explicit row-local measurement: never a new global catalogue coefficient.
 * The existing quantity domain handles exact fractions and milli rounding. */
function PieceMassRemedy({amount,target='g',onApply}:{amount:string;target?:'g'|'ml';onApply:(value:string,note:string,estimated:boolean)=>void}){
  const {t}=useLocale()
  const [mode,setMode]=useState<'total'|'measured'|'estimated'>('total')
  const [mass,setMass]=useState('')
  const [error,setError]=useState<MessageInput|null>(null)
  const input=useRef<HTMLInputElement>(null),notify=useNotify()
  const id=useId(),errorId=id+'-error'
  function apply(){
    const weight=parsePositive(mass)
    if(!Number.isFinite(weight)||weight<=0){const issue=message(target==='g'?'recipeIntegration.massPositive':'recipeIntegration.volumePositive');setError(issue);notify(issue,'error');input.current?.focus({preventScroll:true});return}
    const result=mode==='total'?normalizeQuantity({amount:mass,unit:target},{baseUnit:target}):normalizeQuantity({amount,unit:'pcs'},{baseUnit:'g',pieceWeightG:weight})
    if(!result.ok||result.value.milli<=0){const issue=result.ok?message(target==='g'?'recipeIntegration.massNonzero':'recipeIntegration.volumeNonzero'):domainImportError(result.error);setError(issue);notify(issue,'error');input.current?.focus({preventScroll:true});return}
    const grams=gramsText(result.value.milli)
    const note=mode==='total'?t(target==='g'?'recipeIntegration.massTotalNote':'recipeIntegration.volumeTotalNote',{amount:grams}):t(mode==='estimated'?'recipeIntegration.massEachEstimatedNote':'recipeIntegration.massEachMeasuredNote',{amount,mass:mass.trim(),grams})
    onApply(grams,note,mode==='estimated')
  }
  return <section className={styles.massRemedy} aria-label={t(target==='g'?'recipeIntegration.massAria':'recipeIntegration.volumeAria')}>
    <p className={styles.hint}>{t('recipeIntegration.massHint')}</p>
    <FloatingLabel caption={t('recipeIntegration.massMethod')}><select data-testid="recipes.recipeImport.massEstimated" value={mode} onChange={event=>{setMode(event.target.value as typeof mode);setMass('');setError(null)}}>
      <option value="total">{t(target==='g'?'recipeIntegration.massTotal':'recipeIntegration.volumeTotal')}</option>{amount&&target==='g'&&<><option value="measured">{t('recipeIntegration.massMeasured')}</option><option value="estimated">{t('recipeIntegration.massEstimated')}</option></>}
    </select></FloatingLabel>
    <FloatingLabel caption={<>{t(mode==='total'?(target==='g'?'recipeIntegration.massGrams':'recipeIntegration.volumeMl'):'recipeIntegration.massEach')}</>}><input data-testid="recipes.import.pieceMass" id={id} ref={input} value={mass} inputMode="decimal" aria-invalid={Boolean(error)} aria-describedby={error?errorId:undefined} onChange={event=>{setMass(event.target.value);setError(null)}} placeholder={t('recipeIntegration.enterValue')} />
      {error&&<small id={errorId} className="mf-field-error">{renderMessage(t,error)}</small>}
    </FloatingLabel>
    <Button data-testid="recipes.recipeImport.applyVolume" variant="tonal" icon="check" onClick={apply}>{t(target==='g'?'recipeIntegration.applyMass':'recipeIntegration.applyVolume')}</Button>
  </section>
}

function IngredientStep({source,row,ingredients,products,catalogueRepository,change}:{
  source:ExtractedItem;row:RowState;ingredients:readonly Ingredient[];products:readonly Product[];
  catalogueRepository:CatalogueRepository;change:(row:RowState)=>void
}){
  const {t,locale}=useLocale()
  const entityTrigger=useRef<HTMLButtonElement|null>(null)
  const [createEntity,setCreateEntity]=useState<'ingredient'|'product'|null>(null)
  const [showProduct,setShowProduct]=useState(Boolean(row.productId))
  const [measure,setMeasure]=useState(false)
  const notify=useNotify()
  const ask=useQuestion()
  const reasonKeys=['reasonWrong','reasonRepeat','reasonNotIngredient','reasonUnneeded','reasonOther'] as const
  const [removeReason,setRemoveReason]=useState<typeof reasonKeys[number]>('reasonWrong')
  const [customReason,setCustomReason]=useState('')
  const packageMode=row.unit==='package'||row.unit==='percent'
  const ingredient=ingredients.find(item=>item.id===row.ingredientId)
  const product=products.find(item=>item.id===row.productId)
  const productOptions:SearchOption[]=[{value:'',label:t('importText.noProduct')},...products.filter(item=>ingredients.some(v=>v.id===item.ingredientId)).map(item=>({value:item.id,label:productLabel(item,t,locale,ingredients.find(v=>v.id===item.ingredientId)),keywords:productPresentation(item,ingredients.find(v=>v.id===item.ingredientId),locale).searchFields,group:item.ingredientId===row.ingredientId?t('recipeIntegration.productGroup'):t('recipeIntegration.otherProducts')}))]
  const estimate=estimateShown(source,row,ingredients,products)
  const crossFamily=usesCatalogueFactor(row,ingredients,products)
  const preview=row.amount&&row.ingredientId&&quantitativeUnit(row.unit)?previewCatalogueItem({id:source.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products):undefined
  const measureTarget=ingredient?.baseUnit==='ml'?'ml':'g'
  const mismatch=Boolean(packageMode&&product&&source.packageSize&&!productSizeMatches(product,source.packageSize))
  const conflict=source.quantityCrossCheck
  function edit(patch:Partial<RowState>){change({...row,...patch})}
  function selectProduct(item:Product){edit({ingredientId:item.ingredientId,productId:item.id,confirmPackageSizeCorrection:false})}
  function chooseExtracted(which:'structured'|'extracted'){
    if(!conflict)return
    const q=conflict[which]
    const unit=which==='structured'?conflict.structuredUnit:conflict.extractedUnit
    edit({crossCheckAccepted:true,amount:q.kind==='exact'?(which==='extracted'?conflict.extractedAmountText??String(q.value):String(q.value)):q.kind==='range'?String(q.min!/2+q.max!/2):'',unit:unit??'',provenance:q.kind==='range'||q.approximate&&!source.quantity?.approximate?'estimate':'source'})
  }
  async function remove(){
    const reason=removeReason==='reasonOther'?customReason.trim():t(`recipeIntegration.${removeReason}`)
    if(!reason){notify(message('recipeIntegration.reasonRequired'),'error');return}
    if(await ask({title:message('recipeIntegration.removeRecipeQuestion'),message:source.rawText,confirmLabel:message('recipeIntegration.remove'),cancelLabel:message('recipeIntegration.keep')}))edit({mode:'removed',reason})
  }
  return <section className={styles.stepFields} aria-label={t('recipeIntegration.reviewIngredient')}>
    <div className={styles.source}><small>{t('recipeIntegration.inRecipe')}</small><p data-selectable-text className={styles.raw}>{source.rawText}</p>
      {source.section&&<small>{source.section}</small>}{source.note&&<small>{source.note}</small>}
    </div>
    {source.componentIndex!==undefined&&source.componentIndex>0&&<Badge tone="success">{t('recipeIntegration.separateComponent')}</Badge>}
    {source.issues.some(issue=>issue.code==='ambiguous-amount')&&<p className={styles.warning}>{t('recipeIntegration.ambiguousAmount')}</p>}
    {source.issues.some(issue=>issue.code==='duplicate-source-fragment')&&<p className={styles.warning}>{t('recipeIntegration.duplicate')}</p>}
    {row.mode==='removed'?<><Badge tone="info">{t('recipeIntegration.removed')}</Badge><p>{row.reason}</p><Button data-testid="recipes.recipeImport.restoreIngredient" variant="tonal" icon="undo" onClick={()=>edit({mode:'calculate',reason:''})}>{t('recipeIntegration.restoreIngredient')}</Button></>:<>
    <SearchSelect testId="recipes.recipeImport.findCatalogue" id="import-ingredient" label={t('recipeIntegration.ingredient')} value={row.ingredientId} options={ingredientOptions(ingredients,source.candidateIds,locale)} placeholder={t('recipeIntegration.findCatalogue')}
      createLabel={t('recipeIntegration.createIngredient')} onCreate={trigger=>{entityTrigger.current=trigger;notify(message('recipeIntegration.independentCard'),'info');setCreateEntity('ingredient')}}
      onChange={ingredientId=>edit({ingredientId,productId:'',confirmPackageSizeCorrection:false})}/>
    <p className={styles.match}>{t(source.matchStatus==='exact'?'recipeIntegration.exactMatch':row.ingredientId?'recipeIntegration.selectedCatalogue':'recipeIntegration.chooseOrKeep')}</p>
    {conflict&&!row.crossCheckAccepted&&<div className={styles.warning}><p>{t(conflict.status==='recovered'?'recipeIntegration.quantityRecovered':'recipeIntegration.quantityConflict')}</p>
      <div className={styles.actions}><Button data-testid="recipes.recipeImport.fromData" variant="outlined" onClick={()=>chooseExtracted('structured')}>{t('recipeIntegration.fromData',{value:describeQuantity(conflict.structured,conflict.structuredUnit??null,t)})}</Button><Button data-testid="recipes.recipeImport.fromText" variant="tonal" onClick={()=>chooseExtracted('extracted')}>{t('recipeIntegration.fromText',{value:describeQuantity(conflict.extracted,conflict.extractedUnit??null,t)})}</Button></div>
      <Button data-testid="recipes.recipeImport.enterManually" variant="text" onClick={()=>edit({crossCheckAccepted:true,amount:'',unit:'',provenance:'user'})}>{t('recipeIntegration.enterManually')}</Button>
    </div>}
    {source.range&&<><p className={styles.warning}>{t('recipeIntegration.rangeHint')}</p>
      <div className={styles.actions}>{[source.range.min,source.range.min/2+source.range.max/2,source.range.max].filter((v,i,a)=>a.indexOf(v)===i).map(value=><Button data-testid="recipes.import.amountCandidate" key={value} variant={Number(row.amount.replace(',','.'))===value?'tonal':'outlined'} onClick={()=>edit({amount:String(value),unit:source.unit??row.unit,crossCheckAccepted:!conflict||row.crossCheckAccepted,provenance:'estimate'})}>{quantityText(locale,value)} {displayIntentUnit(source.unit??undefined,t)}</Button>)}</div></>}
    {source.quantity?.approximate&&<Badge tone="info">{t('recipeIntegration.approximateSource')}</Badge>}
    {source.quantity?.kind==='to_taste'&&<Badge tone="info">{t('recipeIntegration.amountTaste')}</Badge>}
    {source.quantity?.kind==='unspecified'&&<p className={styles.warning}>{t('recipeIntegration.amountMissingHint')}</p>}
    {source.range&&row.amount&&row.unit===source.unit&&(Number(row.amount.replace(',','.'))>source.range.max||Number(row.amount.replace(',','.'))<source.range.min)&&<p className={styles.hint}>{t('recipeIntegration.amountChanged')}</p>}
    <div className={styles.rowGrid}>
      <FloatingLabel caption={t('recipeIntegration.quantity')}><input data-testid="recipes.import.amount" id="import-amount" value={row.amount} onChange={event=>edit({amount:event.target.value,provenance:'user',conversionNote:undefined})} placeholder={t('recipeIntegration.enterValue')} autoComplete="off"/></FloatingLabel>
      <FloatingLabel caption={t('recipeIntegration.unit')}><select data-testid="recipes.recipeImport.unit" id="import-unit" value={row.unit} onChange={event=>{const unit=event.target.value as RowState['unit'];edit({unit,amount:!row.unit||row.unit===unit?row.amount:'',provenance:'user',conversionNote:undefined,confirmPackageSizeCorrection:false})}}>
        <option value="">{t('recipeIntegration.choose')}</option>{Object.keys(allUnits).map(id=><option key={id} value={id}>{displayIntentUnit(id,t)}</option>)}</select></FloatingLabel>
    </div>
    {preview?.ok&&<div className={styles.source}><Badge tone={estimate?'info':'success'}>{t(estimate?'recipeIntegration.estimateForCalculation':'recipeIntegration.calculatedAmount')}</Badge><p>{estimate&&<span role="img" aria-label={t('recipeIntegration.quantityEstimate')}>≈ </span>}<span>{quantityText(locale,preview.value.normalizedQty.milli/1000)} {displayIntentUnit(preview.value.normalizedQty.unit,t)}</span></p>
      {crossFamily?<ExpansionItem data-testid="recipes.recipeImport.calculationDetails" heading={t('recipeIntegration.calculationDetails')}>
        {preview.value.conversionFactors.densityGPerMl!==undefined&&<p>{t('recipeIntegration.density',{value:quantityText(locale,preview.value.conversionFactors.densityGPerMl)})}</p>}
        {preview.value.conversionFactors.pieceWeightG!==undefined&&<p>{t('recipeIntegration.pieceWeight',{value:quantityText(locale,preview.value.conversionFactors.pieceWeightG)})}</p>}
        <small>{t('recipeIntegration.factorEstimate')}</small>
      </ExpansionItem>:preview.value.packageBasis?<small>{t('recipeIntegration.packageBasis',{amount:quantityText(locale,preview.value.packageBasis.quantity.milli/1000),unit:displayIntentUnit(preview.value.packageBasis.quantity.unit,t)})}</small>:row.unit!==preview.value.normalizedQty.unit?<small>{t('recipeIntegration.exactConversion')}</small>:null}</div>}
    {!preview?.ok&&row.amount&&row.unit&&<p className={styles.warning}>{!quantitativeUnit(row.unit)?t('recipeIntegration.householdMeasure'):preview&&!preview.ok?renderMessage(t,domainImportError(preview.error)):t('recipeIntegration.chooseForCalculation')}</p>}
    {(row.unit==='pcs'&&ingredient?.baseUnit==='g'||row.unit&&row.unit!==measureTarget&&(!preview?.ok||measure))&&<Button data-testid="recipes.recipeImport.enterMass" variant="text" onClick={()=>setMeasure(value=>!value)}>{t(measure?'recipeIntegration.hideRefinement':measureTarget==='ml'?'recipeIntegration.enterVolume':'recipeIntegration.enterMass')}</Button>}
    {measure&&<PieceMassRemedy amount={row.unit==='pcs'?row.amount:''} target={measureTarget} onApply={(grams,note,estimated)=>{edit({amount:grams,unit:measureTarget,mode:'calculate',provenance:estimated?'estimate':'user',conversionNote:note,confirmPackageSizeCorrection:false});setMeasure(false)}}/>}
    {row.conversionNote&&<p className={styles.hint}>{row.conversionNote}</p>}
    {packageMode||showProduct?<SearchSelect testId="recipes.recipeImport.noProduct" id="import-product" label={t('recipeIntegration.specificPackage')} required={packageMode&&row.mode==='calculate'} options={productOptions} value={row.productId} placeholder={t('importText.noProduct')}
      createLabel={t('recipeIntegration.createProduct')} onCreate={trigger=>{entityTrigger.current=trigger;notify(message('recipeIntegration.independentCard'),'info');setCreateEntity('product')}} onChange={id=>{const found=products.find(item=>item.id===id);if(found)selectProduct(found);else edit({productId:'',confirmPackageSizeCorrection:false})}}/>:
      <Button data-testid="recipes.recipeImport.specifyPackage" variant="text" icon="add" onClick={()=>setShowProduct(true)}>{t('recipeIntegration.specifyPackage')}</Button>}
    {mismatch&&<label className={styles.check}><input data-testid="recipes.recipeImport.confirmPackageDifference" id="import-package" type="checkbox" checked={row.confirmPackageSizeCorrection} onChange={event=>edit({confirmPackageSizeCorrection:event.target.checked})}/>{t('recipeIntegration.confirmPackageDifference')}</label>}
    <div className={styles.options}>
      <Button data-testid="recipes.recipeImport.includeCalculation" variant={row.mode==='calculate'?'tonal':'outlined'} aria-pressed={row.mode==='calculate'} onClick={()=>edit({mode:'calculate'})}>{t('recipeIntegration.includeCalculation')}</Button>
      <Button data-testid="recipes.recipeImport.keepUncalculated" variant={row.mode==='kept'?'tonal':'outlined'} aria-pressed={row.mode==='kept'} onClick={()=>edit({mode:'kept'})}>{t(source.quantity?.kind==='to_taste'?'recipeIntegration.keepTaste':'recipeIntegration.keepUncalculated')}</Button>
    </div>
    <ExpansionItem data-testid="recipes.import.removeDisclosure" heading={t('recipeIntegration.removeFromRecipe')}><FloatingLabel caption={t('recipeIntegration.reason')}><select data-testid="recipes.recipeImport.reason" value={removeReason} onChange={event=>setRemoveReason(event.target.value as typeof reasonKeys[number])}>{reasonKeys.map(value=><option key={value} value={value}>{t(`recipeIntegration.${value}`)}</option>)}</select></FloatingLabel>
      {removeReason==='reasonOther'&&<FloatingLabel caption={t('recipeIntegration.comment')}><input data-testid="recipes.recipeImport.comment" value={customReason} onChange={event=>setCustomReason(event.target.value)}/></FloatingLabel>}
      <Button data-testid="recipes.recipeImport.removeFromRecipe" variant="danger" icon="delete" onClick={()=>void remove()}>{t('recipeIntegration.removeFromRecipe')}</Button></ExpansionItem>
    </>}
    {createEntity==='ingredient'&&<IngredientFormDialog title={t('importText.newIngredient')} repository={catalogueRepository} returnFocusRef={entityTrigger} cancel={()=>setCreateEntity(null)} onSaved={saved=>{edit({ingredientId:saved.id,productId:'',confirmPackageSizeCorrection:false});setCreateEntity(null)}}/>}
    {createEntity==='product'&&<ProductFormDialog portal title={t('importText.newProduct')} repository={catalogueRepository} returnFocusRef={entityTrigger} initialIngredientId={row.ingredientId} ingredients={[...ingredients]}
      lookupLocal={code=>catalogueRepository.findByBarcode(code)} cancel={()=>setCreateEntity(null)} save={async(draft,photo)=>{const saved=await catalogueRepository.saveProduct(draft,photo);selectProduct(saved);setCreateEntity(null);notify(message('importText.productSaved'))}}/>}
  </section>
}

type Screen='source'|'text'|'ai'|'json'|'file'|'link'|'select'|'meta'|'ingredient'|'navigator'|'summary'|'success'
const methods=[
  {screen:'text',title:'recipeIntegration.methodText',description:'recipeIntegration.methodTextHint',icon:'recipes'},
  {screen:'ai',title:'recipeIntegration.methodAI',description:'recipeIntegration.methodAIHint',icon:'sparkles'},
  {screen:'file',title:'recipeIntegration.methodFile',description:'recipeIntegration.methodFileHint',icon:'upload'},
  {screen:'link',title:'recipeIntegration.methodLink',description:'recipeIntegration.methodLinkHint',icon:'external-link'},
] as const satisfies readonly {screen:Screen;title:MessageKey;description:MessageKey;icon:IconName}[]

/** One active step, ID-keyed decisions, no persistence before final save. */
export function RecipeImport({ingredients,products,catalogueRepository=catalogue,initialDraft,initialMethod='source',originPreview,onStageTitleChange,onSave,onCommitted,onCancel,onDirtyChange,onComplete}:{
  ingredients:readonly Ingredient[];products:readonly Product[];catalogueRepository?:CatalogueRepository
  initialDraft?:ImportedRecipeDraft;initialMethod?:'source'|'ai';originPreview?:ReactNode;onStageTitleChange:(title:RecipeImportTitleKey)=>void
  onSave:(recipe:ResolvedRecipe)=>Promise<StoredRecipe>;onCommitted:(recipe:StoredRecipe)=>void
  onCancel:()=>void;onDirtyChange:(dirty:boolean)=>void;onComplete:(recipe:StoredRecipe)=>void
}){
  const {t,locale}=useLocale()
  const prompt=locale==='en'?AI_RECIPE_PROMPT_V2_EN:AI_RECIPE_PROMPT_V2
  const [screen,setScreen]=useState<Screen>(initialDraft?'meta':initialMethod)
  const [draft,setDraft]=useState<ImportedRecipeDraft|null>(initialDraft??null)
  const [raw,setRaw]=useState(initialDraft?.rawText??'')
  const [json,setJson]=useState('')
  const [url,setUrl]=useState('')
  const [entries,setEntries]=useState<AiRecipe[]>([])
  const [storedIndices,setStoredIndices]=useState<number[]>([])
  const [selected,setSelected]=useState<number|null>(null)
  const [title,setTitle]=useState(initialDraft?.title??'')
  const [servings,setServings]=useState(initialDraft?.servings==null?'':String(initialDraft.servings))
  const [category,setCategory]=useState<RecipeCategory|null>(initialDraft?.category??null)
  const [instructions,setInstructions]=useState([initialDraft?.instructions,initialDraft?.notes].filter(Boolean).join('\n\n'))
  const originalLanguages=useOriginalTextLanguages({kind:'recipe'})
  const languageFields=[{field:'title' as const,label:t('recipeIntegration.name'),text:title.trim()},...(instructions.trim()?[{field:'instructions' as const,label:t('recipeIntegration.instruction'),text:instructions.trim()}]:[])]
  const [rows,setRows]=useState<Record<string,RowState>>(()=>Object.fromEntries(initialDraft?.items.map(item=>[item.id,initialRow(item)])??[]))
  const [confirmed,setConfirmed]=useState<Record<string,true>>({})
  const [activeId,setActiveId]=useState('')
  const [returnTo,setReturnTo]=useState<'meta'|'ingredient'|'summary'>('meta')
  const [busy,setBusy]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState<MessageInput|null>(null)
  const [saved,setSaved]=useState<StoredRecipe|null>(null)
  const [recipeId,setRecipeId]=useState(()=>crypto.randomUUID())
  const controller=useRef<AbortController|null>(null)
  const generation=useRef(0)
  const submitLock=useRef(false)
  const heading=useRef<HTMLHeadingElement>(null)
  const scope=useRef<HTMLDivElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const lastSource=useRef<Screen>(initialMethod)
  const notify=useNotify(),ask=useQuestion()
  const items=draft?.items??[]
  const active=items.find(item=>item.id===activeId)
  const index=items.findIndex(item=>item.id===activeId)
  const checked=items.filter(item=>confirmed[item.id]).length
  const firstPending=items.find(item=>!confirmed[item.id])
  const unresolved=items.filter(item=>rows[item.id]?.mode==='kept')
  const dirty=Boolean(screen!=='success'&&(draft||entries.length>storedIndices.length||raw.trim()||json.trim()||url.trim())||screen==='success'&&entries.length>storedIndices.length)
  useEffect(()=>onDirtyChange(dirty),[dirty,onDirtyChange])
  useEffect(()=>()=>{generation.current++;controller.current?.abort()},[])
  useEffect(()=>{heading.current?.focus({preventScroll:true});if(scroll.current)scroll.current.scrollTop=0},[screen,activeId])
  useOperationReport({label:title.trim()?t('importText.operationNamed',{name:title.trim().slice(0,100)}):t('recipeIntegration.import'),dirty,status:saving||busy?'running':error?'error':draft?'ready':'draft'})
  const stage=['meta','ingredient','navigator','summary'].includes(screen)
  const canResume=Boolean(draft||entries.length>storedIndices.length)&&['source','text','json','file','link','ai'].includes(screen)
  useEffect(()=>onStageTitleChange(stage?'recipeIntegration.review':screen==='ai'?'recipeIntegration.ai':screen==='success'?'recipeIntegration.complete':'recipeIntegration.import'),[stage,screen,onStageTitleChange])
  const progress=screen==='meta'?0:checked
  const removedCount=items.filter(item=>rows[item.id]?.mode==='removed').length
  const summaryReview=screen==='summary'&&draft&&checked===items.length?reviewImportedDraft(draft,{recipeId,title,servings:servings.trim()?parsePositive(servings):null,category,instructions,rows:items.map(item=>decision(item,rows[item.id]!,ingredients,products)).filter((item):item is ImportedRowDecision=>item!==null)},{ingredients,products}):undefined
  const summaryNutrition=summaryReview?.ok?calculateNutrition(summaryReview.value):undefined
  const missingNutrition=summaryReview?.ok?incompleteNutritionCount(summaryReview.value):unresolved.length
  function transition(next:Screen){setError(null);setScreen(next)}
  function install(next:ImportedRecipeDraft){
    if(!next.items.length)throw new WizardIssue(message('recipeIntegration.noIngredients'))
    originalLanguages.reset()
    setDraft(next);setRecipeId(crypto.randomUUID());setTitle(next.title??'');setServings(next.servings==null?'':String(next.servings));setCategory(next.category??null)
    setInstructions([next.instructions,next.notes].filter(Boolean).join('\n\n'));setRows(Object.fromEntries(next.items.map(item=>[item.id,initialRow(item)])))
    setConfirmed({});setActiveId('');setSaved(null);setReturnTo('ingredient');transition('meta')
  }
  async function replaceAllowed(){
    return !draft&&entries.length===storedIndices.length||await ask({title:message('importText.replaceTitle'),message:message('recipeIntegration.replaceAfterSuccess'),confirmLabel:message('recipeIntegration.replace'),cancelLabel:message('importText.keep')})
  }
  function cancelLoad(){generation.current++;controller.current?.abort();controller.current=null;setBusy(false)}
  async function parseText(){
    if(!raw.trim()||!await replaceAllowed())return
    cancelLoad()
    const finish=beginDiagnostic('recipes','import')
    try{const next=parseRecipeText(raw,{ingredients,products});install(next);setEntries([]);setStoredIndices([]);setSelected(null);lastSource.current='text';finish('success')}
    catch(e){finish('error','invalid');showError(e)}
  }
  function reportError(issue:MessageInput){setError(issue);notify(['json','file','link'].includes(screen)?message('recipeIntegration.jsonDetails'):issue,'error')}
  function showError(e:unknown){reportError(e instanceof WizardIssue?e.descriptor:aiImportError(e,recipeFailureMessage(e,message('recipeIntegration.readFailed'))))}
  function installEntries(next:AiRecipe[],origin:Screen){
    if(!next.length)throw new WizardIssue(message('recipeIntegration.fileEmpty'))
    // Parse/convert before replacing the previous draft.
    const first=next.length===1?aiRecipeImportDraft(next[0]!,{ingredients,products}):null
    if(first&&!first.items.length)throw new WizardIssue(message('recipeIntegration.fileNoIngredients'))
    lastSource.current=origin;setEntries(next);setStoredIndices([]);setSelected(first?0:null)
    if(first)install(first);else{setDraft(null);setActiveId('');setConfirmed({});setRows({});transition('select')}
  }
  async function parseJson(){
    if(!json.trim()||!await replaceAllowed())return
    cancelLoad();const finish=beginDiagnostic('recipes','import')
    try{installEntries(parsePastedAiRecipeJson(json),'json');finish('success')}catch(e){finish('error','invalid');showError(e)}
  }
  async function readFile(file:File|undefined){
    if(!file||!await replaceAllowed())return
    cancelLoad();const token=++generation.current;setBusy(true);setError(null)
    const finish=beginDiagnostic('recipes','import')
    try{
      if(file.size>MAX_AI_JSON_BYTES)throw new WizardIssue(message('importAi.tooLarge'))
      const text=await file.text()
      if(token!==generation.current){finish('cancelled','aborted');return}
      installEntries(parseAiRecipeJson(text),'file');finish('success')
    }catch(e){if(token===generation.current){finish('error','invalid');showError(e)}else finish('cancelled','aborted')}
    finally{if(token===generation.current)setBusy(false)}
  }
  async function readLink(){
    if(!url.trim()||!await replaceAllowed())return
    cancelLoad();const token=++generation.current;const current=new AbortController();controller.current=current;setBusy(true);setError(null)
    try{const next=await fetchAiRecipeJson(url,current.signal);if(token===generation.current&&!current.signal.aborted)installEntries(next,'link')}
    catch(e){if(token===generation.current&&!current.signal.aborted)showError(e)}
    finally{if(token===generation.current){controller.current=null;setBusy(false)}}
  }
  async function copy(value:string,label:MessageInput){try{await navigator.clipboard.writeText(value);notify(label)}catch{notify(message('recipeIntegration.copyManually'),'info')}}
  async function chooseEntry(entry:AiRecipe,i:number){if(draft&&selected===i){transition('meta');return}if(draft&&!await replaceAllowed())return;try{install(aiRecipeImportDraft(entry,{ingredients,products}));setSelected(i)}catch(e){showError(e)}}
  function openIngredient(id:string){setActiveId(id);transition('ingredient')}
  function validateMeta(){
    if(scope.current)clearFieldError(scope.current)
    if(!title.trim()){const issue=message('importText.enterTitle');reportError(issue);const panel=scope.current,target=panel?.querySelector<HTMLElement>('#import-title');if(panel&&target)markFieldError(panel,target,issue);return false}
    if(servings.trim()&&(!Number.isFinite(parsePositive(servings))||parsePositive(servings)<=0)){const issue=message('recipeIntegration.servingsOptionalError');reportError(issue);const panel=scope.current,target=panel?.querySelector<HTMLElement>('#import-servings');if(panel&&target)markFieldError(panel,target,issue);return false}
    return true
  }
  function nextMeta(){if(validateMeta()){if(firstPending){setReturnTo('ingredient');openIngredient(firstPending.id)}else transition('summary')}}
  function editRow(id:string,row:RowState){
    // Range chips, measured-mass remedies and other programmatic edits do
    // not dispatch a native input change. Clear only helper-owned errors for
    // quantity controls when the updated decision actually resolves.
    const panel=scope.current
    if(panel&&row.mode==='calculate'&&row.crossCheckAccepted&&row.ingredientId&&row.amount.trim()&&quantitativeUnit(row.unit)){
      const result=previewCatalogueItem({id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products)
      if(result.ok)for(const field of ['import-amount','import-unit']){
        const target=panel.querySelector<HTMLElement>('#'+field)
        if(target)clearFieldError(panel,target)
      }
    }
    setRows(previous=>({...previous,[id]:row}));setConfirmed(previous=>{const next={...previous};delete next[id];return next});setError(null)
  }
  function nextIngredient(){
    if(!active)return
    const row=rows[active.id]!
    const d=decision(active,row,ingredients,products)
    const panel=scope.current
    if(panel)clearFieldError(panel)
    function invalid(issue:MessageInput,id:string){
      reportError(issue);const target=panel?.querySelector<HTMLElement>('#'+id);if(panel&&target)markFieldError(panel,target,issue)
    }
    if(!d){invalid(message(!row.crossCheckAccepted?'recipeIntegration.chooseRightAmount':'recipeIntegration.amountUnitRequired'),!row.ingredientId?'import-ingredient':'import-amount');return}
    if(row.mode==='calculate'){
      if(!quantitativeUnit(row.unit))return
      const preview=previewCatalogueItem({id:active.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products)
      if(!preview.ok){invalid(domainImportError(preview.error),preview.error.code==='MISSING_PACKAGE'||preview.error.code==='INVALID_PACKAGE'?'import-product':'import-amount');return}
      const product=products.find(item=>item.id===row.productId)
      if((row.unit==='package'||row.unit==='percent')&&product&&active.packageSize&&!productSizeMatches(product,active.packageSize)&&!row.confirmPackageSizeCorrection){invalid(message('recipeIntegration.packageDifferenceRequired'),'import-package');return}
    }
    if(row.mode==='kept'&&row.amount.trim()){
      // Validate even a retained culinary measure via exact quantity syntax,
      // not via an invented mass/density.
      if(!isPositiveQuantityAmount(row.amount)){invalid(message('recipeIntegration.positiveOrEmpty'),'import-amount');return}
    }
    const next={...confirmed,[active.id]:true as const}
    setConfirmed(next)
    const pending=items.find(item=>!next[item.id])
    const following=items[index+1]
    if(!pending){transition('summary');return}
    if(following&&(next[following.id]||following.id===pending?.id)){openIngredient(following.id);return}
    openIngredient(pending.id)
  }
  async function save(){
    if(!draft||submitLock.current||checked!==items.length||!validateMeta())return
    const decisions=items.map(item=>decision(item,rows[item.id]!,ingredients,products))
    if(decisions.some(value=>value===null))return
    const notes=items.flatMap(item=>{const conversion=rows[item.id]?.conversionNote;return conversion?['- '+item.rawText+' — '+conversion]:[]})
    const reviewed=reviewImportedDraft(draft,{recipeId,title,servings:servings.trim()?parsePositive(servings):null,category,instructions:[instructions,notes.length?t('importText.massNotes',{rows:notes.join('\n')}):''].filter(Boolean).join('\n\n'),rows:decisions as ImportedRowDecision[]},{ingredients,products},{row:(rawText,reason)=>t('recipeIntegration.excludedNote',{rawText,reason}),section:rows=>t('recipeIntegration.excludedSection',{rows})})
    if(!reviewed.ok){reportError(domainImportError(reviewed.error));return}
    submitLock.current=true
    try{
      if((unresolved.length>0||!servings.trim())&&!await ask({title:message('recipeIntegration.partialSave'),message:messageWith('recipeIntegration.partialSaveMessage',{count:unresolved.length,servingNotice:!servings.trim()?message('recipeIntegration.partialServingNotice'):''}),confirmLabel:message('recipe.form.save'),cancelLabel:message('recipeIntegration.backToRefinement')}))return
      setSaving(true);setError(null)
      const stored=await trackAppOperation(async()=>{
        const recipe=await onSave(reviewed.value)
        if(!await originalLanguages.save(recipe.id,{title:recipe.title,instructions:recipe.instructions}))notify(message('sourceLanguage.saveFailed'),'info')
        return recipe
      })
      setSaved(stored);if(selected!==null)setStoredIndices(previous=>[...previous,selected]);setDraft(null)
      onCommitted(stored);transition('success')
    }catch(e){showError(e)}
    finally{setSaving(false);submitLock.current=false}
  }
  function back(){
    if(screen==='ingredient'){setReturnTo('ingredient');if(index>0)openIngredient(items[index-1]!.id);else transition('meta')}
    else if(screen==='summary'){setReturnTo('ingredient');if(items.length)openIngredient(items.at(-1)!.id)}
    else if(screen==='navigator')transition(returnTo)
    else if(screen==='meta'){if(originPreview){onCancel();return}transition(entries.length>1?'select':lastSource.current)}
    else if(screen==='json'||screen==='file'||screen==='link'||screen==='ai'||screen==='text')transition('source')
    else if(screen==='select')transition(lastSource.current)
  }
  const headings:Record<Screen,string>={source:t('recipeIntegration.headingMethods'),text:t('recipeIntegration.headingText'),ai:t('recipeIntegration.headingAI'),json:t('recipeIntegration.headingJSON'),file:t('recipeIntegration.headingFile'),link:t('recipeIntegration.headingLink'),select:t('recipeIntegration.headingSelect'),meta:t('recipeIntegration.headingMeta'),ingredient:active?sourceName(active,t):t('recipeIntegration.ingredient'),navigator:t('recipeIntegration.headingNavigator'),summary:t('recipeIntegration.headingSummary'),success:t('recipeIntegration.headingSaved')}
  const primaryLabel=screen==='text'?t('recipeIntegration.recognizeRecipe'):screen==='json'?t('importAi.check'):screen==='link'?t('importAi.load'):screen==='meta'?t('recipeIntegration.toIngredients'):screen==='ingredient'?t(items.every(item=>item.id===activeId||confirmed[item.id])?'recipeIntegration.toSummary':'recipeIntegration.confirmNext'):screen==='summary'?t(saving?'recipe.form.savingShort':'recipe.form.save'):screen==='navigator'?t('recipeIntegration.continue'):screen==='success'?t(entries.length>storedIndices.length?'recipeIntegration.toRecipes':'importAi.done'):null
  const primaryDisabled=screen==='text'?!raw.trim():screen==='json'?!json.trim():screen==='link'?!url.trim():screen==='summary'?checked!==items.length:false
  // Keep rendering data independent from event-only handlers and their refs.
  function runPrimary(){
    switch(screen){
      case 'text':void parseText();break
      case 'json':void parseJson();break
      case 'link':void readLink();break
      case 'meta':nextMeta();break
      case 'ingredient':nextIngredient();break
      case 'summary':void save();break
      case 'navigator':
        if(firstPending){setReturnTo('ingredient');openIngredient(firstPending.id)}else transition('summary')
        break
      case 'success':
        if(entries.length>storedIndices.length){setSaved(null);transition('select')}else if(saved)onComplete(saved)
        break
    }
  }
  return <div ref={scope} className={styles.wizard} data-testid="recipe-import-wizard" data-no-swipe data-validation-form aria-busy={busy||saving} onChange={event=>{if(event.target instanceof HTMLElement)clearFieldError(event.currentTarget,event.target)}}>
    {stage&&<button data-testid="recipes.recipeImport.checkedOpen" type="button" className={styles.progress} aria-label={t('recipeIntegration.checkedOpen',{done:progress,total:items.length})} disabled={saving||screen==='meta'||screen==='navigator'} onClick={()=>{setReturnTo(screen==='summary'?'summary':'ingredient');transition('navigator')}}>
      <span>{screen==='meta'?t('recipeIntegration.headingMeta'):screen==='ingredient'?t('recipeIntegration.ingredientPosition',{position:index+1,total:items.length,done:checked}):t('recipeIntegration.checked',{done:checked,total:items.length})}<small>{items.length?Math.round(progress/items.length*100):0}%</small></span>
      <progress aria-label={t('recipeIntegration.progress')} value={progress} max={items.length||1}/>
    </button>}
    <div ref={scroll} className={styles.stepBody} data-testid="recipe-import-step-body" key={screen==='ingredient'?activeId:screen}>
      <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>{headings[screen]}</h3>
      {error&&<div className={styles.warning} role="alert"><strong>{t('recipeIntegration.continueFailed')}</strong>{['json','file','link'].includes(screen)?<><p>{t('recipeIntegration.fileFormatHint')}</p><ExpansionItem data-testid="recipes.recipeImport.errorDetails" heading={t('recipeIntegration.errorDetails')}><p data-selectable-text>{renderMessage(t,error)}</p></ExpansionItem></>:<p>{renderMessage(t,error)}</p>}{['json','file','link'].includes(screen)&&<Button data-testid="recipes.recipeImport.copyRepair" variant="tonal" icon="copy" onClick={()=>void copy(t('recipeIntegration.repairPrompt',{error:renderMessage(t,error),prompt}),message('recipeIntegration.repairCopied'))}>{t('recipeIntegration.copyRepair')}</Button>}{(draft||entries.length>storedIndices.length)&&<Button data-testid="recipes.import.errorReturnDraft" variant="text" onClick={()=>transition(draft?'meta':'select')}>{t('recipeIntegration.returnDraft')}</Button>}</div>}
      {screen==='source'&&<><p>{t('recipeIntegration.methodHint')}</p><div className={styles.methodList} data-testid="recipe-import-methods">{methods.map(method=><button data-testid="recipes.import.method" type="button" key={method.screen} className={styles.method+' '+styles.sourceMethod+(method.screen==='ai'?' '+styles.aiMethod:'')} onClick={()=>transition(method.screen)}><Icon name={method.icon}/><span><strong>{t(method.title)}</strong><small>{t(method.description)}</small></span><Icon name="chevron"/></button>)}</div></>}
      {screen==='text'&&<><FloatingLabel caption={t('importText.recipeText')}><textarea data-testid="recipes.recipeImport.example" rows={7} value={raw} onChange={event=>setRaw(event.target.value)} placeholder={t('importText.example')}/></FloatingLabel><Button data-testid="recipes.recipeImport.pasteClipboard" variant="text" icon="copy" onClick={async()=>{try{setRaw(await navigator.clipboard.readText())}catch{notify(message('recipeIntegration.pasteManually'),'info')}}}>{t('recipeIntegration.pasteClipboard')}</Button></>}
      {screen==='ai'&&<><p>{t('recipeIntegration.aiHint')}</p><Button data-testid="recipes.recipeImport.copyInstruction" variant="tonal" icon="copy" onClick={()=>void copy(prompt,message('recipeIntegration.instructionCopied'))}>{t('recipeIntegration.copyInstruction')}</Button><ExpansionItem data-testid="recipes.recipeImport.viewInstruction" heading={t('recipeIntegration.viewInstruction')}><FloatingLabel caption={t('importAi.promptLabel')}><textarea data-testid="recipes.recipeImport.promptLabel" readOnly rows={7} value={prompt}/></FloatingLabel></ExpansionItem>
        <Button data-testid="recipes.recipeImport.openFile" variant="outlined" icon="upload" onClick={()=>transition('file')} >{t('importAi.openFile')}</Button><Button data-testid="recipes.recipeImport.pasteJSON" variant="outlined" onClick={()=>transition('json')}>{t('recipeIntegration.pasteJSON')}</Button><Button data-testid="recipes.recipeImport.publicLink" variant="outlined" icon="external-link" onClick={()=>transition('link')}>{t('recipeIntegration.publicLink')}</Button><p className={styles.hint}>{t('recipeIntegration.noAIUpload')}</p></>}
      {screen==='json'&&<FloatingLabel caption={t('importAi.json')}><textarea data-testid="recipes.recipeImport.json" rows={7} spellCheck={false} value={json} onChange={event=>setJson(event.target.value)} placeholder='{"schemaVersion":2,"recipes":[...]}'/></FloatingLabel>}
      {screen==='file'&&<label className={styles.file} >{t('importAi.openFile')}<input data-testid="recipes.import.file" type="file" accept=".json,application/json" disabled={busy} onChange={event=>{void readFile(event.target.files?.[0]);event.target.value=''}}/></label>}
      {screen==='link'&&<><p className={styles.hint}>{t('recipeIntegration.linkHint')}</p><FloatingLabel caption={t('importAi.link')}><input data-testid="recipes.recipeImport.link" type="url" value={url} disabled={busy} onChange={event=>setUrl(event.target.value)} placeholder="https://…/recipes.json"/></FloatingLabel></>}
      {canResume&&!busy&&!error&&<Button data-testid="recipes.import.returnDraft" variant="text" onClick={()=>transition(draft?'meta':'select')}>{t('recipeIntegration.returnDraft')}</Button>}
      {busy&&<><progress aria-label={t('recipeIntegration.loadingRecipe')}/><Button data-testid="recipes.recipeImport.cancelLoad" variant="outlined" onClick={cancelLoad}>{t('importAi.cancelLoad')}</Button></>}
      {screen==='select'&&<>{entries.map((entry,i)=><article className={styles.method} key={i}><span><strong>{entry.title??t('importAi.untitled')}</strong><small>{entry.servings??t('recipeIntegration.unknown')} · {t('importAi.ingredientCount',{count:entry.items.length})}</small></span>{storedIndices.includes(i)?<Badge tone="success">{t('importAi.saved')}</Badge>:<Button data-testid="recipes.recipeImport.checkRecipe" variant="outlined" onClick={()=>void chooseEntry(entry,i)}>{t('recipeIntegration.checkRecipe')}</Button>}</article>)}</>}
      {screen==='meta'&&<><FloatingLabel caption={<RequiredText>{t('recipeIntegration.name')}</RequiredText>}><input data-testid="recipes.recipeImport.name" id="import-title" required value={title} lang={originalLanguages.language('title',title.trim())} dir="auto" onChange={event=>setTitle(event.target.value)}/></FloatingLabel>
        <div className={styles.rowGrid}><FloatingLabel caption={t('recipeIntegration.servings')}><input data-testid="recipes.recipeImport.unknown" id="import-servings" value={servings} onChange={event=>setServings(event.target.value)} inputMode="decimal" placeholder={t('recipeIntegration.unknown')}/></FloatingLabel><FloatingLabel caption={t('recipeIntegration.category')}><select data-testid="recipes.recipeImport.category" value={category??''} onChange={event=>setCategory((event.target.value||null) as RecipeCategory|null)}><option value="">{t('recipeIntegration.noCategory')}</option>{RECIPE_CATEGORIES.map(value=><option value={value} key={value}>{t(`recipe.category.${value}`)}</option>)}</select></FloatingLabel></div>
        <OriginalLanguageEditor controller={originalLanguages} fields={languageFields} disabled={saving||busy}/>
        <div className={styles.source}><strong>{t('importAi.ingredientCount',{count:items.length})}</strong><p>{t('recipeIntegration.reviewEach')}</p></div>{originPreview}<ExpansionItem data-testid="recipes.recipeImport.viewSource" heading={t('recipeIntegration.viewSource')}><p data-selectable-text className={styles.raw}>{draft?.rawText}</p></ExpansionItem></>}
      {screen==='ingredient'&&active&&rows[active.id]&&<IngredientStep key={active.id} source={active} row={rows[active.id]!} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} change={row=>editRow(active.id,row)}/>}
      {(screen==='navigator'||screen==='summary')&&<>{screen==='summary'&&<section className={styles.source} aria-label={t('recipeIntegration.summaryMeta')}><strong>{title}</strong><span>{servings.trim()?t('recipeIntegration.summaryServings',{amount:servings}):t('recipeIntegration.summaryUnknownServings')} · {category?t(`recipe.category.${category}`):t('recipeIntegration.noCategory')}</span></section>}<div className={styles.summaryCounts}><div className={styles.source}><strong>{checked}</strong><small>{t('recipeIntegration.summaryChecked')}</small></div><div className={styles.source}><strong>{unresolved.length}</strong><small>{t('recipeIntegration.summaryUncalculated')}</small></div>{removedCount>0&&<div className={styles.source}><strong>{removedCount}</strong><small>{t('recipeIntegration.summaryRemoved')}</small></div>}</div><div className={styles.summaryList}>{items.map(item=><button data-testid="recipes.import.reviewIngredient" type="button" className={styles.summaryItem} key={item.id} disabled={saving||screen==='navigator'&&!confirmed[item.id]&&item.id!==firstPending?.id} onClick={()=>{setReturnTo(screen==='summary'?'summary':'ingredient');openIngredient(item.id)}}><Icon name={confirmed[item.id]&&rows[item.id]?.mode==='calculate'?'check':confirmed[item.id]&&rows[item.id]?.mode==='removed'?'delete':'info'}/><span>{sourceName(item,t)}</span><small>{rows[item.id]?.mode==='removed'?t('recipeIntegration.removedShort'):confirmed[item.id]?<>{estimateShown(item,rows[item.id]!,ingredients,products)&&<span role="img" aria-label={t('recipeIntegration.quantityEstimate')}>≈ </span>}<span>{displayAmount(rows[item.id]!,item,t,locale)}</span></> :t('recipeIntegration.notReviewed')}</small></button>)}</div>
        {screen==='summary'&&<>{originPreview}{summaryNutrition?.ok&&<><NutritionPreview title={t('recipe.nutrition.whole')} totals={summaryNutrition.value.whole}/>{servings.trim()&&<NutritionPreview title={t('recipe.nutrition.serving')} totals={summaryNutrition.value.perServing}/>}</>}{missingNutrition>0&&<p className={styles.warning}>{t('recipeIntegration.missingNutrition',{count:missingNutrition})}</p>}{unresolved.length>0&&<p className={styles.warning}>{t('recipeIntegration.missingShopping',{count:unresolved.length})}</p>}{!servings.trim()&&<p className={styles.warning}>{t('recipeIntegration.noPerServing')}</p>}<ExpansionItem data-testid="recipes.recipeImport.instructions" heading={t('recipe.card.instructions')}><FloatingLabel caption={t('recipeIntegration.instruction')}><textarea data-testid="recipes.recipeImport.instruction" rows={5} value={instructions} lang={originalLanguages.language('instructions',instructions.trim())} dir="auto" onChange={event=>setInstructions(event.target.value)}/></FloatingLabel></ExpansionItem><OriginalLanguageEditor controller={originalLanguages} fields={languageFields} disabled={saving||busy}/><Button data-testid="recipes.recipeImport.editDetails" variant="text" onClick={()=>transition('meta')}>{t('recipeIntegration.editDetails')}</Button></>}</>}
      {screen==='success'&&saved&&<><Badge tone="success" icon="check">{t('importAi.saved')}</Badge><p>{t('recipeIntegration.savedInLibrary',{name:saved.title})}</p>{entries.length===storedIndices.length&&<Button data-testid="recipes.recipeImport.openRecipe" variant="outlined" onClick={()=>onComplete(saved)}>{t('recipeIntegration.openRecipe')}</Button>}</>}
    </div>
    <footer className={styles.footer}>
      {screen!=='success'&&screen!=='source'&&<Button data-testid="recipes.import.back" variant="outlined" icon="back" disabled={busy||saving} onClick={back}>{t('recipeIntegration.back')}</Button>}
      {screen==='source'&&<Button data-testid="recipes.recipeImport.cancel" variant="outlined" onClick={onCancel}>{t('common.cancel')}</Button>}
      {primaryLabel&&<Button data-testid="recipes.import.next" disabled={primaryDisabled||busy||saving} onClick={runPrimary}>{primaryLabel}</Button>}
    </footer>
  </div>
}
