import {SegmentedControl} from '../../ui/SegmentedControl'
import {ActualTimeField,useActualTime} from '../planning/ActualTimeField'
import {consumptionAction} from '../planning/consumptionLabels'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {restaurantRecipes,venues} from '../../infrastructure/venues/repository'
import {planning,localToday} from '../../infrastructure/planning/repository'
import {calculateRestaurantNutrition,type StoredRestaurantRecipe} from '../../domain/venues'
import {SearchSelect} from '../../ui/SearchSelect'
import {Button} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import type {Weekday} from '../../domain/forecast'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {fmt,useAction} from '../planning/common'
import styles from './Map.module.css'
export function RestaurantEatingForm({initialDate,initialRecipe,initialActual=false,fixedActual,action,onSaved,onCancel}:{initialDate:string;initialRecipe?:StoredRestaurantRecipe;initialActual?:boolean;fixedActual?:boolean;action?:ReturnType<typeof useAction>;onSaved:(date:string)=>void;onCancel:()=>void}){
 const recipes=useLiveQuery(()=>restaurantRecipes.list(),[],[]),places=useLiveQuery(()=>venues.list(),[],[])
 const [recipeId,setRecipeId]=useState(initialRecipe?.id??''),[venueId,setVenueId]=useState(initialRecipe?.venueId??''),[date,setDate]=useState(initialDate),[count,setCount]=useState('1'),[mode,setMode]=useState<'servings'|'weight'>('servings'),[actualMode,setActual]=useState(initialActual),[slot,setSlot]=useState(''),[id]=useState(()=>crypto.randomUUID())
 const actual=fixedActual??actualMode
 const actualTime=useActualTime(initialDate,localToday())
 const [repeat,setRepeat]=useState(false),[repeatEnd,setRepeatEnd]=useState(initialDate),[days,setDays]=useState<Weekday[]>([])
 const localAction=useAction(),a=action??localAction,recipe=recipes.find(r=>r.id===recipeId),amount=Number(count.replace(',','.')),servings=mode==='weight'&&recipe?.portion?amount/(recipe.portion.milli/1000):amount
 const valid=Number.isFinite(servings)&&servings>0&&Number.isSafeInteger(Math.round(servings*1000)),scaled=Math.round(servings*1000)/1000
 const n=recipe?calculateRestaurantNutrition(recipe):undefined
 return <form className={styles.form} onSubmit={e=>{e.preventDefault();if(!recipe||!valid||scaled<=0){a.fail('Выберите блюдо и положительное количество.');return}void a.run(async()=>{const input={id,recipeId:recipe.id,expectedUpdatedAt:recipe.updatedAt,date,servings:scaled,...(slot.trim()?{slot:slot.trim()}:{})};if(repeat&&!actual)await planning.scheduleRestaurantRepeat({...input,end:repeatEnd,days});else await planning.scheduleRestaurantEating({...input,...(actual?{actualDate:date,actualTime:actualTime.time||undefined}:{})});onSaved(date)},'Употребление сохранено.',undefined,actual?id:undefined)}}>
  <p>Ресторанное употребление не расходует домашние запасы.</p>
  <SearchSelect label="Заведение (необязательно)" value={venueId} options={[{value:'',label:'Все заведения'},...places.map(v=>({value:v.id,label:v.name}))]} onChange={id=>{setVenueId(id);setRecipeId('')}} disabled={a.busy}/>
  <SearchSelect required label="Ресторанное блюдо" value={recipeId} options={recipes.filter(r=>!venueId||r.venueId===venueId).map(r=>({value:r.id,label:r.title+' · '+(places.find(v=>v.id===r.venueId)?.name??'')}))} onChange={id=>{setRecipeId(id);setMode('servings');setCount('1')}} disabled={a.busy}/>
  {fixedActual===undefined&&<SegmentedControl label="Тип употребления" value={actual?'actual':'planned'} disabled={a.busy} onChange={value=>setActual(value==='actual')} options={[{value:'planned',label:'Запланировать'},{value:'actual',label:'Факт употребления'}]}/>}
  <FloatingLabel caption={<>Дата</>}><input type="date" required value={date} max={actual?localToday():undefined} onChange={e=>{setDate(e.target.value);actualTime.forDate(e.target.value,localToday())}}/></FloatingLabel>
  {actual&&<ActualTimeField time={actualTime.time} onTime={actualTime.setTime} busy={a.busy}/>}
  {recipe?.portion&&<SegmentedControl label="Способ указания количества" value={mode} disabled={a.busy} onChange={value=>{setMode(value);setCount(value==='servings'?'1':String(recipe.portion!.milli/1000))}} options={[{value:'servings',label:'Порции'},{value:'weight',label:'Количество ('+recipe.portion.unit+')'}]}/>}
  <FloatingLabel caption={<>{mode==='weight'?(recipe?.portion?.unit==='ml'?'Выпитое количество':'Съеденное количество'):'Порций'}</>}><input inputMode="decimal" required value={count} onChange={e=>setCount(e.target.value)}/></FloatingLabel>
  {!actual&&<><label><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> Повторять употребление</label>{repeat&&<><FloatingLabel caption={<>Последняя дата</>}><input type="date" min={date} required value={repeatEnd} onChange={e=>setRepeatEnd(e.target.value)}/></FloatingLabel><div className={styles.actions}>{(['Пн','Вт','Ср','Чт','Пт','Сб','Вс'] as const).map((name,i)=>{const day=(i+1) as Weekday;return <label key={day}><input type="checkbox" checked={days.includes(day)} onChange={e=>setDays(old=>e.target.checked?[...old,day]:old.filter(d=>d!==day))}/>{name}</label>})}</div></>}</>}
  <FloatingLabel caption={<>Приём пищи (необязательно)</>}><input value={slot} onChange={e=>setSlot(e.target.value)}/></FloatingLabel>
  {mode==='weight'&&valid&&<small>Количество соответствует {fmt(scaled)} порц. с точностью до 0,001.</small>}{n&&valid&&scaled>0&&<p role="status">{NUTRIENT_KEYS.map(k=>{const v=n.perServing[k];return k+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known*scaled)+(v.status==='partial'?' + ?':''))}).join(' · ')}</p>}
  {n&&NUTRIENT_KEYS.some(k=>n.perServing[k].status!=='complete')&&<small>КБЖУ неполны; итог дня также будет неполным.</small>}
  <div className={styles.actions}><Button type="submit" disabled={a.busy||!recipe||!valid||scaled<=0}>{fixedActual===true?'Записать в дневник':actual?consumptionAction(recipe?.portion?.unit):'Добавить в рацион'}</Button><Button variant="text" onClick={onCancel}>Отмена</Button></div>
 </form>
}
export function RestaurantEatingDialog({recipe,actual,onCancel,onSaved}:{recipe:StoredRestaurantRecipe;actual:boolean;onCancel:()=>void;onSaved:(date:string)=>void}){
 return <EntityDialogShell title="Ресторанное употребление" onCancel={onCancel}>{close=><RestaurantEatingForm initialRecipe={recipe} initialDate={localToday()} initialActual={actual} onCancel={close} onSaved={onSaved}/>}</EntityDialogShell>
}
