import {useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {restaurantRecipes,venues} from '../../infrastructure/venues/repository'
import {planning,localToday} from '../../infrastructure/planning/repository'
import {calculateRestaurantNutrition,type StoredRestaurantRecipe} from '../../domain/venues'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button,Chip} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {fmt,useAction} from '../planning/common'
import styles from './Map.module.css'
export function RestaurantEatingForm({initialDate,initialRecipe,initialActual=false,onSaved,onCancel}:{initialDate:string;initialRecipe?:StoredRestaurantRecipe;initialActual?:boolean;onSaved:(date:string)=>void;onCancel:()=>void}){
 const recipes=useLiveQuery(()=>restaurantRecipes.list(),[],[]),places=useLiveQuery(()=>venues.list(),[],[])
 const [recipeId,setRecipeId]=useState(initialRecipe?.id??''),[venueId,setVenueId]=useState(initialRecipe?.venueId??''),[date,setDate]=useState(initialDate),[count,setCount]=useState('1'),[mode,setMode]=useState<'servings'|'weight'>('servings'),[actual,setActual]=useState(initialActual),[slot,setSlot]=useState(''),[id]=useState(()=>crypto.randomUUID())
 const a=useAction(),recipe=recipes.find(r=>r.id===recipeId),amount=Number(count.replace(',','.')),servings=mode==='weight'&&recipe?.portion?amount/(recipe.portion.milli/1000):amount
 const valid=Number.isFinite(servings)&&servings>0&&Number.isSafeInteger(Math.round(servings*1000)),scaled=Math.round(servings*1000)/1000
 const n=recipe?calculateRestaurantNutrition(recipe):undefined
 return <form className={styles.form} onSubmit={e=>{e.preventDefault();if(!recipe||!valid||scaled<=0){a.fail('Выберите блюдо и положительное количество.');return}void a.run(async()=>{await planning.scheduleRestaurantEating({id,recipeId:recipe.id,expectedUpdatedAt:recipe.updatedAt,date,servings:scaled,...(slot.trim()?{slot:slot.trim()}:{}),...(actual?{actualDate:date}:{})});onSaved(date)},'Употребление сохранено.')}}>
  <p>Ресторанное употребление не расходует домашние запасы.</p>
  <SearchSelect label="Заведение (необязательно)" value={venueId} options={[{value:'',label:'Все заведения'},...places.map(v=>({value:v.id,label:v.name}))]} onChange={id=>{setVenueId(id);setRecipeId('')}} disabled={a.busy}/>
  <SearchSelect required label="Ресторанное блюдо" value={recipeId} options={recipes.filter(r=>!venueId||r.venueId===venueId).map(r=>({value:r.id,label:r.title+' · '+(places.find(v=>v.id===r.venueId)?.name??'')}))} onChange={id=>{setRecipeId(id);setMode('servings');setCount('1')}} disabled={a.busy}/>
  <div className={styles.actions}><Chip selected={!actual} onClick={()=>setActual(false)}>Запланировать</Chip><Chip selected={actual} onClick={()=>setActual(true)}>Факт употребления</Chip></div>
  <label>Дата<input type="date" required value={date} max={actual?localToday():undefined} onChange={e=>setDate(e.target.value)}/></label>
  {recipe?.portion&&<div className={styles.actions}><Chip selected={mode==='servings'} onClick={()=>{setMode('servings');setCount('1')}}>Порции</Chip><Chip selected={mode==='weight'} onClick={()=>{setMode('weight');setCount(String(recipe.portion!.milli/1000))}}>Количество ({recipe.portion.unit})</Chip></div>}
  <label>{mode==='weight'?'Съеденное количество':'Порций'}<input inputMode="decimal" required value={count} onChange={e=>setCount(e.target.value)}/></label>
  <label>Приём пищи (необязательно)<input value={slot} onChange={e=>setSlot(e.target.value)}/></label>
  {n&&valid&&scaled>0&&<p role="status">{NUTRIENT_KEYS.map(k=>{const v=n.perServing[k];return k+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known*scaled)+(v.status==='partial'?' + ?':''))}).join(' · ')}</p>}
  {n&&NUTRIENT_KEYS.some(k=>n.perServing[k].status!=='complete')&&<small>КБЖУ неполны; итог дня также будет неполным.</small>}
  <div className={styles.actions}><Button type="submit" disabled={a.busy||!recipe||!valid||scaled<=0}>{actual?'Съесть':'Добавить в рацион'}</Button><Button variant="text" onClick={onCancel}>Отмена</Button></div>
 </form>
}
export function RestaurantEatingDialog({recipe,actual,onCancel,onSaved}:{recipe:StoredRestaurantRecipe;actual:boolean;onCancel:()=>void;onSaved:(date:string)=>void}){
 return <EntityDialogShell title="Ресторанное употребление" onCancel={onCancel}>{close=><RestaurantEatingForm initialRecipe={recipe} initialDate={localToday()} initialActual={actual} onCancel={close} onSaved={onSaved}/>}</EntityDialogShell>
}
