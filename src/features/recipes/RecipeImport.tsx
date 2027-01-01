import { FloatingLabel } from '../../ui/FloatingLabel'
import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, markFieldError } from '../../ui/formValidation'
import { useNotify } from '../../ui/notify'
import { useOperationReport } from '../../app/operations'
import {useQuestion} from '../../ui/QuestionDialog'
import { previewCatalogueItem } from '../../infrastructure/recipes/resolve'
import { productSizeMatches } from '../../infrastructure/import/matching'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { calculateNutrition, NUTRIENT_KEYS, type NutritionTotals } from '../../domain/nutrition'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import {normalizeQuantity,isPositiveQuantityAmount,type InputUnit} from '../../domain/quantities'
import { RECIPE_CATEGORIES, recipeCategoryLabels, type RecipeCategory, type ResolvedRecipe } from '../../domain/recipes'
import type { StoredRecipe } from '../../infrastructure/recipes/types'
import { AI_RECIPE_PROMPT_V2 as AI_RECIPE_PROMPT, MAX_AI_JSON_BYTES, fetchAiRecipeJson, parseAiRecipeJson, parsePastedAiRecipeJson, aiRecipeImportDraft, type AiRecipe } from '../../infrastructure/import/aiRecipe'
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

const units: Record<InputUnit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.', package: 'Доля упаковки', percent: '% упаковки',
}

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
const allUnits:Record<ImportedUnit,string>={...units,tbsp:'ст. л.',tsp:'ч. л.',glass:'стакан',pinch:'щепотка',clove:'зубчик',slice:'ломтик',sprig:'веточка',other:'Другая мера',unknown:'Неизвестно'}
function quantitativeUnit(unit:RowState['unit']):unit is InputUnit{return unit!==''&&Object.hasOwn(units,unit)}
function initialRow(source:ExtractedItem):RowState{
  const ambiguous=source.issues.some(issue=>issue.code==='ambiguous-amount')
  const range=source.range
  const suggested=range?String(range.min/2+range.max/2):source.amountText??''
  return {ingredientId:source.matchStatus==='exact'?source.ingredientId??'':'',productId:source.matchStatus==='exact'?source.productId??'':'',
    amount:ambiguous?'':suggested,unit:source.unit??'',mode:'calculate',reason:'',confirmPackageSizeCorrection:false,
    crossCheckAccepted:!source.quantityCrossCheck,provenance:range?'estimate':'source'}
}
function sourceName(source:ExtractedItem){const value=source.name?.trim()||source.rawText.trim()||'Ингредиент';return value.length>120?value.slice(0,120)+'…':value}
function displayAmount(row:RowState,source:ExtractedItem){
  if(row.amount.trim())return row.amount+(row.unit?' '+((row.unit===source.unit&&source.rawUnitText)||allUnits[row.unit]):'')
  return source.quantity?.kind==='to_taste'?'По вкусу':'Количество не указано'
}
function describeQuantity(quantity:NonNullable<ExtractedItem['quantity']>,unit:ImportedUnit|null){
  const label=unit?' '+allUnits[unit]:''
  return quantity.kind==='exact'?String(quantity.value)+label:quantity.kind==='range'?String(quantity.min)+'–'+String(quantity.max)+label:quantity.kind==='to_taste'?'По вкусу':'Не указано'
}
const quantitiesFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3})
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
  const labels={kcal:'Ккал',proteinG:'Белки, г',fatG:'Жиры, г',carbsG:'Углеводы, г'}
  return <section className={styles.source} aria-label={title}><strong>{title}</strong><dl className={styles.nutritionGrid}>
    {NUTRIENT_KEYS.map(key=>{const value=totals[key];return <div key={key}><dt>{labels[key]}</dt><dd>
      {value.status==='unknown'?'—':<>{value.estimated&&<span role="img" aria-label="Оценка">≈ </span>}{value.status==='partial'&&<span role="img" aria-label="Не менее">≥ </span>}{quantitiesFormat.format(value.known)}</>}
      {value.status==='partial'&&<small>Неполные данные</small>}{value.status==='unknown'&&<small>Неизвестно</small>}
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
function productLabel(product: Product): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? `${product.packageQty / 1000} ${units[product.packageUnit]}` : 'На развес / поштучно'
  return [product.name, product.brand, size].filter(Boolean).join(' · ')
}

function parsePositive(value: string): number {
  const text = value.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN
}

function gramsText(milli:number){const fraction=String(milli%1000).padStart(3,'0').replace(/0+$/,'');return String(Math.floor(milli/1000))+(fraction?'.'+fraction:'')}

/** Explicit row-local measurement: never a new global catalogue coefficient.
 * The existing quantity domain handles exact fractions and milli rounding. */
function PieceMassRemedy({amount,target='g',onApply}:{amount:string;target?:'g'|'ml';onApply:(value:string,note:string,estimated:boolean)=>void}){
  const [mode,setMode]=useState<'total'|'measured'|'estimated'>('total')
  const [mass,setMass]=useState('')
  const [error,setError]=useState('')
  const input=useRef<HTMLInputElement>(null),notify=useNotify()
  const id=useId(),errorId=id+'-error'
  function apply(){
    const weight=parsePositive(mass)
    if(!Number.isFinite(weight)||weight<=0){const message='Укажите положительную массу в граммах.';setError(message);notify(message,'error');input.current?.focus({preventScroll:true});return}
    const result=mode==='total'?normalizeQuantity({amount:mass,unit:target},{baseUnit:target}):normalizeQuantity({amount,unit:'pcs'},{baseUnit:'g',pieceWeightG:weight})
    if(!result.ok||result.value.milli<=0){const message=result.ok?'Масса должна быть больше нуля.':result.error.message;setError(message);notify(message,'error');input.current?.focus({preventScroll:true});return}
    const grams=gramsText(result.value.milli)
    const note=mode==='total'?(target==='g'?'Вес':'Объём')+' всего количества: '+grams+' '+units[target]:
      amount+' шт. × '+mass.trim()+' г/шт. = '+grams+' г ('+(mode==='estimated'?'оценка по введённой массе':'измеренная масса одной штуки')+')'
    onApply(grams,note,mode==='estimated')
  }
  return <section className={styles.massRemedy} aria-label={target==='g'?'Уточнение массы':'Уточнение объёма'}>
    <p className={styles.hint}>Уточните количество только для этого рецепта; каталог не изменится.</p>
    <FloatingLabel caption={<>Способ уточнения массы</>}><select value={mode} onChange={event=>{setMode(event.target.value as typeof mode);setMass('');setError('')}}>
      <option value="total">{target==='g'?'Вес всего количества':'Общий объём'}</option>{amount&&target==='g'&&<><option value="measured">Измеренный вес одной штуки</option><option value="estimated">Оценка веса одной штуки</option></>}
    </select></FloatingLabel>
    <FloatingLabel caption={<>{mode==='total'?(target==='g'?'Общая масса, г':'Общий объём, мл'):'Вес одной штуки, г'}</>}><input id={id} ref={input} value={mass} inputMode="decimal" aria-invalid={Boolean(error)} aria-describedby={error?errorId:undefined} onChange={event=>{setMass(event.target.value);setError('')}} placeholder="Укажите значение" />
      {error&&<small id={errorId} className="mf-field-error">{error}</small>}
    </FloatingLabel>
    <Button variant="tonal" icon="check" onClick={apply}>{target==='g'?'Использовать этот вес':'Использовать этот объём'}</Button>
  </section>
}

function IngredientStep({source,row,ingredients,products,catalogueRepository,change}:{
  source:ExtractedItem;row:RowState;ingredients:readonly Ingredient[];products:readonly Product[];
  catalogueRepository:CatalogueRepository;change:(row:RowState)=>void
}){
  const entityTrigger=useRef<HTMLButtonElement|null>(null)
  const [createEntity,setCreateEntity]=useState<'ingredient'|'product'|null>(null)
  const [showProduct,setShowProduct]=useState(Boolean(row.productId))
  const [measure,setMeasure]=useState(false)
  const notify=useNotify()
  const ask=useQuestion()
  const [removeReason,setRemoveReason]=useState('Неверно распознано')
  const [customReason,setCustomReason]=useState('')
  const packageMode=row.unit==='package'||row.unit==='percent'
  const ingredient=ingredients.find(item=>item.id===row.ingredientId)
  const product=products.find(item=>item.id===row.productId)
  const productOptions:SearchOption[]=[{value:'',label:'Без конкретного товара'},...products.filter(item=>ingredients.some(v=>v.id===item.ingredientId)).map(item=>({value:item.id,label:productLabel(item),keywords:[item.name,item.brand??'',item.gtin14??''],group:item.ingredientId===row.ingredientId?'Товары ингредиента':'Другие товары'}))]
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
    const reason=removeReason==='Другое'?customReason.trim():removeReason
    if(!reason){notify('Укажите причину.','error');return}
    if(await ask({title:'Убрать из рецепта?',message:source.rawText,confirmLabel:'Убрать',cancelLabel:'Оставить'}))edit({mode:'removed',reason})
  }
  return <section className={styles.stepFields} aria-label="Проверка ингредиента">
    <div className={styles.source}><small>В рецепте</small><p data-selectable-text className={styles.raw}>{source.rawText}</p>
      {source.section&&<small>{source.section}</small>}{source.note&&<small>{source.note}</small>}
    </div>
    {source.componentIndex!==undefined&&source.componentIndex>0&&<Badge tone="success">Отдельный компонент</Badge>}
    {source.issues.some(issue=>issue.code==='ambiguous-amount')&&<p className={styles.warning}>В записи несколько чисел. Уточните количество или оставьте без расчёта.</p>}
    {source.issues.some(issue=>issue.code==='duplicate-source-fragment')&&<p className={styles.warning}>Похожая запись есть в рецепте. Оставьте её, если это отдельный ингредиент, или уберите как повтор.</p>}
    {row.mode==='removed'?<><Badge tone="info">Убрано из рецепта</Badge><p>{row.reason}</p><Button variant="tonal" icon="undo" onClick={()=>edit({mode:'calculate',reason:''})}>Вернуть ингредиент</Button></>:<>
    <SearchSelect id="import-ingredient" label="Ингредиент" value={row.ingredientId} options={ingredientOptions(ingredients,source.candidateIds)} placeholder="Найти в каталоге"
      createLabel="Создать ингредиент" onCreate={trigger=>{entityTrigger.current=trigger;notify('Новая карточка сохранится даже при отмене импорта.','info');setCreateEntity('ingredient')}}
      onChange={ingredientId=>edit({ingredientId,productId:'',confirmPackageSizeCorrection:false})}/>
    <p className={styles.match}>{source.matchStatus==='exact'?'Найдено точное совпадение':row.ingredientId?'Выбрано из каталога':'Выберите ингредиент или оставьте только в рецепте'}</p>
    {conflict&&!row.crossCheckAccepted&&<div className={styles.warning}><p>{conflict.status==='recovered'?'В тексте есть количество, которое не попало в данные.':'В тексте и данных разные количества. Выберите верное.'}</p>
      <div className={styles.actions}><Button variant="outlined" onClick={()=>chooseExtracted('structured')}>Из данных: {describeQuantity(conflict.structured,conflict.structuredUnit??null)}</Button><Button variant="tonal" onClick={()=>chooseExtracted('extracted')}>Из текста: {describeQuantity(conflict.extracted,conflict.extractedUnit??null)}</Button></div>
      <Button variant="text" onClick={()=>edit({crossCheckAccepted:true,amount:'',unit:'',provenance:'user'})}>Уточнить вручную</Button>
    </div>}
    {source.range&&<><p className={styles.warning}>В рецепте указан диапазон. Выберите количество для расчётов.</p>
      <div className={styles.actions}>{[source.range.min,source.range.min/2+source.range.max/2,source.range.max].filter((v,i,a)=>a.indexOf(v)===i).map(value=><Button key={value} variant={Number(row.amount.replace(',','.'))===value?'tonal':'outlined'} onClick={()=>edit({amount:String(value),unit:source.unit??row.unit,crossCheckAccepted:!conflict||row.crossCheckAccepted,provenance:'estimate'})}>{value.toLocaleString('ru-RU')} {source.unit?allUnits[source.unit]:''}</Button>)}</div></>}
    {source.quantity?.approximate&&<Badge tone="info">В рецепте приблизительное количество (≈)</Badge>}
    {source.quantity?.kind==='to_taste'&&<Badge tone="info">Количество по вкусу</Badge>}
    {source.quantity?.kind==='unspecified'&&<p className={styles.warning}>В рецепте нет количества. Укажите его, если знаете.</p>}
    {source.range&&row.amount&&row.unit===source.unit&&(Number(row.amount.replace(',','.'))>source.range.max||Number(row.amount.replace(',','.'))<source.range.min)&&<p className={styles.hint}>Количество изменено относительно рецепта.</p>}
    <div className={styles.rowGrid}>
      <FloatingLabel caption="Количество"><input id="import-amount" value={row.amount} onChange={event=>edit({amount:event.target.value,provenance:'user',conversionNote:undefined})} placeholder="Укажите значение" autoComplete="off"/></FloatingLabel>
      <FloatingLabel caption="Единица"><select id="import-unit" value={row.unit} onChange={event=>{const unit=event.target.value as RowState['unit'];edit({unit,amount:!row.unit||row.unit===unit?row.amount:'',provenance:'user',conversionNote:undefined,confirmPackageSizeCorrection:false})}}>
        <option value="">Выберите</option>{Object.entries(allUnits).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></FloatingLabel>
    </div>
    {preview?.ok&&<div className={styles.source}><Badge tone={estimate?'info':'success'}>{estimate?'Оценка для расчётов':'Количество для расчётов'}</Badge><p>{estimate&&<span role="img" aria-label="Оценка количества">≈ </span>}<span>{preview.value.normalizedQty.milli/1000} {units[preview.value.normalizedQty.unit]}</span></p>
      {crossFamily?<ExpansionItem heading="Как рассчитано количество">
        {preview.value.conversionFactors.densityGPerMl!==undefined&&<p>Плотность из карточки ингредиента: {quantitiesFormat.format(preview.value.conversionFactors.densityGPerMl)} г/мл.</p>}
        {preview.value.conversionFactors.pieceWeightG!==undefined&&<p>Вес одной штуки из карточки ингредиента: {quantitiesFormat.format(preview.value.conversionFactors.pieceWeightG)} г.</p>}
        <small>Отдельный источник коэффициента не подтверждён. Значение показано как оценка; измеренный вес или объём можно указать вручную.</small>
      </ExpansionItem>:preview.value.packageBasis?<small>Фасовка из выбранной карточки товара: {quantitiesFormat.format(preview.value.packageBasis.quantity.milli/1000)} {units[preview.value.packageBasis.quantity.unit]}.</small>:row.unit!==preview.value.normalizedQty.unit?<small>Точный перевод единиц.</small>:null}</div>}
    {!preview?.ok&&row.amount&&row.unit&&<p className={styles.warning}>{!quantitativeUnit(row.unit)?'Вес бытовой меры зависит от продукта. Можно сохранить меру без расчёта.':preview?.error.message??'Выберите ингредиент для расчёта.'}</p>}
    {(row.unit==='pcs'&&ingredient?.baseUnit==='g'||row.unit&&row.unit!==measureTarget&&(!preview?.ok||measure))&&<Button variant="text" onClick={()=>setMeasure(value=>!value)}>{measure?'Скрыть уточнение':measureTarget==='ml'?'Ввести объём целиком':'Ввести вес целиком'}</Button>}
    {measure&&<PieceMassRemedy amount={row.unit==='pcs'?row.amount:''} target={measureTarget} onApply={(grams,note,estimated)=>{edit({amount:grams,unit:measureTarget,mode:'calculate',provenance:estimated?'estimate':'user',conversionNote:note,confirmPackageSizeCorrection:false});setMeasure(false)}}/>}
    {row.conversionNote&&<p className={styles.hint}>{row.conversionNote}</p>}
    {packageMode||showProduct?<SearchSelect id="import-product" label="Конкретная упаковка" required={packageMode&&row.mode==='calculate'} options={productOptions} value={row.productId} placeholder="Без конкретного товара"
      createLabel="Создать товар" onCreate={trigger=>{entityTrigger.current=trigger;notify('Новая карточка сохранится даже при отмене импорта.','info');setCreateEntity('product')}} onChange={id=>{const found=products.find(item=>item.id===id);if(found)selectProduct(found);else edit({productId:'',confirmPackageSizeCorrection:false})}}/>:
      <Button variant="text" icon="add" onClick={()=>setShowProduct(true)}>Указать конкретную упаковку</Button>}
    {mismatch&&<label className={styles.check}><input id="import-package" type="checkbox" checked={row.confirmPackageSizeCorrection} onChange={event=>edit({confirmPackageSizeCorrection:event.target.checked})}/>Подтвердить отличие фасовки от рецепта</label>}
    <div className={styles.options}>
      <Button variant={row.mode==='calculate'?'tonal':'outlined'} aria-pressed={row.mode==='calculate'} onClick={()=>edit({mode:'calculate'})}>Учитывать в расчётах</Button>
      <Button variant={row.mode==='kept'?'tonal':'outlined'} aria-pressed={row.mode==='kept'} onClick={()=>edit({mode:'kept'})}>{source.quantity?.kind==='to_taste'?'Оставить «по вкусу»':'Оставить без расчёта'}</Button>
    </div>
    <ExpansionItem heading="Убрать из рецепта"><FloatingLabel caption="Причина"><select value={removeReason} onChange={event=>setRemoveReason(event.target.value)}>{['Неверно распознано','Повтор','Не ингредиент','Не нужен','Другое'].map(value=><option key={value}>{value}</option>)}</select></FloatingLabel>
      {removeReason==='Другое'&&<FloatingLabel caption="Комментарий"><input value={customReason} onChange={event=>setCustomReason(event.target.value)}/></FloatingLabel>}
      <Button variant="danger" icon="delete" onClick={()=>void remove()}>Убрать из рецепта</Button></ExpansionItem>
    </>}
    {createEntity==='ingredient'&&<IngredientFormDialog title="Новый ингредиент" repository={catalogueRepository} returnFocusRef={entityTrigger} cancel={()=>setCreateEntity(null)} onSaved={saved=>{edit({ingredientId:saved.id,productId:'',confirmPackageSizeCorrection:false});setCreateEntity(null)}}/>}
    {createEntity==='product'&&<ProductFormDialog portal title="Добавить товар в рецепт" repository={catalogueRepository} returnFocusRef={entityTrigger} initialIngredientId={row.ingredientId} ingredients={[...ingredients]}
      lookupLocal={code=>catalogueRepository.findByBarcode(code)} cancel={()=>setCreateEntity(null)} save={async(draft,photo)=>{const saved=await catalogueRepository.saveProduct(draft,photo);selectProduct(saved);setCreateEntity(null);notify('Товар сохранён.')}}/>}
  </section>
}

type Screen='source'|'text'|'ai'|'json'|'file'|'link'|'select'|'meta'|'ingredient'|'navigator'|'summary'|'success'
const methods:readonly {screen:Screen;title:string;description:string;icon:IconName}[]=[
  {screen:'text',title:'Из текста',description:'Вставить рецепт или список продуктов',icon:'recipes'},
  {screen:'ai',title:'С помощью ИИ',description:'Фото, скриншот или текст',icon:'sparkles'},
  {screen:'file',title:'Из файла',description:'Открыть recipes.json',icon:'upload'},
  {screen:'link',title:'По ссылке',description:'Публичная ссылка на JSON',icon:'external-link'},
]

/** One active step, ID-keyed decisions, no persistence before final save. */
export function RecipeImport({ingredients,products,catalogueRepository=catalogue,initialDraft,initialMethod='source',originPreview,onStageTitleChange,onSave,onCommitted,onCancel,onDirtyChange,onComplete}:{
  ingredients:readonly Ingredient[];products:readonly Product[];catalogueRepository?:CatalogueRepository
  initialDraft?:ImportedRecipeDraft;initialMethod?:'source'|'ai';originPreview?:ReactNode;onStageTitleChange:(title:string)=>void
  onSave:(recipe:ResolvedRecipe)=>Promise<StoredRecipe>;onCommitted:(recipe:StoredRecipe)=>void
  onCancel:()=>void;onDirtyChange:(dirty:boolean)=>void;onComplete:(recipe:StoredRecipe)=>void
}){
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
  const [rows,setRows]=useState<Record<string,RowState>>(()=>Object.fromEntries(initialDraft?.items.map(item=>[item.id,initialRow(item)])??[]))
  const [confirmed,setConfirmed]=useState<Record<string,true>>({})
  const [activeId,setActiveId]=useState('')
  const [returnTo,setReturnTo]=useState<'meta'|'ingredient'|'summary'>('meta')
  const [busy,setBusy]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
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
  useOperationReport({label:title.trim()?'Импорт: '+title.trim().slice(0,100):'Импорт рецепта',dirty,status:saving||busy?'running':error?'error':draft?'ready':'draft'})
  const stage=['meta','ingredient','navigator','summary'].includes(screen)
  const canResume=Boolean(draft||entries.length>storedIndices.length)&&['source','text','json','file','link','ai'].includes(screen)
  useEffect(()=>onStageTitleChange(stage?'Проверка рецепта':screen==='ai'?'Импорт с ИИ':screen==='success'?'Импорт завершён':'Импорт рецепта'),[stage,screen,onStageTitleChange])
  const progress=screen==='meta'?0:checked
  const removedCount=items.filter(item=>rows[item.id]?.mode==='removed').length
  const summaryReview=screen==='summary'&&draft&&checked===items.length?reviewImportedDraft(draft,{recipeId,title,servings:servings.trim()?parsePositive(servings):null,category,instructions,rows:items.map(item=>decision(item,rows[item.id]!,ingredients,products)).filter((item):item is ImportedRowDecision=>item!==null)},{ingredients,products}):undefined
  const summaryNutrition=summaryReview?.ok?calculateNutrition(summaryReview.value):undefined
  const missingNutrition=summaryReview?.ok?incompleteNutritionCount(summaryReview.value):unresolved.length
  function transition(next:Screen){setError('');setScreen(next)}
  function install(next:ImportedRecipeDraft){
    if(!next.items.length)throw new Error('Не удалось найти ингредиенты в рецепте.')
    setDraft(next);setRecipeId(crypto.randomUUID());setTitle(next.title??'');setServings(next.servings==null?'':String(next.servings));setCategory(next.category??null)
    setInstructions([next.instructions,next.notes].filter(Boolean).join('\n\n'));setRows(Object.fromEntries(next.items.map(item=>[item.id,initialRow(item)])))
    setConfirmed({});setActiveId('');setSaved(null);setReturnTo('ingredient');transition('meta')
  }
  async function replaceAllowed(){
    return !draft&&entries.length===storedIndices.length||await ask({title:'Заменить черновик рецепта?',message:'Несохранённые правки будут потеряны только после успешного распознавания.',confirmLabel:'Заменить',cancelLabel:'Оставить прежний'})
  }
  function cancelLoad(){generation.current++;controller.current?.abort();controller.current=null;setBusy(false)}
  async function parseText(){
    if(!raw.trim()||!await replaceAllowed())return
    cancelLoad()
    const finish=beginDiagnostic('recipes','import')
    try{const next=parseRecipeText(raw,{ingredients,products});install(next);setEntries([]);setStoredIndices([]);setSelected(null);lastSource.current='text';finish('success')}
    catch(e){finish('error','invalid');showError(e)}
  }
  function showError(e:unknown){const message=e instanceof Error?e.message:'Не удалось прочитать рецепт.';setError(message);notify(['json','file','link'].includes(screen)?'Не удалось прочитать JSON. Откройте подробности.':message,'error')}
  function installEntries(next:AiRecipe[],origin:Screen){
    if(!next.length)throw new Error('В файле нет рецептов.')
    // Parse/convert before replacing the previous draft.
    const first=next.length===1?aiRecipeImportDraft(next[0]!,{ingredients,products}):null
    if(first&&!first.items.length)throw new Error('В файле нет читаемых ингредиентов.')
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
    cancelLoad();const token=++generation.current;setBusy(true);setError('')
    const finish=beginDiagnostic('recipes','import')
    try{
      if(file.size>MAX_AI_JSON_BYTES)throw new Error('JSON больше 2 МиБ.')
      const text=await file.text()
      if(token!==generation.current){finish('cancelled','aborted');return}
      installEntries(parseAiRecipeJson(text),'file');finish('success')
    }catch(e){if(token===generation.current){finish('error','invalid');showError(e)}else finish('cancelled','aborted')}
    finally{if(token===generation.current)setBusy(false)}
  }
  async function readLink(){
    if(!url.trim()||!await replaceAllowed())return
    cancelLoad();const token=++generation.current;const current=new AbortController();controller.current=current;setBusy(true);setError('')
    try{const next=await fetchAiRecipeJson(url,current.signal);if(token===generation.current&&!current.signal.aborted)installEntries(next,'link')}
    catch(e){if(token===generation.current&&!current.signal.aborted)showError(e)}
    finally{if(token===generation.current){controller.current=null;setBusy(false)}}
  }
  async function copy(value:string,label:string){try{await navigator.clipboard.writeText(value);notify(label)}catch{notify('Выделите и скопируйте текст вручную.','info')}}
  async function chooseEntry(entry:AiRecipe,i:number){if(draft&&selected===i){transition('meta');return}if(draft&&!await replaceAllowed())return;try{install(aiRecipeImportDraft(entry,{ingredients,products}));setSelected(i)}catch(e){showError(e)}}
  function openIngredient(id:string){setActiveId(id);transition('ingredient')}
  function validateMeta(){
    if(scope.current)clearFieldError(scope.current)
    if(!title.trim()){const message='Укажите название рецепта.';showError(new Error(message));const panel=scope.current,target=panel?.querySelector<HTMLElement>('#import-title');if(panel&&target)markFieldError(panel,target,message);return false}
    if(servings.trim()&&(!Number.isFinite(parsePositive(servings))||parsePositive(servings)<=0)){const message='Укажите положительное число порций или оставьте поле пустым.';showError(new Error(message));const panel=scope.current,target=panel?.querySelector<HTMLElement>('#import-servings');if(panel&&target)markFieldError(panel,target,message);return false}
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
    setRows(previous=>({...previous,[id]:row}));setConfirmed(previous=>{const next={...previous};delete next[id];return next});setError('')
  }
  function nextIngredient(){
    if(!active)return
    const row=rows[active.id]!
    const d=decision(active,row,ingredients,products)
    const panel=scope.current
    if(panel)clearFieldError(panel)
    function invalid(message:string,id:string){
      showError(new Error(message));const target=panel?.querySelector<HTMLElement>('#'+id);if(panel&&target)markFieldError(panel,target,message)
    }
    if(!d){invalid(!row.crossCheckAccepted?'Сначала выберите верное количество.':'Укажите ингредиент, количество и единицу либо оставьте без расчёта.',!row.ingredientId?'import-ingredient':'import-amount');return}
    if(row.mode==='calculate'){
      if(!quantitativeUnit(row.unit))return
      const preview=previewCatalogueItem({id:active.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products)
      if(!preview.ok){invalid(preview.error.message,preview.error.code==='MISSING_PACKAGE'||preview.error.code==='INVALID_PACKAGE'?'import-product':'import-amount');return}
      const product=products.find(item=>item.id===row.productId)
      if((row.unit==='package'||row.unit==='percent')&&product&&active.packageSize&&!productSizeMatches(product,active.packageSize)&&!row.confirmPackageSizeCorrection){invalid('Подтвердите отличие фасовки.','import-package');return}
    }
    if(row.mode==='kept'&&row.amount.trim()){
      // Validate even a retained culinary measure via exact quantity syntax,
      // not via an invented mass/density.
      if(!isPositiveQuantityAmount(row.amount)){invalid('Укажите положительное количество или очистите поле.','import-amount');return}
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
    const reviewed=reviewImportedDraft(draft,{recipeId,title,servings:servings.trim()?parsePositive(servings):null,category,instructions:[instructions,notes.length?'Уточнение массы при импорте:\n'+notes.join('\n'):''].filter(Boolean).join('\n\n'),rows:decisions as ImportedRowDecision[]},{ingredients,products})
    if(!reviewed.ok){showError(new Error(reviewed.error.message));return}
    submitLock.current=true
    try{
      if((unresolved.length>0||!servings.trim())&&!await ask({title:'Сохранить как есть?',message:unresolved.length+' ингредиентов без расчёта.'+(!servings.trim()?' Порции неизвестны.':'')+' Уточните их перед количественными операциями.',confirmLabel:'Сохранить рецепт',cancelLabel:'Вернуться к уточнениям'}))return
      setSaving(true);setError('')
      const stored=await trackAppOperation(()=>onSave(reviewed.value))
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
  const headings:Record<Screen,string>={source:'Добавим рецепт',text:'Вставьте рецепт',ai:'Рецепт из фото',json:'Вставьте JSON',file:'Откройте файл',link:'Загрузите по ссылке',select:'Выберите рецепт',meta:'О рецепте',ingredient:active?sourceName(active):'Ингредиент',navigator:'Ингредиенты',summary:'Рецепт готов к сохранению',success:'Рецепт сохранён'}
  const primaryLabel=screen==='text'?'Распознать рецепт':screen==='json'?'Проверить JSON':screen==='link'?'Загрузить JSON':screen==='meta'?'К ингредиентам':screen==='ingredient'?(items.every(item=>item.id===activeId||confirmed[item.id])?'К итогам':'Подтвердить и далее'):screen==='summary'?(saving?'Сохранение…':'Сохранить рецепт'):screen==='navigator'?'Продолжить':screen==='success'?(entries.length>storedIndices.length?'К рецептам':'Готово'):null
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
    {stage&&<button type="button" className={styles.progress} aria-label={'Проверено '+progress+' из '+items.length+'. Открыть список ингредиентов'} disabled={saving||screen==='meta'||screen==='navigator'} onClick={()=>{setReturnTo(screen==='summary'?'summary':'ingredient');transition('navigator')}}>
      <span>{screen==='meta'?'О рецепте':screen==='ingredient'?'Ингредиент '+(index+1)+' из '+items.length+' · проверено '+checked:'Проверено '+checked+' из '+items.length}<small>{items.length?Math.round(progress/items.length*100):0}%</small></span>
      <progress aria-label="Прогресс проверки" value={progress} max={items.length||1}/>
    </button>}
    <div ref={scroll} className={styles.stepBody} data-testid="recipe-import-step-body" key={screen==='ingredient'?activeId:screen}>
      <h3 ref={heading} tabIndex={-1} className={styles.stepHeading}>{headings[screen]}</h3>
      {error&&<div className={styles.warning} role="alert"><strong>Не удалось продолжить</strong>{['json','file','link'].includes(screen)?<><p>Проверьте формат файла или попробуйте другой способ.</p><ExpansionItem heading="Подробности ошибки"><p data-selectable-text>{error}</p></ExpansionItem></>:<p>{error}</p>}{['json','file','link'].includes(screen)&&<Button variant="tonal" icon="copy" onClick={()=>void copy('Исправь JSON согласно контракту More Food. Ошибка: '+error+'\n'+AI_RECIPE_PROMPT,'Запрос на исправление скопирован.')}>Скопировать запрос на исправление</Button>}{(draft||entries.length>storedIndices.length)&&<Button variant="text" onClick={()=>transition(draft?'meta':'select')}>Вернуться к черновику</Button>}</div>}
      {screen==='source'&&<><p>Выберите способ импорта. Рецепт можно проверить до сохранения.</p><div className={styles.methodList} data-testid="recipe-import-methods">{methods.map(method=><button type="button" key={method.screen} className={styles.method+' '+styles.sourceMethod+(method.screen==='ai'?' '+styles.aiMethod:'')} onClick={()=>transition(method.screen)}><Icon name={method.icon}/><span><strong>{method.title}</strong><small>{method.description}</small></span><Icon name="chevron"/></button>)}</div></>}
      {screen==='text'&&<><FloatingLabel caption="Текст рецепта"><textarea rows={7} value={raw} onChange={event=>setRaw(event.target.value)} placeholder={'Блюдо (2 порции)\nГречка — 100 г\nСоль — по вкусу'}/></FloatingLabel><Button variant="text" icon="copy" onClick={async()=>{try{setRaw(await navigator.clipboard.readText())}catch{notify('Вставьте текст вручную.','info')}}}>Вставить из буфера</Button></>}
      {screen==='ai'&&<><p>Скопируйте инструкцию и отправьте её вместе с рецептом в выбранную модель.</p><Button variant="tonal" icon="copy" onClick={()=>void copy(AI_RECIPE_PROMPT,'Инструкция скопирована.')}>Скопировать инструкцию</Button><ExpansionItem heading="Посмотреть инструкцию"><FloatingLabel caption="Промпт для ИИ"><textarea readOnly rows={7} value={AI_RECIPE_PROMPT}/></FloatingLabel></ExpansionItem>
        <Button variant="outlined" icon="upload" onClick={()=>transition('file')}>Открыть JSON-файл</Button><Button variant="outlined" onClick={()=>transition('json')}>Вставить JSON</Button><Button variant="outlined" icon="external-link" onClick={()=>transition('link')}>По публичной ссылке</Button><p className={styles.hint}>More Food не отправляет данные в ИИ автоматически.</p></>}
      {screen==='json'&&<FloatingLabel caption="JSON рецептов"><textarea rows={7} spellCheck={false} value={json} onChange={event=>setJson(event.target.value)} placeholder='{"schemaVersion":2,"recipes":[...]}'/></FloatingLabel>}
      {screen==='file'&&<label className={styles.file}>Открыть JSON-файл<input type="file" accept=".json,application/json" disabled={busy} onChange={event=>{void readFile(event.target.files?.[0]);event.target.value=''}}/></label>}
      {screen==='link'&&<><p className={styles.hint}>Ссылка должна быть публичной, HTTPS, без входа и перенаправлений. Не публикуйте личные данные.</p><FloatingLabel caption="Публичная ссылка JSON"><input type="url" value={url} disabled={busy} onChange={event=>setUrl(event.target.value)} placeholder="https://…/recipes.json"/></FloatingLabel></>}
      {canResume&&!busy&&!error&&<Button variant="text" onClick={()=>transition(draft?'meta':'select')}>Вернуться к черновику</Button>}
      {busy&&<><progress aria-label="Загрузка рецепта"/><Button variant="outlined" onClick={cancelLoad}>Отменить загрузку</Button></>}
      {screen==='select'&&<>{entries.map((entry,i)=><article className={styles.method} key={i}><span><strong>{entry.title??'Рецепт без названия'}</strong><small>{entry.servings??'Неизвестно'} · {entry.items.length} ингредиентов</small></span>{storedIndices.includes(i)?<Badge tone="success">Сохранён</Badge>:<Button variant="outlined" onClick={()=>void chooseEntry(entry,i)}>Проверить</Button>}</article>)}</>}
      {screen==='meta'&&<><FloatingLabel caption={<RequiredText>Название</RequiredText>}><input id="import-title" required value={title} onChange={event=>setTitle(event.target.value)}/></FloatingLabel>
        <div className={styles.rowGrid}><FloatingLabel caption="Порции"><input id="import-servings" value={servings} onChange={event=>setServings(event.target.value)} inputMode="decimal" placeholder="Неизвестно"/></FloatingLabel><FloatingLabel caption="Категория"><select value={category??''} onChange={event=>setCategory((event.target.value||null) as RecipeCategory|null)}><option value="">Без категории</option>{RECIPE_CATEGORIES.map(value=><option value={value} key={value}>{recipeCategoryLabels[value]}</option>)}</select></FloatingLabel></div>
        <div className={styles.source}><strong>{items.length} ингредиентов</strong><p>Проверим каждый по очереди.</p></div>{originPreview}<ExpansionItem heading="Посмотреть текст рецепта"><p data-selectable-text className={styles.raw}>{draft?.rawText}</p></ExpansionItem></>}
      {screen==='ingredient'&&active&&rows[active.id]&&<IngredientStep key={active.id} source={active} row={rows[active.id]!} ingredients={ingredients} products={products} catalogueRepository={catalogueRepository} change={row=>editRow(active.id,row)}/>}
      {(screen==='navigator'||screen==='summary')&&<>{screen==='summary'&&<section className={styles.source} aria-label="Данные рецепта"><strong>{title}</strong><span>{servings.trim()?servings+' порций':'Порции неизвестны'} · {category?recipeCategoryLabels[category]:'Без категории'}</span></section>}<div className={styles.summaryCounts}><div className={styles.source}><strong>{checked}</strong><small>проверено</small></div><div className={styles.source}><strong>{unresolved.length}</strong><small>без расчёта</small></div>{removedCount>0&&<div className={styles.source}><strong>{removedCount}</strong><small>убрано</small></div>}</div><div className={styles.summaryList}>{items.map(item=><button type="button" className={styles.summaryItem} key={item.id} disabled={saving||screen==='navigator'&&!confirmed[item.id]&&item.id!==firstPending?.id} onClick={()=>{setReturnTo(screen==='summary'?'summary':'ingredient');openIngredient(item.id)}}><Icon name={confirmed[item.id]&&rows[item.id]?.mode==='calculate'?'check':confirmed[item.id]&&rows[item.id]?.mode==='removed'?'delete':'info'}/><span>{sourceName(item)}</span><small>{rows[item.id]?.mode==='removed'?'Убрано':confirmed[item.id]?<>{estimateShown(item,rows[item.id]!,ingredients,products)&&<span role="img" aria-label="Оценка количества">≈ </span>}<span>{displayAmount(rows[item.id]!,item)}</span></>:'Не проверено'}</small></button>)}</div>
        {screen==='summary'&&<>{originPreview}{summaryNutrition?.ok&&<><NutritionPreview title="КБЖУ всего блюда" totals={summaryNutrition.value.whole}/>{servings.trim()&&<NutritionPreview title="КБЖУ на порцию" totals={summaryNutrition.value.perServing}/>}</>}{missingNutrition>0&&<p className={styles.warning}>КБЖУ: неполные данные у {missingNutrition} ингредиентов.</p>}{unresolved.length>0&&<p className={styles.warning}>Закупки: {unresolved.length} ингредиентов без расчёта.</p>}{!servings.trim()&&<p className={styles.warning}>Порции неизвестны; расчёт на порцию недоступен.</p>}<ExpansionItem heading="Приготовление"><FloatingLabel caption="Инструкция"><textarea rows={5} value={instructions} onChange={event=>setInstructions(event.target.value)}/></FloatingLabel></ExpansionItem><Button variant="text" onClick={()=>transition('meta')}>Изменить данные рецепта</Button></>}</>}
      {screen==='success'&&saved&&<><Badge tone="success" icon="check">Сохранён</Badge><p>{saved.title} теперь в разделе «Мои рецепты».</p>{entries.length===storedIndices.length&&<Button variant="outlined" onClick={()=>onComplete(saved)}>Открыть рецепт</Button>}</>}
    </div>
    <footer className={styles.footer}>
      {screen!=='success'&&screen!=='source'&&<Button variant="outlined" icon="back" disabled={busy||saving} onClick={back}>Назад</Button>}
      {screen==='source'&&<Button variant="outlined" onClick={onCancel}>Отмена</Button>}
      {primaryLabel&&<Button disabled={primaryDisabled||busy||saving} onClick={runPrimary}>{primaryLabel}</Button>}
    </footer>
  </div>
}
