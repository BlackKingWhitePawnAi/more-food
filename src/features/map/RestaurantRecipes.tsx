import {OriginalLanguageBadge,useOriginalTextLanguage} from '../../i18n/free-text/react'
import {sortedRecipes,type RecipeSort} from '../../domain/recipes/sorting'
import {RecipeSortControl} from '../recipes/RecipeSortControl'
import {useLocale} from '../../i18n/react'
import {message} from '../../i18n/message'
import {formatNumber} from '../../i18n/translate'
import {useQuestion} from '../../ui/QuestionDialog'
import {useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {restaurantRecipes,venues} from '../../infrastructure/venues/repository'
import {calculateRestaurantNutrition,type StoredRestaurantRecipe,type VenueRecord} from '../../domain/venues'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button,Card,Badge} from '../../ui/components'
import {RestaurantRecipeDialog,restaurantNutritionSummary} from './MenuDialog'
import {RestaurantEatingDialog} from './RestaurantEatingForm'
import {useAction} from '../planning/common'
import type {RecipeDraft} from '../../domain/recipes'
import {useNotify} from '../../ui/notify'
import styles from './Map.module.css'
function RestaurantOriginalTitle({dish}:{dish:StoredRestaurantRecipe}){
 const lang=useOriginalTextLanguage({kind:'menu',id:dish.id,field:'title',text:dish.title})
 return <><h3 lang={lang} dir="auto">{dish.title}</h3><OriginalLanguageBadge kind="menu" id={dish.id} field="title" text={dish.title}/></>
}
function RestaurantOriginalVenue({venue}:{venue:VenueRecord}){
 const lang=useOriginalTextLanguage({kind:'venue',id:venue.id,field:'name',text:venue.name})
 return <><Badge><span lang={lang} dir="auto">{venue.name}</span></Badge><OriginalLanguageBadge kind="venue" id={venue.id} field="name" text={venue.name}/></>
}
export function RestaurantRecipes({visible=true,onHomeClone,onHighlightMap}:{visible?:boolean;onHomeClone:(draft:RecipeDraft)=>void;onHighlightMap?:()=>void}){
 const {t,locale}=useLocale()
 const dishes=useLiveQuery(()=>restaurantRecipes.list(),[],[]),places=useLiveQuery(()=>venues.list(),[],[])
 const ask=useQuestion()
 const [venueId,setVenueId]=useState(''),[selected,setSelected]=useState(''),[editor,setEditor]=useState<StoredRestaurantRecipe>(),[eat,setEat]=useState<{dish:StoredRestaurantRecipe;actual:boolean}>()
 const [sort,setSort]=useState<RecipeSort>('source')
 const a=useAction(),notify=useNotify()
 const filtered=dishes.filter(d=>!venueId||d.venueId===venueId),shown=sortedRecipes(filtered.filter(d=>!selected||selected===d.id),sort,d=>({title:d.title,perServing:calculateRestaurantNutrition(d).perServing}))
 return <section className={styles.screen} data-testid="restaurant-recipes" aria-label={t('restaurant.recipes')} hidden={!visible}>
  <h2>{t('restaurant.restaurants')}</h2><SearchSelect testId="restaurant.list.venue" label={t('restaurant.filterVenue')} options={[{value:'',label:t('restaurant.allVenues')},...places.filter(v=>v.kind!=='grocery').map(v=>({value:v.id,label:v.name}))]} value={venueId} onChange={id=>{setVenueId(id);setSelected('')}}/>
  <SearchSelect testId="restaurant.list.dish" label={t('restaurant.searchDishes')} options={[{value:'',label:t('restaurant.allDishes')},...filtered.map(d=>({value:d.id,label:d.title+' · '+(places.find(v=>v.id===d.venueId)?.name??'')}))]} value={selected} onChange={setSelected}/>
  <RecipeSortControl label={t('restaurant.sortDishes')} value={sort} onChange={setSort}/>
  {shown.length?shown.map(d=>{const venue=places.find(v=>v.id===d.venueId),n=calculateRestaurantNutrition(d)
   return <Card className={styles.card} key={d.id}><RestaurantOriginalTitle dish={d}/>{venue?<RestaurantOriginalVenue venue={venue}/>:<Badge>{t('restaurant.venue')}</Badge>}{d.menuCategory&&<small>{d.menuCategory}</small>}{d.portion&&<small>{t('restaurant.quantityWithUnit',{amount:formatNumber(locale,d.portion.milli/1000,{maximumFractionDigits:3}),unit:t(`recipe.unit.${d.portion.unit}`)})}</small>}<p>{restaurantNutritionSummary(n,t,locale)}</p>
    <div className={styles.actions}><Button data-testid="map.restaurantRecipes.edit" variant="tonal" onClick={()=>{if(editor)notify(message('restaurant.continueDish'),'info');else setEditor(d)}}>{t('restaurant.edit')}</Button><Button data-testid="map.restaurantRecipes.eat" variant="tonal" onClick={()=>{if(!eat)setEat({dish:d,actual:true})}}>{t(d.portion?.unit==='ml'?'scanner.drink':'meal.eat')}</Button><Button data-testid="map.restaurantRecipes.schedule" variant="text" onClick={()=>{if(!eat)setEat({dish:d,actual:false})}}>{t('restaurant.schedule')}</Button><Button data-testid="map.restaurantRecipes.homeClone" variant="text" onClick={()=>onHomeClone({id:crypto.randomUUID(),title:t('restaurant.homeCloneTitle',{title:d.title}),servings:1,category:d.category,items:d.items.length?d.items.map(i=>({id:crypto.randomUUID(),ingredientId:i.ingredientId??'',inputAmount:i.amount?i.amount.milli/1000:'',inputUnit:i.amount?.unit??'g',rawText:i.ingredientName})):[],instructions:t('restaurant.homeCloneInstructions',{venue:venue?.name??''})})}>{t('restaurant.homeClone')}</Button><Button data-testid="map.restaurantRecipes.archive" variant="text" onClick={async()=>{if(await ask({title:message('restaurant.archiveTitle'),message:message('restaurant.archiveBody'),confirmLabel:message('restaurant.archiveConfirm'),cancelLabel:message('common.cancel')}))void a.run(async()=>{await restaurantRecipes.archive(d.id);setSelected('')},message('restaurant.archived'))}}>{t('restaurant.archive')}</Button></div>

   </Card>
  }):<p>{onHighlightMap?<button data-testid="map.restaurantRecipes.mapHint" type="button" className={styles.mapHintLink} onClick={onHighlightMap}>{t('restaurant.mapHint')}</button>:<>{t('restaurant.mapHint')}</>}</p>}
  {editor&&places.find(v=>v.id===editor.venueId)&&<RestaurantRecipeDialog venue={places.find(v=>v.id===editor.venueId)!} initial={editor} onCancel={()=>setEditor(undefined)} onSaved={()=>setEditor(undefined)}/>}
  {eat&&<RestaurantEatingDialog recipe={eat.dish} actual={eat.actual} onCancel={()=>setEat(undefined)} onSaved={()=>setEat(undefined)}/>}
 </section>
}
