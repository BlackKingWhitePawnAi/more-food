import {starterFailureMessage} from '../../i18n/starterFailure'
import {displayedStarterRecipe} from '../../i18n/content/savedStarter'
import {useSavedStarterPresentations} from '../recipes/useSavedStarterPresentations'
import {planningFailureField} from '../../infrastructure/planning/failures'
import {createTranslator} from '../../i18n/translate'
import {useLocale} from '../../i18n/react'
import {ingredientPresentation} from '../../i18n/content/ingredients'
import {message as describeMessage,renderMessage} from '../../i18n/message'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useId,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {addDays,isLocalDate,weekday,type Weekday} from '../../domain/forecast'
import {recipes} from '../../infrastructure/recipes/repository'
import type {StoredRecipe} from '../../infrastructure/recipes/types'
import {planning} from '../../infrastructure/planning/repository'
import {catalogue} from '../../infrastructure/catalogue/repository'
import type {MealPlanRecord} from '../../infrastructure/planning/types'
import {recipeCategoryIcons} from '../../app/Icon'
import {Badge,Button} from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {RequiredText} from '../../ui/RequiredText'
import {clearFieldError,markFieldError,validateRequiredFields} from '../../ui/formValidation'
import {RecipeFormDialog} from '../recipes/Recipes'
import {useReadyStarterCatalog} from '../recipes/useReadyStarterCatalog'
import {readyStarterRecipes} from '../../infrastructure/recipe-templates/repository'
import {isRecipeCategory,recipeOperationBlock} from '../../domain/recipes'
import {useAction,useCurrentLocalDate,weekdays} from '../planning/common'
import styles from '../planning/Planning.module.css'
type FocusRef={readonly current:HTMLElement|null}
export function PlannedCookingDialog({initialDate,forBatch=false,actualBatch=false,returnFocusRef,onCancel,onSaved}:{
 initialDate:string;forBatch?:boolean;actualBatch?:boolean;returnFocusRef?:FocusRef;onCancel:()=>void;onSaved:(rows:MealPlanRecord[],firstSeriesDate?:string)=>void
}){
 const {t,locale}=useLocale()
 const legacyT=createTranslator('ru')
  const names={date:legacyT('directMeal.dateField'),cookServings:legacyT('planCooking.servingsField'),repeatEnd:legacyT('planCooking.repeatEndField')}
 const a=useAction(error=>starterFailureMessage(error)??describeMessage('notice.saveFailed')),liveList=useLiveQuery(()=>recipes.list(),[],[]),ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
 const ready=useReadyStarterCatalog()
 const starterPresentations=useSavedStarterPresentations(liveList)
 const today=useCurrentLocalDate(),[requestId]=useState(()=>crypto.randomUUID())
 const [indefinite,setIndefinite]=useState(false)
 const [created,setCreated]=useState<StoredRecipe>()
 const list=created&&!liveList.some(r=>r.id===created.id)?[...liveList,created]:liveList
 const [recipeId,setRecipeId]=useState(''),[date,setDate]=useState(initialDate),[cook,setCook]=useState('2'),[slot,setSlot]=useState(''),[repeat,setRepeat]=useState(false),[repeatEnd,setRepeatEnd]=useState(addDays(initialDate,6)),[repeatDays,setRepeatDays]=useState<Weekday[]>([1,2,3,4,5,6,7])
 const [cookEdited,setCookEdited]=useState(false),[expiresOn,setExpiresOn]=useState('')
 const [creating,setCreating]=useState(false),[refining,setRefining]=useState<StoredRecipe>(),createTrigger=useRef<HTMLButtonElement|null>(null),formRef=useRef<HTMLFormElement>(null)
 const recipeControl=useId(),daysId=useId(),recipe=list.find(r=>r.id===recipeId)
 const blocked=recipe?recipeOperationBlock(recipe):null
 const blockedMessage=blocked?(blocked.code==='servings'?describeMessage('recipeIntegration.blockServings'):blocked.code==='ingredients'?describeMessage('recipeIntegration.blockIngredients',{names:blocked.names.join(', ')}):describeMessage('recipeIntegration.blockInvalid')):null
 const selectedReady=ready.data?.source.recipes.find(r=>'ready:'+r.slug===recipeId)
 const selectedCategory=recipe?.category??(selectedReady&&isRecipeCategory(selectedReady.category)?selectedReady.category:undefined)
 const ingredientMap=new Map(ingredients.map(i=>[i.id,i]))
 const options=[...list.map(r=>({value:r.id,label:displayedStarterRecipe(r,starterPresentations.get(r),locale).title,keywords:[r.title,...(starterPresentations.get(r)?.searchFields??[]),...r.items.flatMap(item=>{const i=ingredientMap.get(item.ingredientId);return i?ingredientPresentation(i,locale).searchFields:[]}),...(r.category?[t(`recipe.category.${r.category}`)]:[]),t('planCooking.myRecipes')],group:r.category?t(`recipe.category.${r.category}`):t('planCooking.myRecipes')})),
  ...(ready.data?.source.recipes??[]).map(r=>({value:'ready:'+r.slug,label:r.name[locale],keywords:[r.name.ru,r.name.en,r.nativeName??'',...r.ingredients.flatMap(item=>[item.name.ru,item.name.en]),t('starter.title')],group:t('starter.title')}))]
 function choose(id:string,servings:number|null){
  const target=document.getElementById(recipeControl)
  if(target&&formRef.current)clearFieldError(formRef.current,target)
  if(id!==recipeId){setRecipeId(id);if(!cookEdited)setCook(servings===null?'':String(servings))}
 }
 return <EntityDialogShell testId="meal.cooking.dialog" title={actualBatch?t('readyStock.createTitle'):forBatch?t('planCooking.titleBatch'):t('planCooking.title')} closeLabel={t('planCooking.close')} returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
 {close=><><form ref={formRef} className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names)} onSubmit={e=>{
  e.preventDefault();const form=e.currentTarget
  if(!recipe&&!selectedReady){validateRequiredFields(form,{names,focus:false});a.fail(describeMessage('planCooking.recipeRequired'),form,document.getElementById(recipeControl)??undefined);return}
  if(blocked){a.fail(blockedMessage??describeMessage('recipeIntegration.blockInvalid'),form,document.getElementById(recipeControl)??undefined);return}
  if(!a.validate(form,names))return
  if(repeat&&!repeatDays.length){a.fail(describeMessage('planCooking.daysRequired'),form,document.getElementById(daysId)??undefined);return}
  if(repeat&&indefinite&&date<today){a.fail(describeMessage('planCooking.indefiniteDate'),form,form.elements.namedItem('date') as HTMLElement);return}
  let firstSeriesDate:string|undefined
  if(repeat&&indefinite){
    try{for(let offset=0;offset<7;offset++){const day=addDays(date,offset);if(repeatDays.includes(weekday(day))){firstSeriesDate=day;break}}}
    catch{a.fail(describeMessage('planCooking.invalidStart'),form,form.elements.namedItem('date') as HTMLElement);return}
    if(!firstSeriesDate){a.fail(describeMessage('planCooking.noMatchingDates'));return}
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
  },actualBatch?describeMessage('readyStock.created'):repeat&&indefinite?describeMessage('planCooking.seriesSaved'):describeMessage('planCooking.saved'),(message,error,legacyText,description)=>{
    const reason=planningFailureField(error),source=legacyText??message
    const field=actualBatch&&/срок/i.test(source)?'expiresOn':reason==='repeat'||/повторени|подходящих дат/i.test(source)?'repeatEnd':reason==='servings'||/порци/i.test(source)?'cookServings':reason==='date'||/дат/i.test(source)?'date':undefined
    const target=field?form.elements.namedItem(field):undefined
    if(target instanceof HTMLElement){markFieldError(form,target,description??message);return true}
  })
 }}>
  {!options.length&&!ready.error&&<p>{t('planCooking.chooseOrCreate')}</p>}
  <SearchSelect testId="meal.cooking.recipe" id={recipeControl} label={t('planCooking.recipe')} placeholder={t('planCooking.chooseRecipe')} required options={options} value={recipeId} disabled={a.busy}
   error={recipeId&&!recipe&&!selectedReady?t('planCooking.recipeGone'):undefined} onChange={id=>{const selected=list.find(r=>r.id===id);if(selected)choose(id,selected.servings);else{const starter=ready.data?.source.recipes.find(r=>'ready:'+r.slug===id);if(starter)choose(id,starter.baseServings)}}} onCreate={trigger=>{createTrigger.current=trigger;setCreating(true)}} createLabel={t('planCooking.createRecipe')} createTestId="meal.cooking.createRecipe"/>
  {blocked&&recipe&&<div className={styles.actions}><small>{renderMessage(t,blockedMessage??describeMessage('recipeIntegration.blockInvalid'))}</small><Button data-testid="mealPlan.plannedCookingDialog.refineRecipe" variant="text" onClick={event=>{createTrigger.current=event.currentTarget;setRefining(recipe)}}>{t('meal.refineRecipe')}</Button></div>}
  {selectedCategory&&<Badge icon={recipeCategoryIcons[selectedCategory]}>{t(`recipe.category.${selectedCategory}`)}</Badge>}
  {ready.error?<div className={styles.actions}><small>{t('planCooking.starterFailed')}</small><Button data-testid="mealPlan.plannedCookingDialog.retry" variant="text" icon="repeat" onClick={ready.retry}>{t('planCooking.retry')}</Button></div>:!ready.data?<small role="status">{t('planCooking.loading')}</small>:null}
  {selectedReady&&<div><Badge>{t('planCooking.starter')}</Badge><small className={styles.muted}>{t('planCooking.starterQuantity')}</small></div>}
  <div className={styles.grid}><FloatingLabel caption={<><RequiredText>{t('directMeal.date')}</RequiredText></>}><input data-testid="meal.cooking.date" name="date" required type="date" min={repeat&&indefinite?today:undefined} max={forBatch?initialDate:undefined} value={date} onChange={e=>setDate(e.target.value)}/></FloatingLabel>
   <FloatingLabel caption={<><RequiredText>{t('planCooking.servings')}</RequiredText></>}><input data-testid="meal.cooking.servings" name="cookServings" required type="number" min="0.001" step="0.001" value={cook} onChange={e=>{setCook(e.target.value);setCookEdited(true)}}/></FloatingLabel>
   {actualBatch?<FloatingLabel caption={t('readyStock.expiry')}><input data-testid="meal.cooking.expiry" name="expiresOn" type="date" min={date} value={expiresOn} onChange={e=>setExpiresOn(e.target.value)}/></FloatingLabel>:<FloatingLabel caption={<>{t('directMeal.slot')}</>}><input data-testid="mealPlan.plannedCookingDialog.slot" value={slot} onChange={e=>setSlot(e.target.value)}/></FloatingLabel>}</div>
  {!forBatch&&!actualBatch&&<label className={styles.check}><input data-testid="mealPlan.plannedCookingDialog.repeat" type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> {t('planCooking.repeat')}</label>}
  {repeat&&<fieldset><legend>{t('planCooking.repeatLegend')}</legend><label className={styles.check}><input data-testid="mealPlan.plannedCookingDialog.noLastDate" type="checkbox" checked={indefinite} onChange={e=>setIndefinite(e.target.checked)}/> {t('meal.noLastDate')}</label>{indefinite?<p className={styles.muted}>{t('planCooking.indefiniteHelp')}</p>:<FloatingLabel caption={<><RequiredText>{t('planCooking.repeatEnd')}</RequiredText></>}><input data-testid="mealPlan.plannedCookingDialog.repeatEnd" name="repeatEnd" type="date" min={date} max={isLocalDate(date)?addDays(date,30):undefined} required value={repeatEnd} onChange={e=>setRepeatEnd(e.target.value)}/></FloatingLabel>}<RequiredText>{t('planCooking.days')}</RequiredText><div id={daysId} role="group" aria-label={t('planCooking.days')} className={styles.weekdays}>{weekdays.map(d=><label key={d.id} className={styles.check}><input data-testid="meal.cooking.repeatWeekday" data-inspector-variant={String(d.id)} type="checkbox" checked={repeatDays.includes(d.id)} onChange={e=>setRepeatDays(old=>e.target.checked?[...old,d.id]:old.filter(x=>x!==d.id))}/>{t(`planCooking.weekday.${d.id}`)}</label>)}</div></fieldset>}
  {a.error&&<p className={styles.error}>{a.error}</p>}
  {actualBatch&&<small className={styles.muted}>{t('readyStock.createHelp')}</small>}
  <div className={styles.actions}><Button data-testid="mealPlan.plannedCookingDialog.add" icon="add" disabled={a.busy} type="submit">{actualBatch?t('readyStock.confirmCook'):t('planCooking.add')}</Button><Button data-testid="mealPlan.plannedCookingDialog.cancel" variant="text" disabled={a.busy} onClick={close}>{t('common.cancel')}</Button></div>
 </form>{refining&&<RecipeFormDialog initial={refining} returnFocusRef={createTrigger} onCancel={()=>setRefining(undefined)} onSaved={saved=>{setCreated(saved);if(!cookEdited)setCook(saved.servings===null?'':String(saved.servings));setRefining(undefined)}}/>}{creating&&<RecipeFormDialog returnFocusRef={createTrigger} onCancel={()=>setCreating(false)} onSaved={saved=>{setCreated(saved);choose(saved.id,saved.servings);setCreating(false)}}/>}</>}
 </EntityDialogShell>
}
