import {ingredientPresentation} from '../../i18n/content/ingredients'
import {useLocale} from '../../i18n/react'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import type {Translate} from '../../i18n/types'
import {importIssueMessage} from './importMessages'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, focusField, markFieldError } from '../../ui/formValidation'
import { useNotify } from '../../ui/notify'
import { useOperationReport } from '../../app/operations'
import {useQuestion} from '../../ui/QuestionDialog'
import { previewCatalogueItem } from '../../infrastructure/recipes/resolve'
import { productSizeMatches } from '../../infrastructure/import/matching'
import { useEffect, useId, useRef, useState } from 'react'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import {normalizeQuantity,type InputUnit} from '../../domain/quantities'
import type { ResolvedRecipe } from '../../domain/recipes'
import {
  parseRecipeText, reviewImportedDraft,
  type ExtractedItem, type ImportedRecipeDraft, type ImportedRowDecision,
} from '../../infrastructure/import'
import styles from './RecipeImport.module.css'
import { Badge, Button } from '../../ui/components'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import { ingredientOptions } from '../catalogue/ingredientOptions'
import { IngredientFormDialog, ProductFormDialog } from '../catalogue/CatalogueScreen'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'

const unitKeys = {
  g: 'importText.unit.g', kg: 'importText.unit.kg', ml: 'importText.unit.ml', l: 'importText.unit.l', pcs: 'importText.unit.pcs', package: 'importText.unit.package', percent: 'importText.unit.percent',
} as const satisfies Record<InputUnit,string>

interface RowState {
  ingredientId: string
  productId: string
  amount: string
  unit: InputUnit | ''
  excluded: boolean
  reason: string
  confirmPackageSizeCorrection: boolean
  conversionNote?:MessageInput
  /** Only the decision fields are changed by one-tap removal; undo restores them. */
  quickRemoval?: Pick<RowState,'excluded'|'reason'>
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
    unit: !requiresNewAmount && source.unit !== null && source.unit in unitKeys ? source.unit as InputUnit : '',
    excluded: false,
    reason: '',
    confirmPackageSizeCorrection: false,
  }
}

function productLabel(t:Translate,product: Product): string {
  const size = product.purchaseMode === 'packaged' && product.packageQty !== undefined
    ? t('importText.packageDisplay',{count:product.packageQty/1000,unit:t(unitKeys[product.packageUnit])}) : t('importText.bulk')
  return [product.name, product.brand, size].filter(Boolean).join(' · ')
}

function parsePositive(value: string): number {
  const text = value.trim().replace(',', '.')
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN
}

function gramsText(milli:number){const fraction=String(milli%1000).padStart(3,'0').replace(/0+$/,'');return String(Math.floor(milli/1000))+(fraction?'.'+fraction:'')}

/** Explicit row-local measurement: never a new global catalogue coefficient.
 * The existing quantity domain handles exact fractions and milli rounding. */
function PieceMassRemedy({number,amount,onApply}:{number:number;amount:string;onApply:(grams:string,note:MessageInput)=>void}){
  const {t}=useLocale()
  const [mode,setMode]=useState<'total'|'measured'|'estimated'>('total')
  const [mass,setMass]=useState('')
  const [error,setError]=useState<MessageInput>('')
  const input=useRef<HTMLInputElement>(null),notify=useNotify()
  const id=useId(),errorId=id+'-error'
  function apply(){
    const weight=parsePositive(mass)
    if(!Number.isFinite(weight)||weight<=0){const detail=message('importText.positiveMass');setError(detail);notify(detail,'error');input.current?.focus({preventScroll:true});return}
    const result=mode==='total'?normalizeQuantity({amount:mass,unit:'g'},{baseUnit:'g'}):normalizeQuantity({amount,unit:'pcs'},{baseUnit:'g',pieceWeightG:weight})
    if(!result.ok||result.value.milli<=0){const detail=result.ok?message('importText.nonzeroMass'):result.error.message;setError(detail);notify(detail,'error');input.current?.focus({preventScroll:true});return}
    const grams=gramsText(result.value.milli)
    const note=mode==='total'?message('importText.noteTotal',{grams}):mode==='estimated'?message('importText.noteEstimated',{amount,mass:mass.trim(),grams}):message('importText.noteMeasured',{amount,mass:mass.trim(),grams})
    onApply(grams,note)
  }
  return <section className={styles.massRemedy} aria-label={t('importText.massAria',{number})}>
    <p className={styles.hint}>{t('importText.massHint')}</p>
    <FloatingLabel caption={<>{t('importText.massMethod',{number})}</>}><select value={mode} onChange={event=>{setMode(event.target.value as typeof mode);setMass('');setError('')}}>
      <option value="total">{t('importText.massTotal')}</option><option value="measured">{t('importText.massMeasured')}</option><option value="estimated">{t('importText.massEstimated')}</option>
    </select></FloatingLabel>
    <FloatingLabel caption={<>{mode==='total'?t('importText.massRow',{number}):t('importText.massEach',{number})}</>}><input id={id} ref={input} value={mass} inputMode="decimal" aria-invalid={Boolean(error)} aria-describedby={error?errorId:undefined} onChange={event=>{setMass(event.target.value);setError('')}} placeholder={t('importText.massPlaceholder')} />
      {error&&<small id={errorId} className="mf-field-error">{renderMessage(t,error)}</small>}
    </FloatingLabel>
    <Button variant="tonal" icon="check" onClick={apply}>{t('importText.massApply',{number})}</Button>
  </section>
}

