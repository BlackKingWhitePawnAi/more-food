import {starterFailureMessage} from '../../i18n/starterFailure'
import {recipeFailureMessage} from './recipeMessages'
import {message} from '../../i18n/message'
import {buildReadyIngredientVocabulary} from '../../i18n/content/ingredients'
import {useLocale} from '../../i18n/react'
import {formatNumber} from '../../i18n/translate'
import {starterCategoryLabel,starterDietLabel,starterRecipeSearchFields,starterUnitLabel} from '../../i18n/content/starter'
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
import {Badge,Button,Card,Chip} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Icon,type IconName} from '../../app/Icon'
import {SearchField} from '../../ui/SearchField'
import styles from './StarterRecipeLibrary.module.css'

const categoryIcons:Record<StarterCategory,IconName>={main:'dinner',soup:'lunch',dessert:'dessert',snack:'snack',breakfast:'breakfast',bread:'recipes',side:'lunch',salad:'recipes',sauce:'recipes',drink:'snack'}
const conditions=['light','protein','meatless','quick'] as const
const cardInteractive='button,a,input,select,textarea,summary,[role="button"],[role="link"]'
const cardTravel=10
type CardGesture={slug:string;pointerId:number;x:number;y:number;blocked:boolean;released:boolean}
function Nutrition({template}:{template:StarterRecipeTemplate}){
  const {locale,t}=useLocale()
  const n=template.nutritionPerServing
  return <div className={styles.metrics} aria-label={t('starter.nutritionAria')}>
    {([[t('common.nutrient.kcal'),n.calories,t('common.kcal')],[t('common.nutrient.proteinG'),n.protein,t('common.unit.g')],[t('common.nutrient.fatG'),n.fat,t('common.unit.g')],[t('common.nutrient.carbsG'),n.carbs,t('common.unit.g')]] as const).map(([label,value,unit])=><div className={styles.metric} key={label}><small>{label}</small><div className={styles.metricValue}><strong>{formatNumber(locale,value)}</strong> {unit}</div></div>)}
  </div>
}
function Attribution(){
  const {t}=useLocale()
  return <p className={styles.credit}><a data-testid="recipes.starter.source" href={STARTER_SOURCE.homepage} target="_blank" rel="noopener noreferrer">{STARTER_SOURCE.attribution}</a> · <a data-testid="recipes.starter.license" href={import.meta.env.BASE_URL+STARTER_LICENSE_FILE} target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>.{' '}{t('starter.credit')}</p>
}
export function StarterRecipeLibrary({onChoose,onSaveReady,blocked=false}:{onChoose:(template:StarterRecipeTemplate,trigger:HTMLButtonElement|null)=>void;onSaveReady:(selection:ReadyStarterSelection)=>Promise<void>;blocked?:boolean}){
  const {locale,t}=useLocale()
  const ready=useReadyStarterCatalog(),catalog=ready.data?.source,error=ready.error,a=useAction(error=>starterFailureMessage(error)??recipeFailureMessage(error,message('notice.saveFailed')))
  const isRussian=locale==='ru'
  const vocabulary=useMemo(()=>ready.data?buildReadyIngredientVocabulary(ready.data.source,ready.data.normalized):undefined,[ready.data])
  const [sort,setSort]=useState<RecipeSort>('source')
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState<StarterCategory[]>([])
  const [smart,setSmart]=useState<SmartRecipeFilter[]>([])
  const [limit,setLimit]=useState(24)
  const [selected,setSelected]=useState<StarterRecipeTemplate>()
  const trigger=useRef<HTMLButtonElement|null>(null)
  const gesture=useRef<CardGesture|null>(null)
  const countryNames=useMemo(()=>new Map(catalog?.countries.map(country=>[country.code,country])),[catalog])
  const matches=useMemo(()=>{
    const tokens=normalizeSearch(query).split(' ').filter(Boolean)
    return sortedRecipes((catalog?.recipes??[]).filter(template=>{
      if(category.length&&!category.includes(template.category))return false
      const n=template.nutritionPerServing
      if(!matchesSmartRecipe({kcal:{known:n.calories,status:'complete',estimated:true},proteinG:{known:n.protein,status:'complete',estimated:true},
        meatless:template.diets.some(diet=>diet==='vegetarian'||diet==='vegan'),minutes:template.prepMinutes+template.cookMinutes},[],smart))return false
      const searchable=normalizeSearch(starterRecipeSearchFields(template,countryNames.get(template.country)).join(' '))
      return tokens.every(token=>searchable.includes(token))
    }),sort,template=>({title:template.name[locale],perServing:{kcal:template.nutritionPerServing.calories,proteinG:template.nutritionPerServing.protein,fatG:template.nutritionPerServing.fat,carbsG:template.nutritionPerServing.carbs}}),locale)
  },[catalog,query,category,countryNames,smart,sort,locale])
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
  return <section className={styles.library} aria-label={t('starter.library')}>
    <header className={styles.header}><div><h2>{t('starter.title')}</h2><p>{t('starter.subtitle')}</p></div><InfoBadgePopover label={t('starter.meatlessInfo')} variant="question">{t('starter.meatlessDescription')}</InfoBadgePopover></header>
    <Attribution/>
    {!catalog&&(error?<div className={styles.alert}><p role="status">{t('planCooking.starterFailed')}</p><Button data-testid="recipes.starterRecipeLibrary.retry" variant="tonal" icon="repeat" onClick={ready.retry}>{t('starter.retry')}</Button></div>:<p role="status">{t('starter.loading')}</p>)}
    {catalog&&<>
      <div className={styles.filters}><div className={styles.searchRow}><SearchField testId="recipes.starterRecipeLibrary.search" label={t('starter.search')} hint={t('starter.hint')} value={query} onChange={value=>{setQuery(value);setLimit(24)}}/><RecipeSortControl compact label={t('starter.sort')} value={sort} onChange={value=>{setSort(value);setLimit(24)}}/></div>
        <div className={styles.filterRail} data-no-swipe-start role="group" aria-label={t('starter.categories')}>{starterCategories.map(value=><Chip data-testid="recipes.starter.categoryFilter" data-inspector-variant={value} key={value} icon={categoryIcons[value]} selected={category.includes(value)} onClick={()=>{setCategory(old=>old.includes(value)?old.filter(c=>c!==value):[...old,value]);setLimit(24)}}>{starterCategoryLabel(value,locale)}</Chip>)}</div>
        <div className={styles.filterRail} data-no-swipe-start role="group" aria-label={t('starter.filters')}>{conditions.map(key=><Chip data-testid="recipes.starter.smartFilter" key={key} selected={smart.includes(key)} onClick={()=>{setSmart(old=>old.includes(key)?old.filter(c=>c!==key):[...old,key]);setLimit(24)}}>{t(`starter.filter.${key}`)}</Chip>)}</div>
        {!!(category.length+smart.length)&&<Button data-testid="recipes.starterRecipeLibrary.reset" variant="text" onClick={()=>{setCategory([]);setSmart([]);setLimit(24)}}>{t('starter.reset')}</Button>}
      </div>
      <p className={styles.count} role="status">{t('starter.count',{count:matches.length,total:catalog.recipes.length})}</p>
      {matches.length===0?<p>{t('starter.empty')}</p>:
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
          <h3><button data-testid="recipes.starterRecipeLibrary.open" type="button" className={styles.openCard} data-starter-card-open aria-haspopup="dialog" aria-label={t('starter.open',{name:template.name[locale]})}
            onClick={event=>{if(allowOpen(template.slug,event))openRecipe(template,event.currentTarget)}}>
            <span>{template.name[locale]}</span><Icon name="chevron" size={20}/>
          </button></h3><small>{countryNames.get(template.country)?.name[locale]??template.country}</small>
          <div className={styles.badges}><Badge>{starterCategoryLabel(template.category,locale)}</Badge><Badge icon="meal-plan">{t('starter.minutes',{count:template.prepMinutes+template.cookMinutes})}</Badge>{template.diets.map(diet=><Badge key={diet}>{starterDietLabel(diet,locale)}</Badge>)}</div>
          <small>{t('starter.estimate')}</small><Nutrition template={template}/>
          {ready.data?.normalized.recipes.get(template.slug)?.rows.some(item=>item.kind==='note')&&<small>{t('starter.unspecified')}</small>}
        </Card>)}</div>}
      {limit<matches.length&&<Button data-testid="recipes.starterRecipeLibrary.more" variant="secondary" onClick={()=>setLimit(n=>n+24)}>{t('starter.more',{count:matches.length-limit})}</Button>}
    </>}
    {selected&&ready.data&&<EntityDialogShell testId="recipes.starter.preview" title={selected.name[locale]} onCancel={()=>setSelected(undefined)} returnFocusRef={trigger} operation={{enabled:false}} beforeClose={()=>!a.busy} closeLabel={t('starter.close')}>
      <article className={styles.detail} aria-label={t('starter.detail')}>
        <p>{selected.summary[locale]}</p>
        <div className={styles.badges}><Badge>{starterCategoryLabel(selected.category,locale)}</Badge><Badge>{t('starter.servings',{count:selected.baseServings})}</Badge><Badge>{t('starter.prep',{count:selected.prepMinutes})}</Badge><Badge>{t('starter.cook',{count:selected.cookMinutes})}</Badge>{selected.diets.map(diet=><Badge key={diet}>{starterDietLabel(diet,locale)}</Badge>)}</div>
        <Nutrition template={selected}/><Attribution/>
        <h3>{t('starter.ingredients')}</h3>
        <ul className={styles.ingredients}>{normalizedStarterRows(selected,ready.data.normalized).map(({row,source,ingredient})=><li key={row.row}><span>{ingredient?vocabulary?.get(ingredient.id)?.name[locale]??source.name[locale]:source.name[locale]}</span><strong>{row.kind==='note'?(source.quantity===null?t('starter.toTaste'):t('starter.clarify')):(row.kind==='estimatedMass'||row.kind==='estimatedVolume'?'≈ ':'')+formatNumber(locale,row.milli/1000)+' '+(isRussian?normalizedStarterUnitLabels[ingredient!.unit]:ingredient!.unit)}</strong>
          {row.kind==='note'&&<small>{source.quantity===null?t('starter.noShopping'):t('starter.clarifySource',{amount:source.quantity,unit:starterUnitLabel(source.unit,locale)})}</small>}
          {row.kind==='estimatedMass'&&<small>{t('starter.mass')}{' '}<a data-testid="recipes.starter.usdaSource" href={'https://fdc.nal.usda.gov/food-details/'+row.weight!.fdcId+'/nutrients'} target="_blank" rel="noopener noreferrer">USDA</a></small>}{row.kind==='estimatedVolume'&&<small>{t('starter.volume')}</small>}
          {source.note&&<small>{source.note[locale]}</small>}{source.scaling!=='linear'&&<small>{source.scaling==='fixed'?t('starter.fixed'):t('starter.moderate')}</small>}</li>)}</ul>
        <h3>{t('starter.method')}</h3>
        <ol data-selectable-text className={styles.steps}>{selected.steps.map((step,index)=><li key={index}>{step.text[locale]}{step.minutes!==null&&<small>{t('starter.minutes',{count:step.minutes})}</small>}</li>)}</ol>
        <p>{t('starter.note')}</p>
        {a.error&&<p role="alert">{a.error}</p>}
        <Button data-testid="recipes.starterRecipeLibrary.save" icon="add" disabled={blocked||a.busy} onClick={()=>void a.run(async()=>{await onSaveReady({template:selected,normalized:ready.data!.normalized});setSelected(undefined)},message('starter.saved'))}>{t('starter.save')}</Button>
        <Button data-testid="recipes.starterRecipeLibrary.originalMeasures" variant="text" disabled={blocked||a.busy} onClick={()=>{const template=selected;setSelected(undefined);onChoose(template,trigger.current)}}>{t('starter.originalMeasures')}</Button>
      </article>
    </EntityDialogShell>}
  </section>
}
