import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { BaseUnit, Ingredient, IngredientDraft, Nutrition, Photo, Product, ProductDraft } from '../../domain/catalogue/types'
import { searchIngredients, searchProducts } from '../../domain/catalogue/search'
import { CatalogueError, toMilliQuantity } from '../../domain/catalogue/validation'
import { catalogue, type CatalogueRepository } from '../../infrastructure/catalogue/repository'
import styles from './CatalogueScreen.module.css'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { LabelOcrDialog, type LabelReviewDraft } from '../label-ocr/LabelOcrDialog'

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
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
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
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить ингредиент.') }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form}>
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
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><button disabled={busy} type="submit">Сохранить</button><button type="button" onClick={cancel}>Отмена</button></div>
  </form>
}

export function ProductForm({ initial, initialGtin, initialIngredientId, initialLabel, openLabel, ingredients, save, cancel }: {
  initial?: Product; initialGtin?: string; initialIngredientId?: string; initialLabel?: LabelReviewDraft | undefined; openLabel?: () => void; ingredients: Ingredient[];
  save: (draft: ProductDraft, photo?: Photo) => Promise<void>; cancel: () => void
}) {
  const [ingredientId, setIngredientId] = useState(initial?.ingredientId ?? ingredients.find(item => item.id === initialIngredientId)?.id ?? (initialLabel ? '' : ingredients[0]?.id ?? ''))
  const [mode, setMode] = useState<Product['purchaseMode']>(initial?.purchaseMode ?? 'packaged')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ingredient = ingredients.find(item => item.id === ingredientId)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (busy) return
    setBusy(true); setError('')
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
      setError(e instanceof Error ? e.message : 'Не удалось сохранить товар.')
    } finally { setBusy(false) }
  }
  return <form onSubmit={submit} className={styles.form}>
    <h3>{initial ? 'Редактировать товар' : 'Новый товар'}</h3>
    {!initial && openLabel && <><button type="button" onClick={openLabel}>Распознать фото этикетки</button><small>Применение черновика заменит незаписанные поля карточки; уже отсканированный GTIN сохранится.</small></>}
    {initialLabel && <details><summary>Текст OCR (только для проверки, не сохраняется)</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{[initialLabel.rawFront,initialLabel.rawBack].filter(Boolean).join('\n')}</pre></details>}
    <label>Ингредиент <select value={ingredientId} disabled={Boolean(initial)} onChange={event => setIngredientId(event.target.value)} required>
      <option value="">Выберите ингредиент</option>
      {ingredients.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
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
    {error && <p role="alert" className={styles.error}>{error}</p>}
    <div className={styles.actions}><button type="submit" disabled={busy || !ingredient}>Сохранить</button><button type="button" onClick={cancel}>Отмена</button></div>
  </form>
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
  useEffect(() => {
    let stopped = false
    repository.initialize().then(() => { if (!stopped) setReady(true) })
      .catch(e => { if (!stopped) setError(e instanceof Error ? e.message : 'Не удалось открыть локальную базу.') })
    return () => { stopped = true }
  }, [repository])
  const act = async (action: () => Promise<unknown>) => {
    setError('')
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось изменить каталог.') }
  }
  const visibleIngredients = searchIngredients(ingredients ?? [], query)
  const visibleProducts = searchProducts(products ?? [], ingredients ?? [], query)
  return <section className={styles.screen} aria-label="Каталог продуктов">
    <p className={styles.note}>Ингредиенты отличаются от конкретных товаров и фасовок. Каталог хранится в этом браузере; часть КБЖУ — справочные данные USDA на 100 г; этикетка имеет приоритет, непроверенные значения могут быть пустыми.</p>
    <div className={styles.actions}>
      <button type="button" disabled={Boolean(form) || labelOpen || scannerOpen} onClick={() => setForm({ kind: 'ingredient' })}>Добавить ингредиент</button>
      <button type="button" disabled={!ingredients?.length || Boolean(form) || labelOpen || scannerOpen} onClick={() => setForm({ kind: 'product' })}>Добавить товар</button>
      <button type="button" disabled={!ready || !ingredients?.length || Boolean(form) || labelOpen} onClick={() => setScannerOpen(true)}>Сканировать товар</button>
      <button type="button" disabled={!ready || !ingredients?.length || scannerOpen || Boolean(form) || labelOpen} onClick={() => setLabelOpen(true)}>Распознать фото этикетки</button>
    </div>
    <label>Поиск по названию, синониму, бренду или GTIN <input value={query} onChange={event => setQuery(event.target.value)} type="search" /></label>
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {form?.kind === 'ingredient' && <IngredientForm key={form.initial?.id ?? 'new'} {...(form.initial ? { initial: form.initial } : {})} save={async draft => { await repository.saveIngredient(draft); setView('ingredient'); setForm(null) }} cancel={() => setForm(null)} />}
    {form?.kind === 'product' && <div hidden={labelOpen}><ProductForm key={form.initialLabel ? 'label-reviewed-' + labelRevision : form.initial?.id ?? form.initialGtin ?? 'new'} initialGtin={form.initialGtin} initialLabel={form.initialLabel} openLabel={() => setLabelOpen(true)} {...(form.initial ? { initial: form.initial } : {})} ingredients={ingredients ?? []} save={async (draft, photo) => { await repository.saveProduct(draft, photo); setView('product'); setForm(null) }} cancel={() => setForm(null)} /></div>}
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
    {remove && <div role="alert" className={styles.form}><p>Удалить «{remove.name}»?</p><div className={styles.actions}>
      <button type="button" onClick={() => { void act(async () => { if (remove.kind === 'ingredient') await repository.deleteIngredient(remove.id); else await repository.deleteProduct(remove.id); setRemove(null) }) }}>Удалить</button>
      <button type="button" onClick={() => setRemove(null)}>Отмена</button>
    </div></div>}
    {!ready || !ingredients || !products ? <p role="status">{error ? 'Локальная база недоступна.' : 'Загрузка каталога…'}</p> :
      <>
        <div className={styles.actions} role="group" aria-label="Вид каталога">
          <button type="button" aria-pressed={view === 'ingredient'} onClick={() => setView('ingredient')}>Ингредиенты ({visibleIngredients.length})</button>
          <button type="button" aria-pressed={view === 'product'} onClick={() => setView('product')}>Товары ({visibleProducts.length})</button>
        </div>
        {view === 'ingredient' ? <>
        <h3>Ингредиенты</h3>
        {!visibleIngredients.length && <p>Нет совпадений.</p>}
        <ul className={styles.list}>{visibleIngredients.map(item => <li key={item.id}>
          <div><strong>{item.name}</strong><p>{item.category ? item.category + ' · ' : ''}{unitLabels[item.baseUnit]}</p>{item.sourceUrl && <p><a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">Справочные данные USDA ({item.sourceId})</a></p>}{item.aliases.length > 0 && <small>{item.aliases.join(', ')}</small>}</div>
          <div className={styles.actions}><button type="button" onClick={() => setForm({kind: 'ingredient', initial: item})}>Изменить</button><button type="button" onClick={() => setRemove({kind: 'ingredient', id: item.id, name: item.name})}>Удалить</button></div>
        </li>)}</ul>
        </> : <>
        <h3>Товары</h3>
        {!visibleProducts.length && <p>Добавьте свою первую товарную карточку.</p>}
        <ul className={styles.list}>{visibleProducts.map(item => {
          const ingredient = ingredients.find(candidate => candidate.id === item.ingredientId)
          const preferred = ingredient?.preferredProductId === item.id
          return <li key={item.id}>
            <div><strong>{item.brand ? item.brand + ' · ' : ''}{item.name}</strong><p>{ingredient?.name} · {item.packageQty !== undefined ? item.packageQty / 1000 + ' ' + unitLabels[item.packageUnit] : 'на развес / поштучно'}</p>{item.gtin14 && <small>GTIN: {item.gtin14}</small>}</div>
            <div className={styles.actions}>
              <button type="button" aria-pressed={preferred} onClick={() => { void act(() => repository.setPreferredProduct(item.ingredientId, preferred ? undefined : item.id)) }}>{preferred ? 'Любимый ★' : 'Любимый ☆'}</button>
              <button type="button" onClick={() => setForm({ kind: 'product', initial: item })}>Изменить</button>
              <button type="button" onClick={() => setRemove({kind: 'product', id: item.id, name: item.name})}>Удалить</button>
            </div>
          </li>
        })}</ul></>}
      </>}
  </section>
}