function ReviewRow({
  source, row, index, ingredients, products, catalogueRepository, change, origin,
}: {
  source: ExtractedItem
  origin:'text'|'starter'|'ai'
  row: RowState
  index: number
  ingredients: readonly Ingredient[]
  products: readonly Product[]
  catalogueRepository: CatalogueRepository
  change: (row: RowState) => void
}) {
  const {t,locale}=useLocale()
  const number = index + 1
  const fieldset=useRef<HTMLFieldSetElement>(null)
  const restoreFocus=useRef(false)
  const entityTrigger=useRef<HTMLButtonElement|null>(null)
  const [createEntity,setCreateEntity]=useState<'ingredient'|'product'|null>(null)
  const notify=useNotify()
  const removed=Boolean(row.quickRemoval)
  useEffect(()=>{
    if(restoreFocus.current){restoreFocus.current=false;fieldset.current?.querySelector<HTMLButtonElement>('[data-quick-action]')?.focus({preventScroll:true})}
  },[removed])
  const applicableProducts=products.filter(product=>product.ingredientId===row.ingredientId)
  const linkedIngredients=new Map(ingredients.map(item=>[item.id,item]))
  const ranked=products.filter(product=>linkedIngredients.has(product.ingredientId)).sort((a,b)=>{
    const rank=(p:Product)=>p.ingredientId===row.ingredientId?(source.productCandidateIds.includes(p.id)?0:1):2
    return rank(a)-rank(b)||productLabel(t,a).localeCompare(productLabel(t,b),locale)
  })
  const productOptions:SearchOption[]=[{value:'',label:t('importText.noProduct')},...ranked.map(product=>{
    const linked=linkedIngredients.get(product.ingredientId)!
    const matching=product.ingredientId===row.ingredientId
    const presentation=ingredientPresentation(linked,locale)
    return {value:product.id,label:productLabel(t,product)+(matching?'':t('importText.ingredientSuffix',{name:presentation.name})),
      keywords:[product.name,product.brand??'',product.gtin14??'',...presentation.searchFields],
      group:matching?(source.productCandidateIds.includes(product.id)?t('importText.textCandidates'):t('importText.otherIngredientProducts')):t('importText.otherProducts')}
  })]
  const packageMode = row.unit === 'package' || row.unit === 'percent'
  const selectedProduct = applicableProducts.find(product => product.id === row.productId)
  const hasPackage = selectedProduct?.purchaseMode === 'packaged' && selectedProduct.packageQty !== undefined
  const mismatch=Boolean(packageMode&&selectedProduct&&source.packageSize&&!productSizeMatches(selectedProduct,source.packageSize))
  const field=(name:string)=>'import-row-'+number+'-'+name
  const selectedIngredient=linkedIngredients.get(row.ingredientId)
  const needsPieceMass=row.unit==='pcs'&&selectedIngredient?.baseUnit==='g'&&!(Number.isFinite(selectedIngredient.pieceWeightG)&&selectedIngredient.pieceWeightG!>0)
  const preview=row.ingredientId&&row.unit&&row.amount.trim()?previewCatalogueItem({id:source.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products):undefined
  const issues=source.issues.filter(issue=>issue.code!=='conversion-required'||!preview?.ok)
  function edit(patch: Partial<RowState>) {
    const replaced=(patch.ingredientId!==undefined&&patch.ingredientId!==row.ingredientId)||(patch.amount!==undefined&&patch.amount!==row.amount)||(patch.unit!==undefined&&patch.unit!==row.unit)
    change({ ...row,...(replaced?{conversionNote:undefined}:{}),...patch })
  }
  function applyMass(grams:string,note:MessageInput){
    const rowElement=fieldset.current
    if(rowElement)for(const name of ['amount','unit']){const target=rowElement.querySelector<HTMLElement>('#'+field(name));if(target)clearFieldError(rowElement,target)}
    edit({amount:grams,unit:'g',conversionNote:note,confirmPackageSizeCorrection:false})
    requestAnimationFrame(()=>fieldset.current?.querySelector<HTMLInputElement>('#'+field('amount'))?.focus({preventScroll:true}))
  }
  function selectProduct(product:Product){
    edit({ingredientId:product.ingredientId,productId:product.id,confirmPackageSizeCorrection:false})
  }
  function removeRow() {
    restoreFocus.current=true
    change({...row,quickRemoval:{excluded:row.excluded,reason:row.reason},
      excluded:true,reason:t('importText.removedReason')})
  }
  function restoreRow() {
    const {quickRemoval,...previous}=row
    if(quickRemoval){restoreFocus.current=true;change({...previous,...quickRemoval})}
  }
  if(row.quickRemoval) return <fieldset ref={fieldset} className={styles.removedRow}>
    <legend>{t('importText.row',{number})}</legend>
    <div className={styles.removedContent}><Badge tone="info">{t('importText.excluded')}</Badge><p className={styles.raw}>{source.rawText}</p><p className={styles.hint}>{t('importText.removedHint')}</p></div>
    <Button data-quick-action variant="tonal" icon="repeat" onClick={restoreRow} aria-label={t('importText.restoreRow',{number})}>{t('importText.restore')}</Button>
  </fieldset>
  return <fieldset ref={fieldset} className={styles.row}>
    <legend>{t('importText.sourceRow',{number})}</legend>
    <div className={styles.rowHeader}><p className={styles.raw}>{source.rawText}</p>
      <Button data-quick-action variant="text" icon="delete" className={styles.removeRow} onClick={removeRow}>{t('importText.removeRow',{number})}</Button>
    </div>
    <p className={styles.match}>
      {source.matchStatus === 'exact' ? t('importText.matchExact') : source.matchStatus === 'suggested'
        ? t('importText.matchSuggested') : source.matchStatus === 'ambiguous'
          ? t('importText.matchAmbiguous') : t('importText.matchMissing')}
      {source.brand && t('importText.brand',{name:source.brand})}
      {source.range && t('importText.range',{min:source.range.min,max:source.range.max})}
      {source.packageSize && t('importText.sourcePackage',{amount:source.packageSize.amount,unit:t(unitKeys[source.packageSize.unit])})}
    </p>
    {issues.length > 0 && <ul className={styles.issues}>
      {issues.map(issue => <li key={issue.code}>{renderMessage(t,importIssueMessage(issue,origin))}</li>)}
    </ul>}
    <label className={styles.check}>
      <input type="checkbox" checked={row.excluded} onChange={event => edit({ excluded: event.target.checked })} />
      <span>{t('importText.excludeRow',{number})}</span>
    </label>
    {row.excluded
      ? <FloatingLabel caption={<><RequiredText>{t('importText.exclusionReason',{number})}</RequiredText></>}><input id={field('reason')} required value={row.reason} onChange={event => edit({ reason: event.target.value })} placeholder={t('importText.exclusionPlaceholder')} />
      </FloatingLabel>
      : <>
        <div className={styles.rowGrid}>
          <SearchSelect id={field('ingredient')} label={t('importText.ingredientRow',{number})} required value={row.ingredientId}
            options={ingredientOptions(ingredients,source.candidateIds,locale)} placeholder={t('importText.chooseIngredient')}
            createLabel={t('importText.createIngredientRow',{number})} onCreate={trigger=>{entityTrigger.current=trigger;setCreateEntity('ingredient')}}
            onChange={ingredientId=>{
              if(ingredientId!==row.ingredientId)edit({ingredientId,productId:'',confirmPackageSizeCorrection:false})
            }}/>
          <SearchSelect id={field('product')} label={t('importText.productRow',{number})} required={packageMode}
            options={productOptions} value={row.productId} placeholder={t('importText.noProduct')}
            createLabel={t('importText.createProductRow',{number})} onCreate={trigger=>{entityTrigger.current=trigger;setCreateEntity('product')}}
            onChange={id=>{
              if(!id){edit({productId:'',confirmPackageSizeCorrection:false});return}
              const product=products.find(item=>item.id===id)
              if(product)selectProduct(product)
            }}/>
          <FloatingLabel caption={<><RequiredText>{t('importText.amountRow',{number})}</RequiredText></>}><input id={field('amount')} required value={row.amount} onChange={event => edit({ amount: event.target.value })} autoComplete="off" placeholder={t('importText.amountPlaceholder')} />
          </FloatingLabel>
          <FloatingLabel caption={<><RequiredText>{t('importText.unitRow',{number})}</RequiredText></>}><select id={field('unit')} required value={row.unit} onChange={event => edit({ unit: event.target.value as InputUnit | '', confirmPackageSizeCorrection: false })}>
              <option value="">{t('importText.chooseUnit')}</option>
              {Object.entries(unitKeys).map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
            </select>
          </FloatingLabel>
        </div>
        {needsPieceMass&&<PieceMassRemedy number={number} amount={row.amount} onApply={applyMass}/>}
        {row.conversionNote&&<p className={styles.hint}>{t('importText.conversionNote',{note:renderMessage(t,row.conversionNote)})}</p>}
        {source.unit === 'tbsp' || source.unit === 'tsp' || source.unit === 'glass'
          ? <p className={styles.hint}>{t('importText.measureHint')}</p> : null}
        {packageMode && !hasPackage && <p className={styles.hint}>{t('importText.packageHint')}</p>}
        {packageMode && selectedProduct && source.packageSize && <label className={styles.check}>
          <input id={field('package')} type="checkbox" required={mismatch} checked={row.confirmPackageSizeCorrection}
            onChange={event => edit({ confirmPackageSizeCorrection: event.target.checked })} />
          {mismatch?<RequiredText>{t('importText.confirmPackage',{number})}</RequiredText>:<span>{t('importText.confirmPackage',{number})}</span>}
        </label>}
      </>}
    {createEntity==='ingredient'&&<IngredientFormDialog title={t('importText.newIngredient')} repository={catalogueRepository}
      returnFocusRef={entityTrigger} cancel={()=>setCreateEntity(null)} onSaved={saved=>{
        edit({ingredientId:saved.id,productId:'',confirmPackageSizeCorrection:false});setCreateEntity(null)
      }}/>}
    {createEntity==='product'&&<ProductFormDialog portal title={t('importText.newProduct')} repository={catalogueRepository}
      returnFocusRef={entityTrigger} initialIngredientId={row.ingredientId} ingredients={[...ingredients]}
      lookupLocal={code=>catalogueRepository.findByBarcode(code)} cancel={()=>setCreateEntity(null)}
      save={async(draft,photo)=>{const saved=await catalogueRepository.saveProduct(draft,photo);selectProduct(saved);setCreateEntity(null);notify(message('importText.productSaved'))}}/>}

  </fieldset>
}

export function RecipeImport({ ingredients, products, catalogueRepository=catalogue, hideTitle=false, initialDraft, initialSource, onAccept, onCancel }: {
  ingredients: readonly Ingredient[]
  products: readonly Product[]
  catalogueRepository?:CatalogueRepository
  hideTitle?:boolean
  initialDraft?:ImportedRecipeDraft
  initialSource?:'starter'
  onAccept: (recipe: ResolvedRecipe) => void
  onCancel: () => void
}) {
  const {t}=useLocale()
  const [origin,setOrigin]=useState<'text'|'starter'|'ai'>(initialSource==='starter'?'starter':initialDraft?'ai':'text')
  const [text, setText] = useState(initialDraft?.rawText??'')
  const [parsedText,setParsedText]=useState(initialDraft?.rawText??'')
  const [draft, setDraft] = useState<ImportedRecipeDraft | null>(initialDraft??null)
  const [title, setTitle] = useState(initialDraft?.title??'')
  const [servings, setServings] = useState(initialDraft?.servings==null?'':String(initialDraft.servings))
  const [instructions, setInstructions] = useState([initialDraft?.instructions,initialDraft?.notes].filter(Boolean).join('\n\n'))
  const [rows, setRows] = useState<RowState[]>(()=>initialDraft?.items.map(initialRow)??[])
  const scope=useRef<HTMLElement>(null)
  const notify=useNotify(),ask=useQuestion()
  const [notice, setNotice] = useState<MessageInput>('')
  const [reviewError,setReviewError]=useState(false)
  useOperationReport({label:title.trim()?t('importText.operationNamed',{name:title.trim().slice(0,100)}):t('importText.title'),
    dirty:true,status:reviewError?'error':draft?'ready':'draft'})

  async function parse() {
    if(draft&&text.trim()&&!await ask({title:message('importText.replaceTitle'),message:message('importText.replaceMessage'),confirmLabel:message('importText.replace'),cancelLabel:message('importText.keep')}))return
    setReviewError(false)
    if(scope.current)clearFieldError(scope.current)
    if(!text.trim()){
      const detail=message('importText.enterText')
      const target=scope.current?.querySelector<HTMLElement>('#import-text')
      if(scope.current&&target)markFieldError(scope.current,target,renderMessage(t,detail))
      setReviewError(true);notify(detail,'error');return
    }
    const next = parseRecipeText(text, { ingredients, products })
    setParsedText(text)
    setDraft(next)
    setOrigin('text')
    setTitle(next.title ?? '')
    setServings(next.servings === null ? '' : String(next.servings))
    setInstructions([next.instructions, next.notes].filter(Boolean).join('\n\n'))
    setRows(next.items.map(initialRow))
    setNotice(message('importText.recognized',{count:next.items.length}))
  }

  function accept() {
    if(!draft||!scope.current||text!==parsedText)return
    const panel=scope.current
    clearFieldError(panel)
    let first:{target:HTMLElement;message:string}|undefined
    function invalid(id:string,message:string){
      const target=panel.querySelector<HTMLElement>('#'+CSS.escape(id))
      if(!target)return
      markFieldError(panel,target,message,{focus:false})
      first??={target,message}
    }
    if(!title.trim())invalid('import-title',t('importText.enterTitle'))
    if(!Number.isFinite(parsePositive(servings))||parsePositive(servings)<=0)invalid('import-servings',t('importText.enterServings'))
    if(!rows.length)invalid('import-text',t('importText.enterItems'))
    const decisions: ImportedRowDecision[] = []
    for (const [index, row] of rows.entries()) {
      const source=draft.items[index]
      if(!source)continue
      const number=index+1
      const field=(name:string)=>'import-row-'+number+'-'+name
      if(row.excluded){
        if(!row.reason.trim())invalid(field('reason'),t('importText.reasonError',{number}))
        decisions.push({rowId:source.id,confirmed:true,excluded:true,reason:row.reason})
      }else{
        const ingredient=ingredients.find(item=>item.id===row.ingredientId)
        const product=products.find(item=>item.id===row.productId)
        const packageMode=row.unit==='package'||row.unit==='percent'
        if(!ingredient)invalid(field('ingredient'),t('importText.ingredientError',{number}))
        if((packageMode&&!product)||(row.productId&&(!product||product.ingredientId!==row.ingredientId)))invalid(field('product'),t('importText.productError',{number}))
        if(!row.amount.trim())invalid(field('amount'),t('importText.amountError',{number}))
        if(!row.unit)invalid(field('unit'),t('importText.unitError',{number}))
        if(ingredient&&row.unit&&row.amount.trim()&&(!packageMode||product)&&(!row.productId||product?.ingredientId===ingredient.id)){
          const result=previewCatalogueItem({id:source.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products)
          if(!result.ok){
            const name=result.error.code==='MISSING_PACKAGE'||result.error.code==='INVALID_PACKAGE'?'product':
              ['MISSING_CONVERSION','INVALID_FACTOR','INVALID_UNIT'].includes(result.error.code)?'unit':'amount'
            invalid(field(name),result.error.message)
          }
          if(packageMode&&product&&source.packageSize&&!productSizeMatches(product,source.packageSize)&&!row.confirmPackageSizeCorrection)
            invalid(field('package'),t('importText.correctPackage'))
        }
        if(row.unit)decisions.push({rowId:source.id,confirmed:true,ingredientId:row.ingredientId,
          ...(row.productId?{productId:row.productId}:{}),amount:row.amount,unit:row.unit,
          ...(row.confirmPackageSizeCorrection?{confirmPackageSizeCorrection:true}:{})})
      }
    }
    if(first){setReviewError(true);focusField(first.target);notify(first.message,'error');return}
    const conversions=rows.flatMap((row,index)=>!row.excluded&&row.conversionNote?['- '+draft.items[index]?.rawText+' — '+renderMessage(t,row.conversionNote)]:[])
    const notes=[instructions,conversions.length?t('importText.massNotes',{rows:conversions.join('\n')}):''].filter(Boolean).join('\n\n')
    const reviewed = reviewImportedDraft(draft, {
      recipeId: crypto.randomUUID(), title, servings: parsePositive(servings),
      instructions:notes, rows: decisions,
    }, { ingredients, products })
    if (!reviewed.ok) { setReviewError(true);notify(reviewed.error.message,'error'); return }
    onAccept(reviewed.value)
  }

  return <section ref={scope} className={`${styles.panel} ${hideTitle?styles.dialogPanel:''}`} aria-label={hideTitle?(initialSource==='starter'?t('importText.starterReview'):t('importText.title')):undefined} aria-labelledby={hideTitle?undefined:'recipe-import-title'} data-no-swipe data-validation-form onChange={event=>{const panel=event.currentTarget,target=event.target;if(target instanceof HTMLElement&&panel.contains(target)){setReviewError(false);queueMicrotask(()=>{if(panel.contains(target))clearFieldError(panel,target)})}}}>
    {!hideTitle&&<h2 id="recipe-import-title">{t('importText.title')}</h2>}
    {initialSource==='starter'?<p className={styles.hint}>{t('importText.starterHint')}</p>:<>
    <p className={styles.hint}>{t('importText.textHint')}</p>
    <FloatingLabel caption={<><RequiredText>{t('importText.recipeText')}</RequiredText></>}><textarea id="import-text" required rows={7} value={text} onChange={event => {
        setText(event.target.value)
        setNotice('')
          }} placeholder={t('importText.example')} />
    </FloatingLabel>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={parse}>{t('importText.recognize')}</button>
      <button type="button" className={styles.secondary} onClick={onCancel}>{t('importText.cancel')}</button>
    </div>
    {draft&&text!==parsedText&&<p className={styles.hint}>{t('importText.stale')}{' '}<Button variant="text" onClick={()=>setText(parsedText)}>{t('importText.restoreSource')}</Button>.</p>}
    </>}
    {notice && <p role="status"  className={styles.hint}>{renderMessage(t,notice)}</p>}
    {draft && <>
      {draft.issues.length > 0 && <ul className={styles.issues}>
        {draft.issues.map(issue => <li key={issue.code}>{renderMessage(t,importIssueMessage(issue,origin))}</li>)}
      </ul>}
      <div className={styles.rowGrid}>
        <FloatingLabel caption={<><RequiredText>{origin==='starter'?t('importText.titleLabelStarter'):t('importText.titleLabelText')}</RequiredText></>}><input id="import-title" required value={title} onChange={event => setTitle(event.target.value)} /></FloatingLabel>
        <FloatingLabel caption={<><RequiredText>{origin==='starter'?t('importText.servingsLabelStarter'):t('importText.servingsLabelText')}</RequiredText></>}><input id="import-servings" required value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" /></FloatingLabel>
      </div>
      {draft.items.map((source, index) => {
        const row = rows[index]
        return row && <ReviewRow key={source.id} source={source} origin={origin} row={row} index={index} ingredients={ingredients}
          products={products} catalogueRepository={catalogueRepository} change={next => {
            setReviewError(false)
            const previous=rows[index]
            if(scope.current&&previous){
              const panel=scope.current
              for(const [key,field] of [['ingredientId','ingredient'],['productId','product']] as const){
                if(previous[key]!==next[key]){
                  const target=panel.querySelector<HTMLElement>('#import-row-'+(index+1)+'-'+field)
                  if(target)clearFieldError(panel,target)
                }
              }
            }
            setRows(current => current.map((entry, i) => i === index ? next : entry))
                  }} />
      })}
      <FloatingLabel caption={<>{origin==='starter'?t('importText.methodLabelStarter'):t('importText.methodLabelText')}</>}><textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></FloatingLabel>
      <p className={styles.hint}>{t('importText.exclusionsHint')}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={text!==parsedText} onClick={accept}>{t('importText.transfer')}</button>
      </div>
    </>}
  </section>
}
