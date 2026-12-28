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

const units: Record<InputUnit, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', pcs: 'шт.', package: 'Доля упаковки', percent: '% упаковки',
}

interface RowState {
  ingredientId: string
  productId: string
  amount: string
  unit: InputUnit | ''
  excluded: boolean
  reason: string
  confirmPackageSizeCorrection: boolean
  conversionNote?:string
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
    unit: !requiresNewAmount && source.unit !== null && source.unit in units ? source.unit as InputUnit : '',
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

function gramsText(milli:number){const fraction=String(milli%1000).padStart(3,'0').replace(/0+$/,'');return String(Math.floor(milli/1000))+(fraction?'.'+fraction:'')}

/** Explicit row-local measurement: never a new global catalogue coefficient.
 * The existing quantity domain handles exact fractions and milli rounding. */
function PieceMassRemedy({number,amount,onApply}:{number:number;amount:string;onApply:(grams:string,note:string)=>void}){
  const [mode,setMode]=useState<'total'|'measured'|'estimated'>('total')
  const [mass,setMass]=useState('')
  const [error,setError]=useState('')
  const input=useRef<HTMLInputElement>(null),notify=useNotify()
  const id=useId(),errorId=id+'-error'
  function apply(){
    const weight=parsePositive(mass)
    if(!Number.isFinite(weight)||weight<=0){const message='Укажите положительную массу в граммах.';setError(message);notify(message,'error');input.current?.focus({preventScroll:true});return}
    const result=mode==='total'?normalizeQuantity({amount:mass,unit:'g'},{baseUnit:'g'}):normalizeQuantity({amount,unit:'pcs'},{baseUnit:'g',pieceWeightG:weight})
    if(!result.ok||result.value.milli<=0){const message=result.ok?'Масса должна быть больше нуля.':result.error.message;setError(message);notify(message,'error');input.current?.focus({preventScroll:true});return}
    const grams=gramsText(result.value.milli)
    const note=mode==='total'?'фактическая масса всей строки: '+grams+' г':
      amount+' шт. × '+mass.trim()+' г/шт. = '+grams+' г ('+(mode==='estimated'?'оценка по введённой массе':'измеренная масса одной штуки')+')'
    onApply(grams,note)
  }
  return <section className={styles.massRemedy} aria-label={'Уточнение массы строки '+number}>
    <p className={styles.hint}>Для перевода штук в граммы нужен вес съедобной части. Уточните массу только для этого рецепта; каталог не изменится.</p>
    <FloatingLabel caption={<> Способ уточнения массы строки {number} </>}><select value={mode} onChange={event=>{setMode(event.target.value as typeof mode);setMass('');setError('')}}>
      <option value="total">Фактическая масса всей строки</option><option value="measured">Измеренный вес одной штуки</option><option value="estimated">Оценка веса одной штуки</option>
    </select></FloatingLabel>
    <FloatingLabel caption={<> {mode==='total'?'Масса всей строки '+number+', г':'Вес одной штуки строки '+number+', г'} </>}><input id={id} ref={input} value={mass} inputMode="decimal" aria-invalid={Boolean(error)} aria-describedby={error?errorId:undefined} onChange={event=>{setMass(event.target.value);setError('')}} placeholder="Введите массу" />
      {error&&<small id={errorId} className="mf-field-error">{error}</small>}
    </FloatingLabel>
    <Button variant="tonal" icon="check" onClick={apply}>Применить граммы строки {number}</Button>
  </section>
}

function ReviewRow({
  source, row, index, ingredients, products, catalogueRepository, change,
}: {
  source: ExtractedItem
  row: RowState
  index: number
  ingredients: readonly Ingredient[]
  products: readonly Product[]
  catalogueRepository: CatalogueRepository
  change: (row: RowState) => void
}) {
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
    return rank(a)-rank(b)||productLabel(a).localeCompare(productLabel(b),'ru')
  })
  const productOptions:SearchOption[]=[{value:'',label:'Без конкретного товара'},...ranked.map(product=>{
    const linked=linkedIngredients.get(product.ingredientId)!
    const matching=product.ingredientId===row.ingredientId
    return {value:product.id,label:productLabel(product)+(matching?'':' · Ингредиент: '+linked.name),
      keywords:[product.name,product.brand??'',product.gtin14??'',linked.name,...linked.aliases],
      group:matching?(source.productCandidateIds.includes(product.id)?'Кандидаты из текста':'Другие товары этого ингредиента'):'Другие товары каталога'}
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
  function applyMass(grams:string,note:string){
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
      excluded:true,reason:'Неверно распознано'})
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
    {issues.length > 0 && <ul className={styles.issues}>
      {issues.map(issue => <li key={issue.code}>{issue.message}</li>)}
    </ul>}
    <label className={styles.check}>
      <input type="checkbox" checked={row.excluded} onChange={event => edit({ excluded: event.target.checked })} />
      <span>Исключить строку {number} из количественного рецепта</span>
    </label>
    {row.excluded
      ? <FloatingLabel caption={<> <RequiredText>Причина исключения {number}</RequiredText> </>}><input id={field('reason')} required value={row.reason} onChange={event => edit({ reason: event.target.value })} placeholder="Например, по вкусу" />
      </FloatingLabel>
      : <>
        <div className={styles.rowGrid}>
          <SearchSelect id={field('ingredient')} label={'Ингредиент строки '+number} required value={row.ingredientId}
            options={ingredientOptions(ingredients,source.candidateIds)} placeholder="Выберите ингредиент"
            createLabel={'Создать ингредиент строки '+number} onCreate={trigger=>{entityTrigger.current=trigger;setCreateEntity('ingredient')}}
            onChange={ingredientId=>{
              if(ingredientId!==row.ingredientId)edit({ingredientId,productId:'',confirmPackageSizeCorrection:false})
            }}/>
          <SearchSelect id={field('product')} label={'Товар строки '+number} required={packageMode}
            options={productOptions} value={row.productId} placeholder="Без конкретного товара"
            createLabel={'Создать товар строки '+number} onCreate={trigger=>{entityTrigger.current=trigger;setCreateEntity('product')}}
            onChange={id=>{
              if(!id){edit({productId:'',confirmPackageSizeCorrection:false});return}
              const product=products.find(item=>item.id===id)
              if(product)selectProduct(product)
            }}/>
          <FloatingLabel caption={<> <RequiredText>Количество строки {number}</RequiredText> </>}><input id={field('amount')} required value={row.amount} onChange={event => edit({ amount: event.target.value })} autoComplete="off" placeholder="Например, 100 или 1/2" />
          </FloatingLabel>
          <FloatingLabel caption={<> <RequiredText>Единица строки {number}</RequiredText> </>}><select id={field('unit')} required value={row.unit} onChange={event => edit({ unit: event.target.value as InputUnit | '', confirmPackageSizeCorrection: false })}>
              <option value="">Уточните единицу</option>
              {Object.entries(units).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </FloatingLabel>
        </div>
        {needsPieceMass&&<PieceMassRemedy number={number} amount={row.amount} onApply={applyMass}/>}
        {row.conversionNote&&<p className={styles.hint}>Уточнено: {row.conversionNote}. Исходная строка сохранена.</p>}
        {source.unit === 'tbsp' || source.unit === 'tsp' || source.unit === 'glass'
          ? <p className={styles.hint}>Введите подтверждённый итоговый объём в мл или массу в граммах; ложка/стакан не переводятся автоматически.</p> : null}
        {packageMode && !hasPackage && <p className={styles.hint}>Для доли упаковки необходимо выбрать товар с заданной фасовкой.</p>}
        {packageMode && selectedProduct && source.packageSize && <label className={styles.check}>
          <input id={field('package')} type="checkbox" required={mismatch} checked={row.confirmPackageSizeCorrection}
            onChange={event => edit({ confirmPackageSizeCorrection: event.target.checked })} />
          {mismatch?<RequiredText>Я подтверждаю изменение фасовки строки {number}, если она отличается от указанной в исходнике</RequiredText>:<span>Я подтверждаю изменение фасовки строки {number}, если она отличается от указанной в исходнике</span>}
        </label>}
      </>}
    {createEntity==='ingredient'&&<IngredientFormDialog title="Новый ингредиент" repository={catalogueRepository}
      returnFocusRef={entityTrigger} cancel={()=>setCreateEntity(null)} onSaved={saved=>{
        edit({ingredientId:saved.id,productId:'',confirmPackageSizeCorrection:false});setCreateEntity(null)
      }}/>}
    {createEntity==='product'&&<ProductFormDialog portal title="Добавить товар в рецепт" repository={catalogueRepository}
      returnFocusRef={entityTrigger} initialIngredientId={row.ingredientId} ingredients={[...ingredients]}
      lookupLocal={code=>catalogueRepository.findByBarcode(code)} cancel={()=>setCreateEntity(null)}
      save={async(draft,photo)=>{const saved=await catalogueRepository.saveProduct(draft,photo);selectProduct(saved);setCreateEntity(null);notify('Товар сохранён.')}}/>}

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
  const sourceLabel=initialSource==='starter'?'из подборки':'из текста'
  const [text, setText] = useState(initialDraft?.rawText??'')
  const [parsedText,setParsedText]=useState(initialDraft?.rawText??'')
  const [draft, setDraft] = useState<ImportedRecipeDraft | null>(initialDraft??null)
  const [title, setTitle] = useState(initialDraft?.title??'')
  const [servings, setServings] = useState(initialDraft?.servings==null?'':String(initialDraft.servings))
  const [instructions, setInstructions] = useState([initialDraft?.instructions,initialDraft?.notes].filter(Boolean).join('\n\n'))
  const [rows, setRows] = useState<RowState[]>(()=>initialDraft?.items.map(initialRow)??[])
  const scope=useRef<HTMLElement>(null)
  const notify=useNotify(),ask=useQuestion()
  const [notice, setNotice] = useState('')
  const [reviewError,setReviewError]=useState(false)
  useOperationReport({label:title.trim()?'Импорт: '+title.trim().slice(0,100):'Импорт рецепта из текста',
    dirty:true,status:reviewError?'error':draft?'ready':'draft'})

  async function parse() {
    if(draft&&text.trim()&&!await ask({title:'Заменить черновик рецепта?',message:'Несохранённые правки строк будут потеряны.',confirmLabel:'Заменить черновик',cancelLabel:'Оставить прежний'}))return
    setReviewError(false)
    if(scope.current)clearFieldError(scope.current)
    if(!text.trim()){
      const message='Введите текст рецепта.'
      const target=scope.current?.querySelector<HTMLElement>('#import-text')
      if(scope.current&&target)markFieldError(scope.current,target,message)
      setReviewError(true);notify(message,'error');return
    }
    const next = parseRecipeText(text, { ingredients, products })
    setParsedText(text)
    setDraft(next)
    setTitle(next.title ?? '')
    setServings(next.servings === null ? '' : String(next.servings))
    setInstructions([next.instructions, next.notes].filter(Boolean).join('\n\n'))
    setRows(next.items.map(initialRow))
    setNotice(`Распознано строк: ${next.items.length}. Проверьте ингредиенты; ошибочные строки можно удалить одним нажатием.`)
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
    if(!title.trim())invalid('import-title','Укажите название рецепта.')
    if(!Number.isFinite(parsePositive(servings))||parsePositive(servings)<=0)invalid('import-servings','Укажите положительное число порций.')
    if(!rows.length)invalid('import-text','В тексте нет строк ингредиентов.')
    const decisions: ImportedRowDecision[] = []
    for (const [index, row] of rows.entries()) {
      const source=draft.items[index]
      if(!source)continue
      const number=index+1
      const field=(name:string)=>'import-row-'+number+'-'+name
      if(row.excluded){
        if(!row.reason.trim())invalid(field('reason'),'Строка '+number+': укажите причину исключения.')
        decisions.push({rowId:source.id,confirmed:true,excluded:true,reason:row.reason})
      }else{
        const ingredient=ingredients.find(item=>item.id===row.ingredientId)
        const product=products.find(item=>item.id===row.productId)
        const packageMode=row.unit==='package'||row.unit==='percent'
        if(!ingredient)invalid(field('ingredient'),'Строка '+number+': выберите ингредиент.')
        if((packageMode&&!product)||(row.productId&&(!product||product.ingredientId!==row.ingredientId)))invalid(field('product'),'Строка '+number+': выберите подходящий товар.')
        if(!row.amount.trim())invalid(field('amount'),'Строка '+number+': заполните ингредиент, количество и единицу.')
        if(!row.unit)invalid(field('unit'),'Строка '+number+': укажите единицу.')
        if(ingredient&&row.unit&&row.amount.trim()&&(!packageMode||product)&&(!row.productId||product?.ingredientId===ingredient.id)){
          const result=previewCatalogueItem({id:source.id,ingredientId:row.ingredientId,productId:row.productId||undefined,inputAmount:row.amount,inputUnit:row.unit},ingredients,products)
          if(!result.ok){
            const name=result.error.code==='MISSING_PACKAGE'||result.error.code==='INVALID_PACKAGE'?'product':
              ['MISSING_CONVERSION','INVALID_FACTOR','INVALID_UNIT'].includes(result.error.code)?'unit':'amount'
            invalid(field(name),result.error.message)
          }
          if(packageMode&&product&&source.packageSize&&!productSizeMatches(product,source.packageSize)&&!row.confirmPackageSizeCorrection)
            invalid(field('package'),'Подтвердите исправление фасовки, указанной в исходном тексте.')
        }
        if(row.unit)decisions.push({rowId:source.id,confirmed:true,ingredientId:row.ingredientId,
          ...(row.productId?{productId:row.productId}:{}),amount:row.amount,unit:row.unit,
          ...(row.confirmPackageSizeCorrection?{confirmPackageSizeCorrection:true}:{})})
      }
    }
    if(first){setReviewError(true);focusField(first.target);notify(first.message,'error');return}
    const conversions=rows.flatMap((row,index)=>!row.excluded&&row.conversionNote?['- '+draft.items[index]?.rawText+' — '+row.conversionNote]:[])
    const notes=[instructions,conversions.length?'Уточнение массы при импорте:\n'+conversions.join('\n'):''].filter(Boolean).join('\n\n')
    const reviewed = reviewImportedDraft(draft, {
      recipeId: crypto.randomUUID(), title, servings: parsePositive(servings),
      instructions:notes, rows: decisions,
    }, { ingredients, products })
    if (!reviewed.ok) { setReviewError(true);notify(reviewed.error.message,'error'); return }
    onAccept(reviewed.value)
  }

  return <section ref={scope} className={`${styles.panel} ${hideTitle?styles.dialogPanel:''}`} aria-label={hideTitle?(initialSource==='starter'?'Проверка готового рецепта':'Импорт рецепта из текста'):undefined} aria-labelledby={hideTitle?undefined:'recipe-import-title'} data-no-swipe data-validation-form onChange={event=>{const panel=event.currentTarget,target=event.target;if(target instanceof HTMLElement&&panel.contains(target)){setReviewError(false);queueMicrotask(()=>{if(panel.contains(target))clearFieldError(panel,target)})}}}>
    {!hideTitle&&<h2 id="recipe-import-title">Импорт рецепта из текста</h2>}
    {initialSource==='starter'?<p className={styles.hint}>Проверьте исходные строки готового рецепта. Неизвестное количество и меры нужно уточнить либо явно исключить. Рецепт сохраняется только после окончательного подтверждения.</p>:<>
    <p className={styles.hint}>Вставьте текст рецепта на русском и проверьте ингредиенты. Рецепт сохранится только после нажатия «Сохранить рецепт». Новые ингредиенты и товары сохраняются отдельно при подтверждении их карточек.</p>
    <FloatingLabel caption={<> <RequiredText>Текст рецепта</RequiredText> </>}><textarea id="import-text" required rows={7} value={text} onChange={event => {
        setText(event.target.value)
        setNotice('')
          }} placeholder={'Блюдо (2 порции)\nГречка — 100 г\nСоль — по вкусу'} />
    </FloatingLabel>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} onClick={parse}>Распознать текст</button>
      <button type="button" className={styles.secondary} onClick={onCancel}>Отмена импорта</button>
    </div>
    {draft&&text!==parsedText&&<p className={styles.hint}>Исходник изменён. Распознайте новый текст или <Button variant="text" onClick={()=>setText(parsedText)}>Вернуть исходник</Button>.</p>}
    </>}
    {notice && <p role="status"  className={styles.hint}>{notice}</p>}
    {draft && <>
      {draft.issues.length > 0 && <ul className={styles.issues}>
        {draft.issues.map(issue => <li key={issue.code}>{issue.message}</li>)}
      </ul>}
      <div className={styles.rowGrid}>
        <FloatingLabel caption={<> <RequiredText>Название {sourceLabel}</RequiredText> </>}><input id="import-title" required value={title} onChange={event => setTitle(event.target.value)} /></FloatingLabel>
        <FloatingLabel caption={<> <RequiredText>Порции {sourceLabel}</RequiredText> </>}><input id="import-servings" required value={servings} onChange={event => setServings(event.target.value)} inputMode="decimal" /></FloatingLabel>
      </div>
      {draft.items.map((source, index) => {
        const row = rows[index]
        return row && <ReviewRow key={source.id} source={source} row={row} index={index} ingredients={ingredients}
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
      <FloatingLabel caption={<> Приготовление {sourceLabel} </>}><textarea rows={4} value={instructions} onChange={event => setInstructions(event.target.value)} /></FloatingLabel>
      <p className={styles.hint}>Удалённые строки не участвуют в расчётах; их исходный текст остаётся в заметках. После переноса можно редактировать рецепт; для записи в браузер нажмите «Сохранить рецепт».</p>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={text!==parsedText} onClick={accept}>Перенести в форму рецепта</button>
      </div>
    </>}
  </section>
}
