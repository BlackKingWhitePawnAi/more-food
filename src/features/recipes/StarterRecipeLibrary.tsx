import {useEffect,useMemo,useState,useRef} from 'react'
import {normalizeSearch} from '../../domain/catalogue/validation'
import {STARTER_SOURCE,STARTER_LICENSE_FILE,starterCategories,type StarterCatalog,type StarterCategory,type StarterRecipeTemplate} from '../../domain/recipe-templates'
import {matchesSmartRecipe,type SmartRecipeFilter} from '../../domain/recipes/smartFilters'
import {loadStarterRecipes} from '../../infrastructure/recipe-templates/load'
import {starterUnitLabels} from '../../infrastructure/recipe-templates/importDraft'
import {Badge,Button,Card,Chip} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Icon} from '../../app/Icon'
import styles from './StarterRecipeLibrary.module.css'

const categories:Record<StarterCategory,string>={main:'Основное блюдо',soup:'Суп',dessert:'Десерт',snack:'Закуска',breakfast:'Завтрак',bread:'Хлеб',side:'Гарнир',salad:'Салат',sauce:'Соус',drink:'Напиток'}
const dietLabels={vegetarian:'Вегетарианское',vegan:'Веганское',pescatarian:'Пескетарианское','gluten-free':'Без глютена'} as const
const conditions:readonly [SmartRecipeFilter,string][]=[['light','До 500 ккал'],['protein','Белок ≥25 г'],['meatless','Без мяса'],['quick','До 30 мин']]
function nutrition(template:StarterRecipeTemplate){
  const n=template.nutritionPerServing
  return <div className={styles.metrics} aria-label="Справочное КБЖУ на порцию (оценка)">
    <span><strong>{n.calories}</strong> ккал</span><span>Б <strong>{n.protein}</strong> г</span><span>Ж <strong>{n.fat}</strong> г</span><span>У <strong>{n.carbs}</strong> г</span>
  </div>
}
function Attribution(){
  return <p className={styles.credit}><a href={STARTER_SOURCE.homepage} target="_blank" rel="noopener noreferrer">{STARTER_SOURCE.attribution}</a> · <a href={import.meta.env.BASE_URL+STARTER_LICENSE_FILE} target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>. КБЖУ — оценка источника на порцию.</p>
}
export function StarterRecipeLibrary({onChoose,blocked=false}:{onChoose:(template:StarterRecipeTemplate,trigger:HTMLButtonElement|null)=>void;blocked?:boolean}){
  const [catalog,setCatalog]=useState<StarterCatalog>()
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const [query,setQuery]=useState('')
  const [category,setCategory]=useState<StarterCategory[]>([])
  const [smart,setSmart]=useState<SmartRecipeFilter[]>([])
  const [limit,setLimit]=useState(24)
  const [selected,setSelected]=useState<StarterRecipeTemplate>()
  const trigger=useRef<HTMLButtonElement|null>(null)
  useEffect(()=>{
    const abort=new AbortController()
    void loadStarterRecipes(abort.signal).then(value=>{if(!abort.signal.aborted)setCatalog(value)}).catch(problem=>{
      if(!abort.signal.aborted)setError(problem instanceof Error?problem.message:'Не удалось загрузить готовые рецепты.')
    })
    return ()=>abort.abort()
  },[attempt])
  const countryNames=useMemo(()=>new Map(catalog?.countries.map(country=>[country.code,[country.name.ru,country.name.en]])),[catalog])
  const matches=useMemo(()=>{
    const tokens=normalizeSearch(query).split(' ').filter(Boolean)
    return (catalog?.recipes??[]).filter(template=>{
      if(category.length&&!category.includes(template.category))return false
      const n=template.nutritionPerServing
      if(!matchesSmartRecipe({kcal:{known:n.calories,status:'complete',estimated:true},proteinG:{known:n.protein,status:'complete',estimated:true},
        meatless:template.diets.some(diet=>diet==='vegetarian'||diet==='vegan'),minutes:template.prepMinutes+template.cookMinutes},[],smart))return false
      const searchable=normalizeSearch([template.name.ru,template.name.en,template.nativeName??'',categories[template.category],...(countryNames.get(template.country)??[]),...template.ingredients.flatMap(item=>[item.name.ru,item.name.en])].join(' '))
      return tokens.every(token=>searchable.includes(token))
    })
  },[catalog,query,category,countryNames,smart])
  return <section className={styles.library} aria-label="Готовые рецепты UniTools">
    <header className={styles.header}><div><h2>Готовые рецепты</h2><p>501 блюдо из 127 стран. Откройте рецепт или перенесите его в свой каталог после проверки.</p></div><Icon name="recipes"/></header>
    <Attribution/>
    {!catalog&&(error?<div className={styles.alert}><p role="status">{error}</p><Button variant="tonal" icon="repeat" onClick={()=>{setError('');setAttempt(n=>n+1)}}>Повторить загрузку</Button></div>:<p role="status">Загружаем подборку рецептов…</p>)}
    {catalog&&<>
      <div className={styles.filters}><label>Поиск готовых рецептов<input type="search" value={query} onChange={event=>{setQuery(event.target.value);setLimit(24)}} placeholder="Название, ингредиент, страна"/></label>
        <div className={styles.badges} role="group" aria-label="Категории готовых рецептов">{starterCategories.map(value=><Chip key={value} selected={category.includes(value)} onClick={()=>{setCategory(old=>old.includes(value)?old.filter(c=>c!==value):[...old,value]);setLimit(24)}}>{categories[value]}</Chip>)}</div>
        <div className={styles.badges} role="group" aria-label="Подбор готовых рецептов">{conditions.map(([key,label])=><Chip key={key} selected={smart.includes(key)} onClick={()=>{setSmart(old=>old.includes(key)?old.filter(c=>c!==key):[...old,key]);setLimit(24)}}>{label}</Chip>)}</div>
        {!!(category.length+smart.length)&&<Button variant="text" onClick={()=>{setCategory([]);setSmart([]);setLimit(24)}}>Сбросить фильтры</Button>}
        <small>Категории источника — любые выбранные; остальные условия — все. КБЖУ и время — оценки UniTools, «Без мяса» только по маркировке вегетарианского/веганского блюда, не гарантия состава.</small>
      </div>
      <p className={styles.count} role="status">Найдено: {matches.length} из {catalog.recipes.length}</p>
      {matches.length===0?<p>Нет совпадений. Попробуйте другое название или категорию.</p>:
        <div className={styles.grid}>{matches.slice(0,limit).map(template=><Card key={template.slug} className={styles.card}>
          <h3>{template.name.ru}</h3><small>{countryNames.get(template.country)?.[0]??template.country}</small>
          <div className={styles.badges}><Badge>{categories[template.category]}</Badge><Badge icon="meal-plan">{template.prepMinutes+template.cookMinutes} мин.</Badge>{template.diets.map(diet=><Badge key={diet}>{dietLabels[diet]}</Badge>)}</div>
          <small>≈ КБЖУ на порцию по источнику</small>{nutrition(template)}
          {template.ingredients.some(item=>item.quantity===null||!['g','kg','ml','l','piece'].includes(item.unit))&&<small>Для закупок нужно уточнить меры и количество.</small>}
          <Button variant="tonal" icon="recipes" onClick={event=>{trigger.current=event.currentTarget;setSelected(template)}} aria-label={'Открыть рецепт '+template.name.ru}>Открыть рецепт</Button>
        </Card>)}</div>}
      {limit<matches.length&&<Button variant="secondary" onClick={()=>setLimit(n=>n+24)}>Показать ещё ({matches.length-limit})</Button>}
    </>}
    {selected&&<EntityDialogShell title={selected.name.ru} onCancel={()=>setSelected(undefined)} returnFocusRef={trigger} operation={{enabled:false}} closeLabel="Закрыть готовый рецепт">
      <article className={styles.detail} aria-label="Состав готового рецепта">
        <p>{selected.summary.ru}</p>
        <div className={styles.badges}><Badge>{categories[selected.category]}</Badge><Badge>{selected.baseServings} порц.</Badge><Badge>Подготовка: {selected.prepMinutes} мин.</Badge><Badge>Готовка: {selected.cookMinutes} мин.</Badge>{selected.diets.map(diet=><Badge key={diet}>{dietLabels[diet]}</Badge>)}</div>
        {nutrition(selected)}<Attribution/>
        <h3>Ингредиенты</h3>
        <ul className={styles.ingredients}>{selected.ingredients.map((item,index)=><li key={item.id+'-'+index}><span>{item.name.ru}</span><strong>{item.quantity===null?'По вкусу':item.quantity+' '+starterUnitLabels[item.unit]}</strong>{item.note&&<small>{item.note.ru}</small>}{item.scaling!=='linear'&&<small>{item.scaling==='fixed'?'Фиксированное количество':'Умеренное масштабирование'}</small>}</li>)}</ul>
        <h3>Приготовление</h3>
        <ol className={styles.steps}>{selected.steps.map((step,index)=><li key={index}>{step.text.ru}{step.minutes!==null&&<small>{step.minutes} мин.</small>}</li>)}</ol>
        <p>Перенос откроет проверку исходных строк. Неизвестные количества и меры нужно уточнить либо явно исключить из количественного рецепта.</p>
        <Button icon="add" disabled={blocked} onClick={()=>{const template=selected;setSelected(undefined);onChoose(template,trigger.current)}}>Перенести в мои рецепты</Button>
      </article>
    </EntityDialogShell>}
  </section>
}
