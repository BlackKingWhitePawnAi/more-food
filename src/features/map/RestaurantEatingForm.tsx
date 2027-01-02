import {venueFailureMessage} from '../../infrastructure/venues/repository'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import {useLocale} from '../../i18n/react'
import {message} from '../../i18n/message'
import {RestaurantRecipeDialog,restaurantNutritionSummary} from './MenuDialog'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {restaurantRecipes,venues} from '../../infrastructure/venues/repository'
import {planning,localToday} from '../../infrastructure/planning/repository'
import {calculateRestaurantNutrition,type StoredRestaurantRecipe,type VenueRecord} from '../../domain/venues'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import type {Weekday} from '../../domain/forecast'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {useAction} from '../planning/common'
import styles from './Map.module.css'
export function RestaurantEatingForm({initialDate,initialRecipe,initialActual=false,fixedActual,action,onSaved,onCancel}:{initialDate:string;initialRecipe?:StoredRestaurantRecipe;initialActual?:boolean;fixedActual?:boolean;action?:ReturnType<typeof useAction>;onSaved:(date:string)=>void;onCancel:()=>void}){
 const {t,locale}=useLocale()
 const listedRecipes=useLiveQuery(()=>restaurantRecipes.list(),[],[]),places=useLiveQuery(()=>venues.list(),[],[])
 const [createdDish,setCreatedDish]=useState<StoredRestaurantRecipe>(),[editor,setEditor]=useState<{venue?:VenueRecord}>()
 const dishPlus=useRef<HTMLButtonElement|null>(null)
 if(createdDish&&listedRecipes.some(r=>r.id===createdDish.id))setCreatedDish(undefined)
 const recipes=createdDish&&!listedRecipes.some(r=>r.id===createdDish.id)?[...listedRecipes,createdDish]:listedRecipes
 const [recipeId,setRecipeId]=useState(initialRecipe?.id??''),[venueId,setVenueId]=useState(initialRecipe?.venueId??''),[date,setDate]=useState(initialDate),[count,setCount]=useState('1'),[mode,setMode]=useState<'servings'|'weight'>('servings'),[actualMode,setActual]=useState(initialActual),[slot,setSlot]=useState(''),[id]=useState(()=>crypto.randomUUID())
 const actual=fixedActual??actualMode
 const actualTime=useActualTime(initialDate,localToday())
 const [repeat,setRepeat]=useState(false),[repeatEnd,setRepeatEnd]=useState(initialDate),[days,setDays]=useState<Weekday[]>([])
 const localAction=useAction(error=>venueFailureMessage(error)??message('notice.saveFailed')),a=action??localAction,recipe=recipes.find(r=>r.id===recipeId),amount=Number(count.replace(',','.')),servings=mode==='weight'&&recipe?.portion?amount/(recipe.portion.milli/1000):amount
 const valid=Number.isFinite(servings)&&servings>0&&Number.isSafeInteger(Math.round(servings*1000)),scaled=Math.round(servings*1000)/1000
 const n=recipe?calculateRestaurantNutrition(recipe):undefined
 return <><form className={styles.form} onSubmit={e=>{e.preventDefault();if(!recipe||!valid||scaled<=0){a.fail(message('restaurant.choosePositive'));return}void a.run(async()=>{const input={id,recipeId:recipe.id,expectedUpdatedAt:recipe.updatedAt,date,servings:scaled,...(slot.trim()?{slot:slot.trim()}:{})};if(repeat&&!actual)await planning.scheduleRestaurantRepeat({...input,end:repeatEnd,days});else await planning.scheduleRestaurantEating({...input,...(actual?{actualDate:date,actualTime:actualTime.time||undefined}:{})});onSaved(date)},message('restaurant.eatingSaved'),undefined,actual?id:undefined)}}>
  <p>{t('restaurant.noStock')}</p>
  <SearchSelect testId="restaurant-eating-venue" label={t('restaurant.optionalVenue')} value={venueId} options={[{value:'',label:t('restaurant.allVenues')},...places.filter(v=>v.kind!=='grocery').map(v=>({value:v.id,label:v.name}))]} onChange={id=>{setVenueId(id);setRecipeId('')}} disabled={a.busy}/>
  <SearchSelect testId="restaurant-eating-dish" required label={t('restaurant.dish')} value={recipeId} options={recipes.filter(r=>!venueId||r.venueId===venueId).map(r=>({value:r.id,label:[r.title,places.find(v=>v.id===r.venueId)?.name].filter(Boolean).join(' · ')}))} onChange={id=>{setRecipeId(id);setMode('servings');setCount('1')}} disabled={a.busy} onCreate={trigger=>{dishPlus.current=trigger;setEditor({venue:places.find(v=>v.id===venueId&&v.kind!=='grocery')})}} createLabel={t('restaurant.createDish')} createTestId="restaurant-eating-create-dish"/>
  {fixedActual===undefined&&<SegmentedControl testId="map.restaurantEatingForm.eatingType" label={t('restaurant.eatingType')} value={actual?'actual':'planned'} disabled={a.busy} onChange={value=>setActual(value==='actual')} options={[{value:'planned',label:t('restaurant.schedule')},{value:'actual',label:t('restaurant.actual')}]}/>}
  <FloatingLabel caption={<>{t('restaurant.date')}</>}><input data-testid="meal.restaurant.date" type="date" required value={date} max={actual?localToday():undefined} onChange={e=>{setDate(e.target.value);actualTime.forDate(e.target.value,localToday())}}/></FloatingLabel>
  {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
  {recipe?.portion&&<SegmentedControl testId="meal.restaurant.quantityMode" label={t('restaurant.quantityMode')} value={mode} disabled={a.busy} onChange={value=>{setMode(value);setCount(value==='servings'?'1':String(recipe.portion!.milli/1000))}} options={[{value:'servings',label:t('restaurant.servings')},{value:'weight',label:t('restaurant.amountWithUnit',{unit:t(`recipe.unit.${recipe.portion.unit}`)})}]}/>}
  <FloatingLabel caption={<>{mode==='weight'?(recipe?.portion?.unit==='ml'?t('restaurant.amountDrunk'):t('restaurant.amountEaten')):t('restaurant.servingCount')}</>}><input data-testid="meal.restaurant.quantity" inputMode="decimal" required value={count} onChange={e=>setCount(e.target.value)}/></FloatingLabel>
  {!actual&&<><label><input data-testid="map.restaurantEatingForm.repeat" type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> {t('restaurant.repeat')}</label>{repeat&&<><FloatingLabel caption={<>{t('restaurant.lastDate')}</>}><input data-testid="map.restaurantEatingForm.lastDate" type="date" min={date} required value={repeatEnd} onChange={e=>setRepeatEnd(e.target.value)}/></FloatingLabel><div className={styles.actions}>{([1,2,3,4,5,6,7] as const).map(day=>{const name=t(`restaurant.weekday.${day}`);return <label key={day}><input data-testid="meal.restaurant.repeatWeekday" data-inspector-variant={String(day)} type="checkbox" checked={days.includes(day)} onChange={e=>setDays(old=>e.target.checked?[...old,day]:old.filter(d=>d!==day))}/>{name}</label>})}</div></>}</>}
  <FloatingLabel caption={<>{t('restaurant.optionalSlot')}</>}><input data-testid="meal.restaurant.slot" value={slot} onChange={e=>setSlot(e.target.value)}/></FloatingLabel>
  {mode==='weight'&&valid&&<small>{t('restaurant.portionEquivalent',{count:scaled})}</small>}{n&&valid&&scaled>0&&<p role="status">{restaurantNutritionSummary(n,t,locale,scaled)}</p>}
  {n&&NUTRIENT_KEYS.some(k=>n.perServing[k].status!=='complete')&&<small>{t('restaurant.partialNutrition')}</small>}
  <div className={styles.actions}><Button data-testid="meal.restaurant.submit" type="submit" disabled={a.busy||!recipe||!valid||scaled<=0}>{fixedActual===true?t('restaurant.record'):actual?t(recipe?.portion?.unit==='ml'?'scanner.drink':'meal.eat'):t('restaurant.addPlan')}</Button><Button data-testid="map.restaurantEatingForm.cancel" variant="text" onClick={onCancel}>{t('common.cancel')}</Button></div>
 </form>{editor&&<RestaurantRecipeDialog venue={editor.venue} returnFocusRef={dishPlus} onCancel={()=>setEditor(undefined)} onSaved={saved=>{
   // The explicit quantity in the parent survives creation. A weight from a
   // different measurement basis cannot be reused as a serving count.
   if(mode==='weight'&&(!saved.portion||saved.portion.unit!==recipe?.portion?.unit)){setMode('servings');setCount(valid&&scaled>0?String(scaled):'')}
   if(venueId&&venueId!==saved.venueId)setVenueId(saved.venueId)
   setCreatedDish(saved);setRecipeId(saved.id);setEditor(undefined)
 }}/>}</>
}
export function RestaurantEatingDialog({recipe,actual,onCancel,onSaved}:{recipe:StoredRestaurantRecipe;actual:boolean;onCancel:()=>void;onSaved:(date:string)=>void}){
 const {t}=useLocale()
 return <EntityDialogShell testId="restaurant.eating.dialog" title={t('restaurant.eatingTitle')} onCancel={onCancel}>{close=><RestaurantEatingForm initialRecipe={recipe} initialDate={localToday()} initialActual={actual} onCancel={close} onSaved={onSaved}/>}</EntityDialogShell>
}
