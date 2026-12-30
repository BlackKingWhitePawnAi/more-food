import {sortedRecipes,type RecipeSort} from '../../domain/recipes/sorting'
import {RecipeSortControl} from './RecipeSortControl'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import {useMemo,useState,useRef,type MouseEvent,type PointerEvent} from 'react'
import {normalizeSearch} from '../../domain/catalogue/validation'
import {STARTER_SOURCE,STARTER_LICENSE_FILE,starterCategories,type StarterCategory,type StarterRecipeTemplate} from '../../domain/recipe-templates'
import {matchesSmartRecipe,type SmartRecipeFilter} from '../../domain/recipes/smartFilters'
import {useReadyStarterCatalog} from './useReadyStarterCatalog'
import {normalizedStarterRows,normalizedStarterUnitLabels} from '../../domain/recipe-templates/normalized'
import type {ReadyStarterSelection} from '../../infrastructure/recipe-templates/repository'
import {useAction} from '../planning/common'
import {starterUnitLabels} from '../../infrastructure/recipe-templates/importDraft'
import {Badge,Button,Card,Chip} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Icon,type IconName} from '../../app/Icon'
import {SearchField} from '../../ui/SearchField'
import styles from './StarterRecipeLibrary.module.css'

const categories:Record<StarterCategory,string>={main:'Основное блюдо',soup:'Суп',dessert:'Десерт',snack:'Закуска',breakfast:'Завтрак',bread:'Хлеб',side:'Гарнир',salad:'Салат',sauce:'Соус',drink:'Напиток'}
const categoryIcons:Record<StarterCategory,IconName>={main:'dinner',soup:'lunch',dessert:'dessert',snack:'snack',breakfast:'breakfast',bread:'recipes',side:'lunch',salad:'recipes',sauce:'recipes',drink:'snack'}
const dietLabels={vegetarian:'Вегетарианское',vegan:'Веганское',pescatarian:'Пескетарианское','gluten-free':'Без глютена'} as const
const conditions:readonly [SmartRecipeFilter,string][]=[['light','До 500 ккал'],['protein','Белок ≥25 г'],['meatless','Без мяса'],['quick','До 30 мин']]
const cardInteractive='button,a,input,select,textarea,summary,[role="button"],[role="link"]'
const cardTravel=10
type CardGesture={slug:string;pointerId:number;x:number;y:number;blocked:boolean;released:boolean}
function nutrition(template:StarterRecipeTemplate){
  const n=template.nutritionPerServing
  return <div className={styles.metrics} aria-label="Справочное КБЖУ на порцию (оценка)">
    {([['Калории',n.calories,'ккал'],['Белки',n.protein,'г'],['Жиры',n.fat,'г'],['Углеводы',n.carbs,'г']] as const).map(([label,value,unit])=><div className={styles.metric} key={label}><small>{label}</small><div className={styles.metricValue}><strong>{value}</strong> {unit}</div></div>)}
  </div>
}
function Attribution(){
  return <p className={styles.credit}><a href={STARTER_SOURCE.homepage} target="_blank" rel="noopener noreferrer">{STARTER_SOURCE.attribution}</a> · <a href={import.meta.env.BASE_URL+STARTER_LICENSE_FILE} target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>. КБЖУ — оценка источника на порцию.</p>
}
export function StarterRecipeLibrary({onChoose,onSaveReady,blocked=false}:{onChoose:(template:StarterRecipeTemplate,trigger:HTMLButtonElement|null)=>void;onSaveReady:(selection:ReadyStarterSelection)=>Promise<void>;blocked?:boolean}){
  const ready=useReadyStarterCatalog(),catalog=ready.data?.source,error=ready.error,a=useAction()
  const [sort,setSort]=useState<RecipeSort>('source')
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState<StarterCategory[]>([])
  const [smart,setSmart]=useState<SmartRecipeFilter[]>([])
  const [limit,setLimit]=useState(24)
  const [selected,setSelected]=useState<StarterRecipeTemplate>()
  const trigger=useRef<HTMLButtonElement|null>(null)
  const gesture=useRef<CardGesture|null>(null)
  const countryNames=useMemo(()=>new Map(catalog?.countries.map(country=>[country.code,[country.name.ru,country.name.en]])),[catalog])
  const matches=useMemo(()=>{
    const tokens=normalizeSearch(query).split(' ').filter(Boolean)
    return sortedRecipes((catalog?.recipes??[]).filter(template=>{
      if(category.length&&!category.includes(template.category))return false
      const n=template.nutritionPerServing
      if(!matchesSmartRecipe({kcal:{known:n.calories,status:'complete',estimated:true},proteinG:{known:n.protein,status:'complete',estimated:true},
        meatless:template.diets.some(diet=>diet==='vegetarian'||diet==='vegan'),minutes:template.prepMinutes+template.cookMinutes},[],smart))return false
      const searchable=normalizeSearch([template.name.ru,template.name.en,template.nativeName??'',categories[template.category],...(countryNames.get(template.country)??[]),...template.ingredients.flatMap(item=>[item.name.ru,item.name.en])].join(' '))
      return tokens.every(token=>searchable.includes(token))
    }),sort,template=>({title:template.name.ru,perServing:{kcal:template.nutritionPerServing.calories,proteinG:template.nutritionPerServing.protein,fatG:template.nutritionPerServing.fat,carbsG:template.nutritionPerServing.carbs}}))
  },[catalog,query,category,countryNames,smart,sort])
  // Observe normal pointer events without cancelling them or taking capture:
  // scrolling and the app's passive section swipe gesture remain untouched.
  function startGesture(slug:string,event:PointerEvent<HTMLElement>){
    if(!event.isPrimary||event.button!==0){
      if(gesture.current)gesture.current.blocked=true
      return
    }
    const control=event.target instanceof Element?event.target.closest(cardInteractive):null
    gesture.current={slug,pointerId:event.pointerId,x:event.clientX,y:event.clientY,
      blocked:Boolean(control&&!control.matches('[data-starter-card-open]')),released:false}
  }
  function updateGesture(event:PointerEvent<HTMLElement>,released=false){
    const active=gesture.current
    if(!active||active.pointerId!==event.pointerId||active.released)return
    if(Math.hypot(event.clientX-active.x,event.clientY-active.y)>cardTravel)active.blocked=true
    if(released)active.released=true
  }
  function cancelGesture(event:PointerEvent<HTMLElement>){
    const active=gesture.current
    if(active?.pointerId===event.pointerId&&!active.released)active.blocked=true
  }
  function allowOpen(slug:string,event:MouseEvent<HTMLElement>){
    const active=gesture.current
    gesture.current=null
    // Native keyboard/assistive activation is not a pointer gesture.
    return event.detail===0||Boolean(active?.slug===slug&&active.released&&!active.blocked)
  }
  function openRecipe(template:StarterRecipeTemplate,button:HTMLButtonElement){
    trigger.current=button
    setSelected(template)
  }
  return <section className={styles.library} aria-label="Готовые рецепты UniTools">
    <header className={styles.header}><div><h2>Готовые рецепты</h2><p>501 блюдо из 127 стран с готовыми количествами.</p></div><Icon name="recipes"/></header>
    <Attribution/>
    {!catalog&&(error?<div className={styles.alert}><p role="status">{error}</p><Button variant="tonal" icon="repeat" onClick={ready.retry}>Повторить загрузку</Button></div>:<p role="status">Загружаем подборку рецептов…</p>)}
    {catalog&&<>
      <div className={styles.filters}><div className={styles.searchRow}><SearchField label="Поиск готовых рецептов" hint="Название, ингредиент, страна" value={query} onChange={value=>{setQuery(value);setLimit(24)}}/><RecipeSortControl compact label="Сортировка готовых рецептов" value={sort} onChange={value=>{setSort(value);setLimit(24)}}/></div>
        <div className={styles.filterRail} data-no-swipe-start role="group" aria-label="Категории готовых рецептов">{starterCategories.map(value=><Chip key={value} icon={categoryIcons[value]} selected={category.includes(value)} onClick={()=>{setCategory(old=>old.includes(value)?old.filter(c=>c!==value):[...old,value]);setLimit(24)}}>{categories[value]}</Chip>)}</div>
        <div className={styles.filterRail} data-no-swipe-start role="group" aria-label="Подбор готовых рецептов">{conditions.map(([key,label])=><Chip key={key} selected={smart.includes(key)} onClick={()=>{setSmart(old=>old.includes(key)?old.filter(c=>c!==key):[...old,key]);setLimit(24)}}>{label}</Chip>)}</div>
        {!!(category.length+smart.length)&&<Button variant="text" onClick={()=>{setCategory([]);setSmart([]);setLimit(24)}}>Сбросить фильтры</Button>}
        <InfoBadgePopover label="Фильтр «Без мяса»" variant="question">По маркировке вегетарианского или веганского блюда; проверяйте состав.</InfoBadgePopover>
      </div>
      <p className={styles.count} role="status">Найдено: {matches.length} из {catalog.recipes.length}</p>
      {matches.length===0?<p>Нет совпадений. Попробуйте другое название или категорию.</p>:
        <div className={styles.grid}>{matches.slice(0,limit).map(template=><Card key={template.slug} className={styles.card} data-testid="starter-recipe-card"
          onPointerDown={event=>startGesture(template.slug,event)} onPointerMove={event=>updateGesture(event)}
          onPointerUp={event=>updateGesture(event,true)} onPointerCancel={cancelGesture} onPointerLeave={cancelGesture} onClick={event=>{
          // The native title button is the single focusable action. The rest
          // of the card is a pointer shortcut, not another interactive role.
          if(!(event.target instanceof Element)||event.target.closest(cardInteractive))return
          if(!allowOpen(template.slug,event)||window.getSelection()?.toString())return
          const button=event.currentTarget.querySelector<HTMLButtonElement>('[data-starter-card-open]')
          if(button)openRecipe(template,button)
        }}>
          <h3><button type="button" className={styles.openCard} data-starter-card-open aria-haspopup="dialog" aria-label={'Открыть рецепт '+template.name.ru}
            onClick={event=>{if(allowOpen(template.slug,event))openRecipe(template,event.currentTarget)}}>
            <span>{template.name.ru}</span><Icon name="chevron" size={20}/>
          </button></h3><small>{countryNames.get(template.country)?.[0]??template.country}</small>
          <div className={styles.badges}><Badge>{categories[template.category]}</Badge><Badge icon="meal-plan">{template.prepMinutes+template.cookMinutes} мин.</Badge>{template.diets.map(diet=><Badge key={diet}>{dietLabels[diet]}</Badge>)}</div>
          <small>≈ КБЖУ на порцию по источнику</small>{nutrition(template)}
          {ready.data?.normalized.recipes.get(template.slug)?.rows.some(item=>item.kind==='note')&&<small>Есть ингредиенты без точного количества.</small>}
        </Card>)}</div>}
      {limit<matches.length&&<Button variant="secondary" onClick={()=>setLimit(n=>n+24)}>Показать ещё ({matches.length-limit})</Button>}
    </>}
    {selected&&ready.data&&<EntityDialogShell title={selected.name.ru} onCancel={()=>setSelected(undefined)} returnFocusRef={trigger} operation={{enabled:false}} beforeClose={()=>!a.busy} closeLabel="Закрыть готовый рецепт">
      <article className={styles.detail} aria-label="Состав готового рецепта">
        <p>{selected.summary.ru}</p>
        <div className={styles.badges}><Badge>{categories[selected.category]}</Badge><Badge>{selected.baseServings} порц.</Badge><Badge>Подготовка: {selected.prepMinutes} мин.</Badge><Badge>Готовка: {selected.cookMinutes} мин.</Badge>{selected.diets.map(diet=><Badge key={diet}>{dietLabels[diet]}</Badge>)}</div>
        {nutrition(selected)}<Attribution/>
        <h3>Ингредиенты</h3>
        <ul className={styles.ingredients}>{normalizedStarterRows(selected,ready.data.normalized).map(({row,source,ingredient})=><li key={row.row}><span>{ingredient?.name??source.name.ru}</span><strong>{row.kind==='note'?(source.quantity===null?'По вкусу':'Уточнить'):(row.kind==='estimatedMass'||row.kind==='estimatedVolume'?'≈ ':'')+row.milli/1000+' '+normalizedStarterUnitLabels[ingredient!.unit]}</strong>
          {row.kind==='note'&&<small>{source.quantity===null?'Не входит в количественные закупки':source.quantity+' '+starterUnitLabels[source.unit]+' · уточнить по упаковке/рецепту'}</small>}
          {row.kind==='estimatedMass'&&<small>Оценка массы по <a href={'https://fdc.nal.usda.gov/food-details/'+row.weight!.fdcId+'/nutrients'} target="_blank" rel="noopener noreferrer">USDA</a></small>}{row.kind==='estimatedVolume'&&<small>Мерный объём, масса неизвестна</small>}
          {source.note&&<small>{source.note.ru}</small>}{source.scaling!=='linear'&&<small>{source.scaling==='fixed'?'Фиксированное количество':'Умеренное масштабирование'}</small>}</li>)}</ul>
        <h3>Приготовление</h3>
        <ol data-selectable-text className={styles.steps}>{selected.steps.map((step,index)=><li key={index}>{step.text.ru}{step.minutes!==null&&<small>{step.minutes} мин.</small>}</li>)}</ol>
        <p>Количества с ≈ оценочные. Без точного количества ингредиенты остаются в инструкции и не входят в расчёт закупок. КБЖУ источника — справочные.</p>
        {a.error&&<p role="alert">{a.error}</p>}
        <Button icon="add" disabled={blocked||a.busy} onClick={()=>void a.run(async()=>{await onSaveReady({template:selected,normalized:ready.data!.normalized});setSelected(undefined)},'Готовый рецепт сохранён.')}>Перенести в мои рецепты</Button>
        <Button variant="text" disabled={blocked||a.busy} onClick={()=>{const template=selected;setSelected(undefined);onChoose(template,trigger.current)}}>Проверить исходные меры</Button>
      </article>
    </EntityDialogShell>}
  </section>
}
