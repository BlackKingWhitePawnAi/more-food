import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { BaseUnit, Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft } from '../../domain/catalogue/types'
import { searchIngredients, searchProducts } from '../../domain/catalogue/search'
import { CatalogueError, toMilliQuantity } from '../../domain/catalogue/validation'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import styles from './CatalogueScreen.module.css'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { LabelOcrDialog, type LabelReviewDraft } from '../label-ocr/LabelOcrDialog'
import { Badge, Button, IconButton, Field, Chip } from '../../ui/components'
import { Icon } from '../../app/Icon'
import { useNotify } from '../../ui/notify'
import { SearchSelect } from '../../ui/SearchSelect'
import { ingredientOptions } from './ingredientOptions'

const unitLabels: Record<BaseUnit, string> = { g: 'г', ml: 'мл', pcs: 'шт.' }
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
type CatalogueControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
const fieldNames:Record<string,string> = {
  name:'название',ingredientId:'ингредиент',qty:'размер упаковки',unit:'единицу',
  density:'плотность',weight:'вес штуки',step:'шаг покупки',shelfLife:'срок хранения',
  kcal:'калорийность',proteinG:'белки',fatG:'жиры',carbsG:'углеводы',
}
function removeFieldError(form:HTMLFormElement) {
  for (const control of form.querySelectorAll<HTMLElement>('[data-catalogue-invalid]')) {
    control.removeAttribute('aria-invalid')
    control.removeAttribute('aria-describedby')
    control.removeAttribute('data-catalogue-invalid')
  }
}
function validateCatalogueForm(form: HTMLFormElement, summaryId:string): string {
  removeFieldError(form)
  // Respect document order; whitespace passes required but is not a valid domain name.
  const invalid=Array.from(form.querySelectorAll<CatalogueControl>('input, select, textarea')).find(control=>
    control.willValidate&&(!control.validity.valid||(control.name==='name'&&!control.value.trim())))
  if(!invalid)return ''
  const label=fieldNames[invalid.name]??'значение поля'
  const validity=invalid.validity
  const message=invalid.name==='name'&&!invalid.value.trim()||validity.valueMissing
    ? 'Заполните '+label+'.'
    : validity.badInput || validity.typeMismatch ? 'Введите корректное значение: '+label+'.'
    : validity.rangeUnderflow || validity.rangeOverflow ? 'Проверьте допустимый диапазон: '+label+'.'
    : validity.stepMismatch ? 'Проверьте точность числа: '+label+'.'
    : 'Проверьте '+label+'.'
  invalid.setAttribute('aria-invalid','true')
  invalid.setAttribute('aria-describedby',summaryId)
  invalid.setAttribute('data-catalogue-invalid','')
  invalid.focus({preventScroll:true});invalid.scrollIntoView({block:'center'})
  return message
}

function NutritionFields({ nutrition = defaultNutrition }: { nutrition?: Nutrition }) {
  return <fieldset><legend>КБЖУ (неизвестное оставьте пустым)</legend>
    <label>На <select name="basis" defaultValue={nutrition.basis}>
      <option value="per100g">100 г</option><option value="per100ml">100 мл</option>
    </select></label>
    <div className={styles.grid}>{nutrientKeys.map(key => <label key={key}>{nutrientLabels[key]}
      <input name={key} type="number" step="any" min="0" defaultValue={nutrition[key] ?? ''} />
    </label>)}</div>
  </fieldset>
}

