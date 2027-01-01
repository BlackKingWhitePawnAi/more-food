import { FloatingLabel } from '../../ui/FloatingLabel'
import {useId,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {addDays,isLocalDate,weekday,type Weekday} from '../../domain/forecast'
import {recipes} from '../../infrastructure/recipes/repository'
import type {StoredRecipe} from '../../infrastructure/recipes/types'
import {planning} from '../../infrastructure/planning/repository'
import {catalogue} from '../../infrastructure/catalogue/repository'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {recipeCategoryLabels} from '../../domain/recipes'
import {recipeCategoryIcons} from '../../app/Icon'
import {Badge,Button} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {RequiredText} from '../../ui/RequiredText'
import {clearFieldError,markFieldError,validateRequiredFields} from '../../ui/formValidation'
import {RecipeFormDialog} from '../recipes/Recipes'
import {useReadyStarterCatalog} from '../recipes/useReadyStarterCatalog'
import {readyStarterRecipes} from '../../infrastructure/recipe-templates/repository'
import {isRecipeCategory,recipeOperationBlockReason} from '../../domain/recipes'
import {useAction,useCurrentLocalDate,weekdays} from '../planning/common'
import styles from '../planning/Planning.module.css'
type FocusRef={readonly current:HTMLElement|null}
const names={date:'дату',cookServings:'число порций приготовления',repeatEnd:'последнюю дату повторения'}
export function PlannedCookingDialog({initialDate,forBatch=false,actualBatch=false,returnFocusRef,onCancel,onSaved}:{
 initialDate:string;forBatch?:boolean;actualBatch?:boolean;returnFocusRef?:FocusRef;onCancel:()=>void;onSaved:(rows:MealPlanRecord[],firstSeriesDate?:string)=>void
}){
 const a=useAction(),liveList=useLiveQuery(()=>recipes.list(),[],[]),ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
 const ready=useReadyStarterCatalog()
 const today=useCurrentLocalDate(),[requestId]=useState(()=>crypto.randomUUID())
 const [indefinite,setIndefinite]=useState(false)
 const [created,setCreated]=useState<StoredRecipe>()
 const list=created&&!liveList.some(r=>r.id===created.id)?[...liveList,created]:liveList
 const [recipeId,setRecipeId]=useState(''),[date,setDate]=useState(initialDate),[cook,setCook]=useState('2'),[slot,setSlot]=useState(''),[repeat,setRepeat]=useState(false),[repeatEnd,setRepeatEnd]=useState(addDays(initialDate,6)),[repeatDays,setRepeatDays]=useState<Weekday[]>([1,2,3,4,5,6,7])
 const [cookEdited,setCookEdited]=useState(false),[expiresOn,setExpiresOn]=useState('')
 const [creating,setCreating]=useState(false),[refining,setRefining]=useState<StoredRecipe>(),createTrigger=useRef<HTMLButtonElement|null>(null),formRef=useRef<HTMLFormElement>(null)
 const recipeControl=useId(),daysId=useId(),recipe=list.find(r=>r.id===recipeId)
 const blocked=recipe?recipeOperationBlockReason(recipe):null
 const selectedReady=ready.data?.source.recipes.find(r=>'ready:'+r.slug===recipeId)
 const selectedCategory=recipe?.category??(selectedReady&&isRecipeCategory(selectedReady.category)?selectedReady.category:undefined)
 const ingredientMap=new Map(ingredients.map(i=>[i.id,i]))
 const options=[...list.map(r=>({value:r.id,label:r.title,keywords:[...r.items.flatMap(item=>{const i=ingredientMap.get(item.ingredientId);return i?[i.name,...i.aliases]:[]}),...(r.category?[recipeCategoryLabels[r.category]]:[]),'Мои рецепты'],group:r.category?recipeCategoryLabels[r.category]:'Мои рецепты'})),
  ...(ready.data?.source.recipes??[]).map(r=>({value:'ready:'+r.slug,label:r.name.ru,keywords:[r.name.en,r.nativeName??'',...r.ingredients.flatMap(item=>[item.name.ru,item.name.en]),'Готовые рецепты'],group:'Готовые рецепты'}))]
 function choose(id:string,servings:number|null){
  const target=document.getElementById(recipeControl)
  if(target&&formRef.current)clearFieldError(formRef.current,target)
  if(id!==recipeId){setRecipeId(id);if(!cookEdited)setCook(servings===null?'':String(servings))}
 }
 return <EntityDialogShell title={actualBatch?'Добавить готовую партию':forBatch?'Запланировать готовую партию':'Новое приготовление'} closeLabel="Закрыть форму приготовления" returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
 {close=><><form ref={formRef} className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names)} onSubmit={e=>{
  e.preventDefault();const form=e.currentTarget
  if(!recipe&&!selectedReady){validateRequiredFields(form,{names,focus:false});a.fail('Выберите рецепт.',form,document.getElementById(recipeControl)??undefined);return}
  if(blocked){a.fail(blocked,form,document.getElementById(recipeControl)??undefined);return}
  if(!a.validate(form,names))return
  if(repeat&&!repeatDays.length){a.fail('Выберите дни повторения.',form,document.getElementById(daysId)??undefined);return}
  if(repeat&&indefinite&&date<today){a.fail('Бессрочное повторение можно начать только сегодня или в будущем.',form,form.elements.namedItem('date') as HTMLElement);return}
  let firstSeriesDate:string|undefined
  if(repeat&&indefinite){
    try{for(let offset=0;offset<7;offset++){const day=addDays(date,offset);if(repeatDays.includes(weekday(day))){firstSeriesDate=day;break}}}
    catch{a.fail('Выберите корректную начальную дату повторения.',form,form.elements.namedItem('date') as HTMLElement);return}
    if(!firstSeriesDate){a.fail('Нет подходящих дат повторения.');return}
  }
  void a.run(async()=>{
    if(actualBatch){
      const input={id:requestId,date,cookServings:Number(cook),...(expiresOn?{expiresOn}:{})}
      const row=selectedReady&&ready.data?await readyStarterRecipes.recordCookingNow({template:selectedReady,normalized:ready.data.normalized},input):await planning.recordCookingNow({...input,recipe:recipe!})
      onSaved([row])
    }else if(repeat&&indefinite){
      const input={id:requestId,start:date,days:repeatDays,cookServings:Number(cook),eatServings:0,slot:slot.trim()||undefined}
      if(selectedReady&&ready.data)await readyStarterRecipes.createSeries({template:selectedReady,normalized:ready.data.normalized},input)
      else await planning.createCookingSeries({...input,recipe:recipe!})
      // The rule is already committed. The selected date is derived before saving.
      onSaved([],firstSeriesDate)
    }else{
      const input={id:requestId,date,cookServings:Number(cook),eatServings:0,slot:slot.trim()||undefined,...(repeat?{repeat:{end:repeatEnd,days:repeatDays}}:{})}
      const rows=selectedReady&&ready.data?await readyStarterRecipes.schedule({template:selectedReady,normalized:ready.data.normalized},input):await planning.scheduleCooking({...input,recipe:recipe!})
      onSaved(rows)
    }
  },actualBatch?'Готовая партия добавлена.':repeat&&indefinite?'Бессрочное повторение добавлено.':'Приготовление добавлено в календарь.',message=>{
    const field=/срок/i.test(message)&&actualBatch?'expiresOn':/повторени|подходящих дат/i.test(message)?'repeatEnd':/порци/i.test(message)?'cookServings':/дат/i.test(message)?'date':undefined
    const target=field?form.elements.namedItem(field):undefined
    if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
  })
 }}>
  {actualBatch&&<p className={styles.muted}>Подтвердите уже состоявшееся приготовление: ингредиенты по рецепту будут списаны из доступных запасов. Употребление записывается отдельно.</p>}
  {!options.length&&!ready.error&&<p>Выберите или создайте рецепт.</p>}
  <SearchSelect id={recipeControl} label="Рецепт" placeholder="Выберите рецепт" required options={options} value={recipeId} disabled={a.busy}
   error={recipeId&&!recipe&&!selectedReady?'Рецепт больше недоступен. Выберите другой рецепт.':undefined} onChange={id=>{const selected=list.find(r=>r.id===id);if(selected)choose(id,selected.servings);else{const starter=ready.data?.source.recipes.find(r=>'ready:'+r.slug===id);if(starter)choose(id,starter.baseServings)}}} onCreate={trigger=>{createTrigger.current=trigger;setCreating(true)}} createLabel="Создать рецепт"/>
  {blocked&&recipe&&<div className={styles.actions}><small>{blocked}</small><Button variant="text" onClick={event=>{createTrigger.current=event.currentTarget;setRefining(recipe)}}>Уточнить рецепт</Button></div>}
  {selectedCategory&&<Badge icon={recipeCategoryIcons[selectedCategory]}>{recipeCategoryLabels[selectedCategory]}</Badge>}
  {ready.error?<div className={styles.actions}><small>Готовые рецепты не загружены.</small><Button variant="text" icon="repeat" onClick={ready.retry}>Повторить</Button></div>:!ready.data?<small role="status">Загружаем готовые рецепты…</small>:null}
  {selectedReady&&<div><Badge>Готовый рецепт</Badge><small className={styles.muted}>Количество уже подготовлено. Оценочные меры и строки без точного количества указаны в рецепте; последние не учитываются в закупках.</small></div>}
  <div className={styles.grid}><FloatingLabel caption={<><RequiredText>Дата</RequiredText></>}><input name="date" required type="date" min={repeat&&indefinite?today:undefined} max={forBatch?initialDate:undefined} value={date} onChange={e=>setDate(e.target.value)}/></FloatingLabel>
   <FloatingLabel caption={<><RequiredText>Приготовить порций</RequiredText></>}><input name="cookServings" required type="number" min="0.001" step="0.001" value={cook} onChange={e=>{setCook(e.target.value);setCookEdited(true)}}/></FloatingLabel>
   {actualBatch?<FloatingLabel caption="Срок хранения"><input name="expiresOn" type="date" min={date} value={expiresOn} onChange={e=>setExpiresOn(e.target.value)}/></FloatingLabel>:<FloatingLabel caption={<>Приём пищи (необязательно)</>}><input value={slot} onChange={e=>setSlot(e.target.value)}/></FloatingLabel>}</div>
  {!forBatch&&!actualBatch&&<label className={styles.check}><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> Повторять как новое приготовление</label>}
  {repeat&&<fieldset><legend>Повторение</legend><label className={styles.check}><input type="checkbox" checked={indefinite} onChange={e=>setIndefinite(e.target.checked)}/> Без последней даты</label>{indefinite?<p className={styles.muted}>Каждую неделю до остановки серии. Прошлые неподтверждённые даты не создаются автоматически. Каждое приготовление отдельное.</p>:<FloatingLabel caption={<><RequiredText>Последняя дата</RequiredText></>}><input name="repeatEnd" type="date" min={date} max={isLocalDate(date)?addDays(date,30):undefined} required value={repeatEnd} onChange={e=>setRepeatEnd(e.target.value)}/></FloatingLabel>}<RequiredText>Дни повторения</RequiredText><div id={daysId} role="group" aria-label="Дни повторения" className={styles.weekdays}>{weekdays.map(d=><label key={d.id} className={styles.check}><input type="checkbox" checked={repeatDays.includes(d.id)} onChange={e=>setRepeatDays(old=>e.target.checked?[...old,d.id]:old.filter(x=>x!==d.id))}/>{d.label}</label>)}</div></fieldset>}
  {a.error&&<p className={styles.error}>{a.error}</p>}
  <div className={styles.actions}><Button icon="add" disabled={a.busy} type="submit">{actualBatch?'Подтвердить приготовление':'Добавить приготовление'}</Button><Button variant="text" disabled={a.busy} onClick={close}>Отмена</Button></div>
 </form>{refining&&<RecipeFormDialog initial={refining} returnFocusRef={createTrigger} onCancel={()=>setRefining(undefined)} onSaved={saved=>{setCreated(saved);if(!cookEdited)setCook(saved.servings===null?'':String(saved.servings));setRefining(undefined)}}/>}{creating&&<RecipeFormDialog returnFocusRef={createTrigger} onCancel={()=>setCreating(false)} onSaved={saved=>{setCreated(saved);choose(saved.id,saved.servings);setCreating(false)}}/>}</>}
 </EntityDialogShell>
}
