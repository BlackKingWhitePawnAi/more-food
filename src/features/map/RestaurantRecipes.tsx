import {sortedRecipes,type RecipeSort} from '../../domain/recipes/sorting'
import {RecipeSortControl} from '../recipes/RecipeSortControl'
import {consumptionAction} from '../planning/consumptionLabels'
import {useQuestion} from '../../ui/QuestionDialog'
import {useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {restaurantRecipes,venues} from '../../infrastructure/venues/repository'
import {calculateRestaurantNutrition,type StoredRestaurantRecipe} from '../../domain/venues'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button,Card,Badge} from '../../ui/components'
import {RestaurantRecipeDialog} from './MenuDialog'
import {RestaurantEatingDialog} from './RestaurantEatingForm'
import {useAction,fmt,quantityText} from '../planning/common'
import type {RecipeDraft} from '../../domain/recipes'
import {useNotify} from '../../ui/notify'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import styles from './Map.module.css'
export function RestaurantRecipes({visible=true,onHomeClone,onHighlightMap}:{visible?:boolean;onHomeClone:(draft:RecipeDraft)=>void;onHighlightMap?:()=>void}){
 const dishes=useLiveQuery(()=>restaurantRecipes.list(),[],[]),places=useLiveQuery(()=>venues.list(),[],[])
 const ask=useQuestion()
 const [venueId,setVenueId]=useState(''),[selected,setSelected]=useState(''),[editor,setEditor]=useState<StoredRestaurantRecipe>(),[eat,setEat]=useState<{dish:StoredRestaurantRecipe;actual:boolean}>()
 const [sort,setSort]=useState<RecipeSort>('source')
 const a=useAction(),notify=useNotify()
 const filtered=dishes.filter(d=>!venueId||d.venueId===venueId),shown=sortedRecipes(filtered.filter(d=>!selected||selected===d.id),sort,d=>({title:d.title,perServing:calculateRestaurantNutrition(d).perServing}))
 return <section className={styles.screen} aria-label="Ресторанные рецепты" hidden={!visible}>
  <h2>Рестораны</h2><SearchSelect label="Фильтр по заведению" options={[{value:'',label:'Все заведения'},...places.filter(v=>v.kind!=='grocery').map(v=>({value:v.id,label:v.name}))]} value={venueId} onChange={id=>{setVenueId(id);setSelected('')}}/>
  <SearchSelect label="Поиск ресторанных блюд" options={[{value:'',label:'Все блюда'},...filtered.map(d=>({value:d.id,label:d.title+' · '+(places.find(v=>v.id===d.venueId)?.name??'')}))]} value={selected} onChange={setSelected}/>
  <RecipeSortControl label="Сортировка ресторанных блюд" value={sort} onChange={setSort}/>
  {shown.length?shown.map(d=>{const venue=places.find(v=>v.id===d.venueId),n=calculateRestaurantNutrition(d)
   return <Card className={styles.card} key={d.id}><h3>{d.title}</h3><Badge>{venue?.name??'Заведение'}</Badge>{d.menuCategory&&<small>{d.menuCategory}</small>}{d.portion&&<small>{quantityText(d.portion.milli,d.portion.unit)}</small>}<p>{NUTRIENT_KEYS.map(k=>{const v=n.perServing[k];return k+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known)+(v.status==='partial'?' + ?':''))}).join(' · ')}</p>
    <div className={styles.actions}><Button variant="tonal" onClick={()=>{if(editor)notify('Продолжите черновик блюда.','info');else setEditor(d)}}>Редактировать</Button><Button variant="tonal" onClick={()=>{if(!eat)setEat({dish:d,actual:true})}}>{consumptionAction(d.portion?.unit)}</Button><Button variant="text" onClick={()=>{if(!eat)setEat({dish:d,actual:false})}}>Запланировать</Button><Button variant="text" onClick={()=>onHomeClone({id:crypto.randomUUID(),title:d.title+' — домашняя версия',servings:1,category:d.category,items:d.items.length?d.items.map(i=>({id:crypto.randomUUID(),ingredientId:i.ingredientId??'',inputAmount:i.amount?i.amount.milli/1000:'',inputUnit:i.amount?.unit??'g',rawText:i.ingredientName})):[],instructions:'Домашняя копия блюда заведения '+(venue?.name??'')+'. Проверьте ингредиенты и количества.'})}>Создать домашнюю копию</Button><Button variant="text" onClick={async()=>{if(await ask({title:'Архивировать блюдо?',message:'Меню и история сохранятся, блюдо будет скрыто.',confirmLabel:'Архивировать блюдо'}))void a.run(async()=>{await restaurantRecipes.archive(d.id);setSelected('')},'Блюдо архивировано.')}}>В архив</Button></div>

   </Card>
  }):<p>{onHighlightMap?<button type="button" className={styles.mapHintLink} onClick={onHighlightMap}>Добавьте меню заведения через Карту.</button>:<>Добавьте меню заведения через Карту.</>}</p>}
  {editor&&places.find(v=>v.id===editor.venueId)&&<RestaurantRecipeDialog venue={places.find(v=>v.id===editor.venueId)!} initial={editor} onCancel={()=>setEditor(undefined)} onSaved={()=>setEditor(undefined)}/>}
  {eat&&<RestaurantEatingDialog recipe={eat.dish} actual={eat.actual} onCancel={()=>setEat(undefined)} onSaved={()=>setEat(undefined)}/>}
 </section>
}