function UnitOptions() {
  return <>{Object.entries(unitLabels).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</>
}
function IngredientForm({ initial, save, cancel }: {
  initial?: Ingredient; save: (draft: IngredientDraft) => Promise<void>; cancel: () => void
}) {
  const [error, setError] = useState('')
  const [validationError,setValidationError]=useState('')
  const validationId=useId()
  const saving=useRef(false)
  const [busy, setBusy] = useState(false)
  const notify=useNotify()
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving.current) return
    const invalid=validateCatalogueForm(event.currentTarget,validationId)
    setValidationError(invalid);setError('')
    if(invalid)return
    saving.current=true
    setBusy(true)
    try {
      const data = new FormData(event.currentTarget)
      const nutrition = nutritionFromForm(data)
      const density = numeric(data, 'density')
      const weight = numeric(data, 'weight')
      const category = value(data, 'category')
      const draft: IngredientDraft = {
        id: initial?.id ?? crypto.randomUUID(), name: value(data, 'name'),
        aliases: value(data, 'aliases').split(',').map(alias => alias.trim()).filter(Boolean),
        baseUnit: initial?.baseUnit ?? value(data, 'unit') as BaseUnit,
        source: initial?.source ?? 'manual',
        ...(initial?.sourceId ? { sourceId: initial.sourceId } : {}),
        ...(initial?.sourceUrl ? { sourceUrl: initial.sourceUrl } : {}),
        ...(initial?.retrievedAt ? { retrievedAt: initial.retrievedAt } : {}),
        ...(initial?.license ? { license: initial.license } : {}),
        ...(category ? { category } : {}),
        ...(density !== undefined ? { densityGPerMl: density } : {}),
        ...(weight !== undefined ? { pieceWeightG: weight } : {}),
        ...(nutrition ? { defaultNutrition: nutrition } : {}),
      }
      await save(draft)
    } catch (e) { const message=e instanceof Error?e.message:'Не удалось сохранить ингредиент.';setError(message);notify(message,'error') }
    finally { saving.current=false;setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form} noValidate aria-busy={busy} onChange={event=>{removeFieldError(event.currentTarget);setValidationError('')}}>
    <h3>{initial ? 'Редактировать ингредиент' : 'Новый ингредиент'}</h3>
    <label>Название <input name="name" required defaultValue={initial?.name ?? ''} /></label>
    <label>Синонимы через запятую <input name="aliases" defaultValue={initial?.aliases.join(', ') ?? ''} /></label>
    <div className={styles.grid}>
      <label>Категория <input name="category" defaultValue={initial?.category ?? ''} /></label>
      <label>Базовая единица <select name="unit" disabled={Boolean(initial)} defaultValue={initial?.baseUnit ?? 'g'}><UnitOptions /></select></label>
      <label>Плотность, г/мл (необязательно) <input name="density" type="number" step="any" min="0" defaultValue={initial?.densityGPerMl ?? ''} /></label>
      <label>Вес съедобной части штуки, г <input name="weight" type="number" step="any" min="0" defaultValue={initial?.pieceWeightG ?? ''} /></label>
    </div>
    <NutritionFields nutrition={initial?.defaultNutrition ?? defaultNutrition} />
    {validationError&&<p id={validationId} role="alert" className={styles.error}>{validationError}</p>}
    {error && <p className={styles.error}>{error}</p>}
    <div className={styles.actions}><Button disabled={busy} type="submit" icon="check">{busy?'Сохранение…':'Сохранить'}</Button><Button variant="secondary" disabled={busy} onClick={cancel}>Отмена</Button></div>
  </form>
}

export function ProductForm({ initial, initialGtin, initialIngredientId, initialLabel, openLabel, ingredients, save, cancel }: {
  initial?: Product; initialGtin?: string; initialIngredientId?: string; initialLabel?: LabelReviewDraft | undefined; openLabel?: () => void; ingredients: Ingredient[];
  save: (draft: ProductDraft, photo?: Photo) => Promise<void>; cancel: () => void
}) {
  const [ingredientId, setIngredientId] = useState(initial?.ingredientId ?? ingredients.find(item => item.id === initialIngredientId)?.id ?? (initialLabel ? '' : ingredients[0]?.id ?? ''))
  const [mode, setMode] = useState<Product['purchaseMode']>(initial?.purchaseMode ?? 'packaged')
  const [error, setError] = useState('')
  const [validationError,setValidationError]=useState('')
  const validationId=useId()
  const ingredientControlId=useId()
  const saving=useRef(false)
  const [busy, setBusy] = useState(false)
  const notify=useNotify()
  const ingredient = ingredients.find(item => item.id === ingredientId)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (saving.current) return
    if(!ingredient){
      removeFieldError(event.currentTarget)
      setValidationError('Выберите ингредиент.');setError('')
      const target=document.getElementById(ingredientControlId)
      target?.focus({preventScroll:true});target?.scrollIntoView({block:'center'})
      return
    }
    const invalid=validateCatalogueForm(event.currentTarget,validationId)
    setValidationError(invalid);setError('')
    if(invalid)return
    saving.current=true
    setBusy(true)
    try {
      const data = new FormData(event.currentTarget)
      if (!ingredient) throw new CatalogueError('Выберите ингредиент.')
      const nutrition = nutritionFromForm(data)
      const brand = value(data, 'brand')
      const gtin = value(data, 'gtin')
      const composition = value(data, 'composition')
      const shelfLifeDays = numeric(data, 'shelfLife')
      const packageQuantity = mode === 'packaged' ? numeric(data, 'qty') : undefined
      const step = mode === 'loose' ? numeric(data, 'step') : undefined
      const photoFile = data.get('photo')
      const selectedPhoto = photoFile instanceof File && photoFile.size > 0
        ? photoFile : !data.has('removeLabelPhoto') ? initialLabel?.primaryPhoto : undefined
      const photo: Photo | undefined = selectedPhoto
        ? { id: crypto.randomUUID(), blob: selectedPhoto, mimeType: selectedPhoto.type, source: initialLabel ? 'label' : 'manual' }
        : undefined
      const photoId = photo?.id ?? (data.has('removePhoto') ? undefined : initial?.photoId)
      const draft: ProductDraft = {
        id: initial?.id ?? crypto.randomUUID(), ingredientId, name: value(data, 'name'),
        packageUnit: mode === 'loose' ? ingredient.baseUnit : value(data, 'unit') as BaseUnit,
        purchaseMode: mode,
        source: initial?.source ?? (initialLabel ? 'label' : 'manual'),
        ...(initial?.sourceId ? { sourceId: initial.sourceId } : {}),
        ...(initial?.sourceUrl ? { sourceUrl: initial.sourceUrl } : {}),
        ...(initial?.retrievedAt ? { retrievedAt: initial.retrievedAt } : {}),
        ...(initial?.license ? { license: initial.license } : {}),
        ...(brand ? { brand } : {}),
        ...(gtin ? { gtin } : {}),
        ...(composition ? { composition } : {}),
        ...(nutrition ? { nutrition } : {}),
        ...(photoId ? { photoId } : {}),
        ...(shelfLifeDays !== undefined ? { shelfLifeDays } : {}),
        ...(packageQuantity !== undefined ? { packageQty: toMilliQuantity(packageQuantity) } : {}),
        ...(step !== undefined ? { purchaseStep: toMilliQuantity(step) } : {}),
      }
      await save(draft, photo)
    } catch (e) {
      const message=e instanceof Error?e.message:'Не удалось сохранить товар.';setError(message);notify(message,'error')
    } finally { saving.current=false;setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form} noValidate aria-busy={busy} onChange={event=>{removeFieldError(event.currentTarget);setValidationError('')}}>
    <h3>{initial ? 'Редактировать товар' : 'Новый товар'}</h3>
    {!initial && openLabel && <><Button variant="tonal" icon="camera" onClick={openLabel}>Распознать фото этикетки</Button><small>Применение черновика заменит незаписанные поля карточки; уже отсканированный GTIN сохранится.</small></>}
    {initialLabel && <details><summary>Текст OCR (только для проверки, не сохраняется)</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{[initialLabel.rawFront,initialLabel.rawBack].filter(Boolean).join('\n')}</pre></details>}
    <SearchSelect label="Ингредиент" id={ingredientControlId} name="ingredientId" required
      value={ingredientId} disabled={Boolean(initial)} options={ingredientOptions(ingredients)}
      placeholder="Выберите ингредиент" error={validationError==='Выберите ингредиент.'?validationError:undefined}
      onChange={nextId=>{setIngredientId(nextId);setValidationError('')}} />
    <div className={styles.grid}>
      <label>Название <input name="name" defaultValue={initial?.name ?? initialLabel?.name ?? ''} required /></label>
      <label>Бренд <input name="brand" defaultValue={initial?.brand ?? initialLabel?.brand ?? ''} /></label>
      <label>Штрихкод GTIN (необязательно) <input name="gtin" inputMode="numeric" defaultValue={initial?.gtin14 ?? initialGtin ?? ''} /></label>
      <label>Режим покупки <select value={mode} onChange={event => setMode(event.target.value as Product['purchaseMode'])}><option value="packaged">Упаковка</option><option value="loose">На развес / поштучно</option></select></label>
      {mode === 'packaged' ? <><label>Размер упаковки <input name="qty" type="number" min="0.001" step="0.001" required defaultValue={initial?.packageQty !== undefined ? initial.packageQty / 1000 : initialLabel?.net.value ?? ''} /></label>
        <label>Единица фасовки <select key={ingredientId} name="unit" defaultValue={initial?.packageUnit ?? initialLabel?.net.unit ?? ingredient?.baseUnit ?? 'g'}><UnitOptions /></select></label></> :
        <label>Шаг покупки, {ingredient ? unitLabels[ingredient.baseUnit] : ''} (необязательно) <input name="step" type="number" min="0.001" step="0.001" defaultValue={initial?.purchaseStep !== undefined ? initial.purchaseStep / 1000 : ''} /></label>}
      <label>Расчётный срок хранения, дней <input name="shelfLife" type="number" step="1" min="0" defaultValue={initial?.shelfLifeDays ?? ''} /></label>
    </div>
    <label>Состав <textarea name="composition" defaultValue={initial?.composition ?? initialLabel?.composition ?? ''} /></label>
    <label>Фото этикетки (локально, до 10 МБ) <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
    {initialLabel?.primaryPhoto && <label className={styles.check}><input type="checkbox" name="removeLabelPhoto" /> Не сохранять выбранное фото этикетки</label>}
    {initial?.photoId && <label className={styles.check}><input type="checkbox" name="removePhoto" /> Убрать сохранённое фото</label>}
    <NutritionFields nutrition={initial?.nutrition ?? initialLabel?.nutrition ?? defaultNutrition} />
    {validationError&&<p id={validationId} role="alert" className={styles.error}>{validationError}</p>}
    {error && <p className={styles.error}>{error}</p>}
    <div className={styles.actions}><Button type="submit" icon="check" disabled={busy}>{busy?'Сохранение…':'Сохранить'}</Button><Button variant="secondary" disabled={busy} onClick={cancel}>Отмена</Button></div>
  </form>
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
function NutritionDetails({nutrition,sourceUrl,sourceId,aliases}:{nutrition?:Nutrition;sourceUrl?:string;sourceId?:string;aliases?:string[]}) {
  return <details className={styles.detail}><summary>КБЖУ и источники</summary>
    {nutrition?<><p>На {nutrition.basis==='per100ml'?'100 мл':'100 г'}</p><dl className={styles.nutrientGrid}>
      {nutrientKeys.map(key=><div key={key}><dt>{nutrientLabels[key]}</dt><dd>{nutrition[key]===null?'Неизвестно':nutrition[key].toLocaleString('ru-RU',{maximumFractionDigits:2})}</dd></div>)}</dl></>:<p>КБЖУ неизвестны.</p>}
    {sourceUrl&&<p><a href={sourceUrl} target="_blank" rel="noopener noreferrer">Справочные данные USDA ({sourceId})</a></p>}
    {aliases&&aliases.length>0&&<p>Синонимы: {aliases.join(', ')}</p>}
  </details>
}
function NutritionBadge({nutrition}:{nutrition?:Nutrition}) {
  const count=nutrition?nutrientKeys.filter(key=>nutrition[key]!==null).length:0
  return <Badge tone={count===4?'success':'info'}>{count===4?'КБЖУ: 4/4':count?'КБЖУ: '+count+'/4':'КБЖУ неизвестны'}</Badge>
}

type FormState = { kind: 'ingredient'; initial?: Ingredient } | { kind: 'product'; initial?: Product; initialGtin?: string; initialLabel?: LabelReviewDraft } | null

export function CatalogueScreen({ repository = catalogue }: { repository?: CatalogueRepository }) {
  const ingredients = useLiveQuery(() => repository.ingredients(), [repository])
  const products = useLiveQuery(() => repository.products(), [repository])
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'ingredient' | 'product'>('ingredient')
  const [form, setForm] = useState<FormState>(null)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [labelOpen, setLabelOpen] = useState(false)
  const [labelRevision, setLabelRevision] = useState(0)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [remove, setRemove] = useState<{ kind: 'ingredient' | 'product'; id: string; name: string } | null>(null)
  const [removeBusy,setRemoveBusy]=useState(false)
  const [removeError,setRemoveError]=useState('')
  const confirm=useRef<HTMLDialogElement>(null)
  const deleteTrigger=useRef<HTMLButtonElement|null>(null)
  const catalogueSearch=useRef<HTMLInputElement>(null)
  const notify=useNotify()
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
      if(remove.kind==='ingredient')await repository.deleteIngredient(remove.id);else await repository.deleteProduct(remove.id)
      confirm.current?.close();setRemove(null);requestAnimationFrame(()=>catalogueSearch.current?.focus());notify('Запись удалена.')
    }catch(e){const message=e instanceof Error?e.message:'Не удалось удалить запись.';setRemoveError(message);notify(message,'error')}
    finally{setRemoveBusy(false)}
  }
  useEffect(() => {
    let stopped = false
    repository.initialize().then(() => { if (!stopped) setReady(true) })
      .catch(e => { if (!stopped) setError(e instanceof Error ? e.message : 'Не удалось открыть локальную базу.') })
    return () => { stopped = true }
  }, [repository])
  const act = async (action: () => Promise<unknown>, success?:string) => {
    setError('')
    try { await action();if(success)notify(success) } catch (e) { const message=e instanceof Error?e.message:'Не удалось изменить каталог.';setError(message);notify(message,'error') }
  }
  const visibleIngredients = searchIngredients(ingredients ?? [], query)
  const visibleProducts = searchProducts(products ?? [], ingredients ?? [], query)
  return <section className={styles.screen} aria-label="Каталог продуктов">
    <div className={styles.catalogIntro}><div className={styles.introHeading}><h2>Ваш каталог</h2><Badge tone="success" icon="offline">Локально</Badge></div><p className={styles.note}>Ингредиенты отличаются от конкретных товаров и фасовок. Данные хранятся в этом браузере; часть КБЖУ — справочные данные USDA на 100 г; этикетка имеет приоритет, непроверенные значения могут быть пустыми.</p></div>
    <div className={styles.toolbarActions}>
      <Button variant="tonal" icon="add" disabled={Boolean(form) || labelOpen || scannerOpen} onClick={() => setForm({ kind: 'ingredient' })}>Добавить ингредиент</Button>
      <Button icon="add" disabled={!ingredients?.length || Boolean(form) || labelOpen || scannerOpen} onClick={() => setForm({ kind: 'product' })}>Добавить товар</Button>
      <Button variant="secondary" icon="scanner" disabled={!ready || !ingredients?.length || Boolean(form) || labelOpen || scannerOpen} onClick={() => setScannerOpen(true)}>Сканировать товар</Button>
      <Button variant="tonal" icon="camera" disabled={!ready || !ingredients?.length || scannerOpen || Boolean(form) || labelOpen} onClick={() => setLabelOpen(true)}>Распознать фото этикетки</Button>
    </div>
    <Field label="Поиск по названию, синониму, бренду или GTIN"><input ref={catalogueSearch} value={query} onChange={event => setQuery(event.target.value)} type="search" placeholder="Найти в каталоге"/></Field>
    {error && <p role={ready?undefined:"alert"} className={styles.error}>{error}</p>}
    {form?.kind === 'ingredient' && <IngredientForm key={form.initial?.id ?? 'new'} {...(form.initial ? { initial: form.initial } : {})} save={async draft => { await repository.saveIngredient(draft); setView('ingredient'); setQuery(''); setForm(null);notify('Ингредиент сохранён.') }} cancel={() => setForm(null)} />}
    {form?.kind === 'product' && <div hidden={labelOpen}><ProductForm key={form.initialLabel ? 'label-reviewed-' + labelRevision : form.initial?.id ?? form.initialGtin ?? 'new'} initialGtin={form.initialGtin} initialLabel={form.initialLabel} openLabel={() => setLabelOpen(true)} {...(form.initial ? { initial: form.initial } : {})} ingredients={ingredients ?? []} save={async (draft, photo) => { await repository.saveProduct(draft, photo); setView('product'); setQuery(''); setForm(null);notify('Товар сохранён.') }} cancel={() => setForm(null)} /></div>}
    {labelOpen && <LabelOcrDialog onApply={label => {
      const gtin = form?.kind === 'product' ? form.initialGtin : undefined
      setLabelOpen(false)
      setLabelRevision(old=>old+1)
      setForm({kind:'product',initialLabel:label,...(gtin ? {initialGtin:gtin} : {})})
    }} onCancel={() => setLabelOpen(false)} />}
    {scannerOpen && <ScannerDialog lookup={gtin => repository.findByBarcode(gtin)}
      onClose={() => setScannerOpen(false)}
      onSelect={product => { setScannerOpen(false); setForm({ kind: 'product', initial: product }) }}
      onCreate={gtin => { setScannerOpen(false); setForm({ kind: 'product', initialGtin: gtin }) }} />}
    {remove && <dialog ref={confirm} className={styles.deleteDialog} aria-label="Удаление записи" onCancel={event=>{event.preventDefault();if(!removeBusy)cancelDelete()}}>
      <h3>Удалить запись?</h3><p>«{remove.name}» будет удалена из локальной базы.</p>
      {removeError&&<p className={styles.error}>{removeError}</p>}
      <div className={styles.actions}><Button variant="danger" icon="delete" disabled={removeBusy} onClick={()=>void confirmDelete()}>Удалить</Button><Button data-safe-cancel variant="secondary" disabled={removeBusy} onClick={cancelDelete}>Отмена</Button></div>
    </dialog>}
    {!ready || !ingredients || !products ? <p role="status">{error ? 'Локальная база недоступна.' : 'Загрузка каталога…'}</p> :
      <>
        <div className={styles.segmented} role="group" aria-label="Вид каталога">
          <Chip selected={view==='ingredient'} onClick={()=>setView('ingredient')}>Ингредиенты ({visibleIngredients.length})</Chip>
          <Chip selected={view==='product'} onClick={()=>setView('product')}>Товары ({visibleProducts.length})</Chip>
        </div>
        {view === 'ingredient' ? <>
        <h3>Ингредиенты</h3>
        {!visibleIngredients.length && <p>Нет совпадений.</p>}
        <ul className={styles.list}>{visibleIngredients.map(item => <li key={item.id}>
          <div className={styles.rowIdentity}><div className={styles.thumbnail}><Icon name="brand" size={25}/></div><div className={styles.rowText}><strong>{item.name}</strong><div className={styles.badges}><Badge>{item.category || 'Ингредиент'} · {unitLabels[item.baseUnit]}</Badge><NutritionBadge nutrition={item.defaultNutrition}/></div>
          <NutritionDetails nutrition={item.defaultNutrition} sourceUrl={item.sourceUrl} sourceId={item.sourceId} aliases={item.aliases}/></div></div>
          <div className={styles.rowActions}><IconButton icon="edit" label="Изменить" disabled={Boolean(form)||labelOpen||scannerOpen} onClick={() => setForm({kind: 'ingredient', initial: item})}/><IconButton icon="delete" label="Удалить" disabled={Boolean(form)||labelOpen||scannerOpen} onClick={event=>{deleteTrigger.current=event.currentTarget;setRemoveError('');setRemove({kind:'ingredient',id:item.id,name:item.name})}}/></div>
        </li>)}</ul>
        </> : <>
        <h3>Товары</h3>
        {!visibleProducts.length && <p>Добавьте свою первую товарную карточку.</p>}
        <ul className={styles.list}>{visibleProducts.map(item => {
          const ingredient = ingredients.find(candidate => candidate.id === item.ingredientId)
          const preferred = ingredient?.preferredProductId === item.id
          return <li key={item.id}>
            <div className={styles.rowIdentity}><ProductThumbnail photoId={item.photoId} repository={repository}/><div className={styles.rowText}><strong>{item.brand ? item.brand + ' · ' : ''}{item.name}</strong><p>{ingredient?.name}</p><div className={styles.badges}><Badge tone="neutral">{item.packageQty !== undefined ? item.packageQty / 1000 + ' ' + unitLabels[item.packageUnit] : 'на развес / поштучно'}</Badge><NutritionBadge nutrition={item.nutrition}/></div>
            {item.gtin14 && <small>GTIN: {item.gtin14}</small>}<NutritionDetails nutrition={item.nutrition}/></div></div>
            <div className={styles.rowActions}>
              <Button variant={preferred?'tonal':'text'} aria-pressed={preferred} onClick={() => { void act(() => repository.setPreferredProduct(item.ingredientId, preferred ? undefined : item.id),preferred?'Предпочтение снято.':'Предпочтительный товар выбран.') }}>{preferred ? 'Любимый ★' : 'Любимый ☆'}</Button>
              <IconButton icon="edit" label="Изменить" disabled={Boolean(form)||labelOpen||scannerOpen} onClick={()=>setForm({kind:'product',initial:item})}/>
              <IconButton icon="delete" label="Удалить" disabled={Boolean(form)||labelOpen||scannerOpen} onClick={event=>{deleteTrigger.current=event.currentTarget;setRemoveError('');setRemove({kind:'product',id:item.id,name:item.name})}}/>
            </div>
          </li>
        })}</ul></>}
      </>}
  </section>
}
