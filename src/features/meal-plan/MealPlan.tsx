import {DAYPART_LABELS,groupDayConsumption} from '../../domain/nutrition/dayparts'
import {nutritionTargetsForDate} from '../../domain/nutrition/targets'
import {consumptionPast} from '../planning/consumptionLabels'
import {mealConsumptionUnit,mealCardMetadata} from './mealSummary'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { ShareDialog,type ShareTarget } from '../sharing/ShareDialog'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import type { CookedBatchRecord } from '../../infrastructure/planning/types'
import {useQuestion} from '../../ui/QuestionDialog'
import { RequiredText } from '../../ui/RequiredText'
import { markFieldError } from '../../ui/formValidation'
import { useRef,useState, type MouseEvent } from 'react'
import {useInlineOperation,useOperationVisibility} from '../../app/operations'
import {useNotify} from '../../ui/notify'
import type {Ingredient} from '../../domain/catalogue/types'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import {StockReceiptDialog} from '../planning/StockReceiptDialog'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import { useLiveQuery } from 'dexie-react-hooks'
import { directReservations, isLocalDate,isVoidedConsumption } from '../../domain/forecast'
import {matchesCookingOccurrence} from '../../domain/recurrence'
import { calculateConsumption, type NutritionTotals } from '../../domain/nutrition'
import {ActualNutritionCorrectionAction} from '../planning/ActualNutritionCorrection'
import { planning } from '../../infrastructure/planning/repository'
import { catalogue } from '../../infrastructure/catalogue/repository'
import type { MealPlanRecord } from '../../infrastructure/planning/types'
import { displayDate, fmt, useAction, useCurrentLocalDate, weekdays } from '../planning/common'
import styles from '../planning/Planning.module.css'
import {ActionMenu} from '../../ui/ActionMenu'
import { Badge, Button, Card, ExpansionItem, IconButton } from '../../ui/components'
import { Icon, recipeCategoryIcons } from '../../app/Icon'
import { recipeCategoryLabels, type RecipeCategory } from '../../domain/recipes'
import { UnallocatedIngredients, CookingStockReceipts, GenericCookedSummary } from './CookingStock'
import { PlannedCookingDialog } from './PlannedCookingDialog'
import { PlannedEatingDialog,type EatingSource } from './PlannedEatingDialog'
import { fullCalendarDate, shiftDay } from '../planning/calendar'
import {actualNutritionForDay} from '../../domain/nutrition/dayProgress'
import {ReadyFoodCarousel} from './ReadyFoodCarousel'
import {ExpiredBatchActions} from './ExpiredBatchActions'
import {BatchExpiryField} from './BatchExpiryField'
import {DayRationDashboard} from './DayRationDashboard'
const mealNames={date:'дату',cookServings:'число порций приготовления',eatServings:'число съедаемых порций',repeatEnd:'последнюю дату повторения',batchId:'партию',eatDate:'дату употребления',eatCount:'число порций',copyDate:'дату копии',moveDate:'новую дату',batchExpiry:'срок хранения'}
function mealFieldError(form:HTMLFormElement,message:string,name:string){
  const target=form.elements.namedItem(name)
  if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
  return false
}
const labelStatus=(m:MealPlanRecord,today:string)=>isVoidedConsumption(m)&&m.cookServings===0?'Отменено':m.status==='skipped'?'Пропущено':m.status==='cooked'?(m.cookServings>0?'Приготовлено':consumptionPast(mealConsumptionUnit(m))):m.date<today?'Просрочено':'Запланировано'
function MealStatus({meal,today}:{meal:MealPlanRecord;today:string}){
  const overdue=meal.status==='planned'&&meal.date<today
  return <Badge tone={isVoidedConsumption(meal)&&meal.cookServings===0?'neutral':meal.status==='cooked'?'success':overdue?'info':'neutral'} icon={isVoidedConsumption(meal)&&meal.cookServings===0?'close':meal.status==='cooked'?'check':overdue?'error':meal.status==='skipped'?'close':'meal-plan'}>{labelStatus(meal,today)}</Badge>
}
function MealCardHeader({meal,today,onUndo,busy}:{meal:MealPlanRecord;today:string;onUndo?:()=>void;busy?:boolean}){
  const category=meal.snapshot.category
  const icon=meal.scannedConsumption||meal.directProduct||meal.fromOutsideStock?'products':category?recipeCategoryIcons[category]:meal.snapshot.restaurant?'lunch':'recipes'
  return <>
    <div className={styles.historyCardHeader}>
      <strong className={styles.itemTitle}>{meal.snapshot.title}</strong>{onUndo?<div className={styles.historyStatusActions}><MealStatus meal={meal} today={today}/><IconButton density="card" icon="undo" label={meal.consumptionGroup?'Отменить группу':'Отменить запись'} disabled={busy} onClick={onUndo}/></div>:<MealStatus meal={meal} today={today}/>}
    </div>
    <small className={styles.historyCardMetadata} data-testid="meal-card-metadata"><Icon name={icon} size={20}/><span>{mealCardMetadata(meal)}</span></small>
    {meal.recurrence&&<small className={styles.muted}>Еженедельное повторение</small>}
    {meal.status==='cooked'&&meal.actualDate&&meal.actualDate!==meal.date&&<small className={styles.muted}>По плану: {displayDate(meal.date)} · факт: {displayDate(meal.actualDate)}</small>}
  </>
}
function RecipeCategoryBadge({category}:{category?:RecipeCategory}){
  return category?<div className={styles.categoryRow}><Badge icon={recipeCategoryIcons[category]}>{recipeCategoryLabels[category]}</Badge></div>:null
}
function EventSource({source,selected}:{source:MealPlanRecord|undefined;selected:string}){
  if(!source)return <p className={styles.error}>Исходное событие больше не найдено. Закройте форму и выберите событие заново.</p>
  return <div className={styles.panel} data-testid="event-source"><strong>{source.snapshot.title}</strong><RecipeCategoryBadge category={source.snapshot.category}/><small>Исходная плановая дата: {fullCalendarDate(source.date)}</small>
    {source.date!==selected&&<p className={styles.muted}>В календаре выбран другой день. Форма продолжает редактировать указанное исходное событие.</p>}
    {source.status!=='planned'&&<p className={styles.error}>Исходное событие больше не запланировано. Закройте форму и выберите другое событие.</p>}
  </div>
}
function totalsText(t: NutritionTotals){return ([['kcal','ккал'],['proteinG','Б'],['fatG','Ж'],['carbsG','У']] as const).map(([k,label])=>`${label}: ${t[k].status==='unknown'?'—':fmt(t[k].known)+(t[k].status==='partial'?' + ?':'')+(t[k].estimated?' ≈':'')}`).join(' · ')}
function totals(meals:MealPlanRecord[]){const result=calculateConsumption(meals.map(m=>({perServing:m.snapshot.perServing,consumedServings:isVoidedConsumption(m)||m.status==='planned'&&m.cookServings>0?0:m.eatServings})));return result.ok?totalsText(result.value):'Неполный расчёт'}
export function MealPlan({selectedDate,onSelectedDateChange,onOpenNutritionSettings}:{selectedDate?:string;onSelectedDateChange?:(day:string)=>void;onOpenNutritionSettings?:(event:MouseEvent<HTMLButtonElement>)=>void}={}){
  const sectionVisible=useOperationVisibility()
  const today=useCurrentLocalDate(),[localSelected,setLocalSelected]=useState(today)
  const selected=selectedDate??localSelected,setSelected=onSelectedDateChange??setLocalSelected
  const [moveId,setMoveId]=useState(''),[moveDate,setMoveDate]=useState(today),[copyId,setCopyId]=useState(''),[copyDate,setCopyDate]=useState(today),[expiryDrafts,setExpiryDrafts]=useState<Record<string,string>>({})
  const [composer,setComposer]=useState<'cook'|'eat'|'planEat'|null>(null),composerTrigger=useRef<HTMLButtonElement|null>(null),editTrigger=useRef<HTMLButtonElement|null>(null)
  const ask=useQuestion()
  const [eatSource,setEatSource]=useState<EatingSource>('batch'),[eatingDate,setEatingDate]=useState(today)
  const notify=useNotify()
  const [shareTarget,setShareTarget]=useState<ShareTarget>(),shareTrigger=useRef<HTMLButtonElement|null>(null)
  const [receipt,setReceipt]=useState<{productId:string;quantity:number}>(),receiptTrigger=useRef<HTMLButtonElement|null>(null)
  const [productCreate,setProductCreate]=useState<{mealId:string;ingredient:Ingredient}>(),productTrigger=useRef<HTMLButtonElement|null>(null)
  const [draftRows,setDraftRows]=useState<Record<string,MealPlanRecord>>({})
  const [stopBusy,setStopBusy]=useState(false),stopLock=useRef(false)

  const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),products=useLiveQuery(()=>catalogue.products(),[],[]),calendarRows=useLiveQuery(()=>planning.calendarMeals(selected,selected),[selected,today]),stock=useLiveQuery(()=>planning.stock(),[],[]),a=useAction()
  const settings=useLiveQuery(()=>planning.settings(),[])
  const {meals:persistedMeals,batches}=useLiveQuery(()=>planning.readyFoodState(),[],{meals:[],batches:[]}),operations=useLiveQuery(()=>planning.operations(),[])
  const series=useLiveQuery(()=>planning.cookingSeries(),[],[])
  // Open drafts keep their source when day navigation moves beyond its
  // projection window. Authoritative persisted rows override cached ones;
  // stopped/missed rule occurrences are not recreated by remembered drafts.
  const meals=[...(calendarRows??[]),...Object.values(draftRows).filter(row=>{
    const rule=series.find(item=>item.id===row.recurrence?.seriesId)
    return (row.id===copyId||row.id===moveId||productCreate?.mealId===row.id||Boolean(expiryDrafts[row.id]))&&!calendarRows?.some(item=>item.id===row.id)&&Boolean(rule&&row.recurrence&&row.date>=today&&matchesCookingOccurrence(rule,row.recurrence.originalDate))
  })]
  const remember=(row:MealPlanRecord)=>{if(row.recurrence)setDraftRows(previous=>({...previous,[row.id]:row}))}
  async function stopSeries(id:string){
    if(stopLock.current)return
    // Stopping may invalidate projected rows; do not silently discard an
    // open or minimized edit for one of those same occurrences.
    const affectedDraft=meals.some(row=>row.recurrence?.seriesId===id&&row.status==='planned'&&(
      row.id===copyId||row.id===moveId||productCreate?.mealId===row.id||expiryIds.includes(row.id)
    ))
    if(affectedDraft){notify('Сначала завершите или отмените черновики событий этой серии.','info');return}
    stopLock.current=true;setStopBusy(true)
    try{
      const preview=await planning.previewDisableCookingSeries(id)
      if(!await ask({title:'Остановить бессрочное повторение?',message:'С '+displayDate(preview.disabledFrom)+' будущие даты больше не появятся. Пропустить сохранённых будущих событий: '+preview.cancelIds.length+'. Сохранить перенесённые или связанные события: '+preview.retainedIds.length+'. История останется.',confirmLabel:'Остановить повторение'}))return
      await a.run(()=>planning.disableCookingSeries(id,preview),'Повторение остановлено.')
    }catch(error){notify(error instanceof Error?error.message:'Не удалось проверить серию.','error')}
    finally{stopLock.current=false;setStopBusy(false)}
  }
  const {claims,held}=directReservations(stock,persistedMeals)
  const shortDirect=new Set(claims.filter(({meal,covered})=>covered<meal.directProduct.quantity).map(({meal})=>meal.id))
  const overdue=meals.filter(m=>m.status==='planned'&&m.date<today)
  const entries=meals.filter(m=>m.date===selected||m.status==='cooked'&&(m.actualDate??m.date)===selected)
  // A projection may temporarily be undefined while the selected date loads.
  // Do not render empty-day zero in place of the not-yet-read fact records.
  const dayActual=calendarRows===undefined?undefined:actualNutritionForDay(calendarRows,selected)
  const activeEntries=entries.filter(m=>m.status!=='skipped'),skippedEntries=entries.filter(m=>m.status==='skipped')
  const {other:otherEntries,groups:consumptionGroups}=groupDayConsumption(activeEntries,selected)
  const copySource=meals.find(m=>m.id===copyId),moveSource=meals.find(m=>m.id===moveId)
  function openBatchShare(batch:CookedBatchRecord,trigger:HTMLButtonElement,portions=1){
    const candidates=batches.some(row=>row.id===batch.id)?batches:[...batches,batch]
    const lots=candidates.filter(row=>row.id===batch.id||row.recipeId===batch.recipeId&&freeCookedServings(row,persistedMeals)>=1&&row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today))
      .sort((a,b)=>(a.expiresOn??'9999-12-31').localeCompare(b.expiresOn??'9999-12-31')||a.cookedDate.localeCompare(b.cookedDate)||a.id.localeCompare(b.id))
      .map(row=>({id:row.id,label:'Партия от '+displayDate(row.cookedDate),max:row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today)?Math.floor(freeCookedServings(row,persistedMeals)):0,expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'cooked_batch',title:batch.snapshot.title,lots,selectedId:batch.id,initialPortions:portions})
  }
  function openGroupShare(selection:readonly {batchId:string;portions:number}[],trigger:HTMLButtonElement){
    const lots=selection.map(({batchId})=>{
      const row=batches.find(batch=>batch.id===batchId)
      return {id:batchId,label:row?row.snapshot.title+' · '+displayDate(row.cookedDate):'Партия недоступна',max:row&&row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today)?Math.floor(freeCookedServings(row,persistedMeals)):0,expiresOn:row?.expiresOn}
    })
    if(!lots.length)return
    shareTrigger.current=trigger
    setShareTarget({kind:'cooked_batch',title:'Выбранные готовые блюда',lots,selectedId:lots[0]!.id,initialGroupPortions:Object.fromEntries(selection.map(row=>[row.batchId,row.portions]))})
  }
  function chooseDate(day:string){
    if(!isLocalDate(day))return
    setSelected(day)
    // A selected-day change never changes an open form's explicit date or draft.
  }
  function openComposer(kind:'cook'|'eat'|'planEat',trigger:HTMLButtonElement){
    if(composer){notify('Продолжите открытый черновик через незавершённые операции.','info');return}
    composerTrigger.current=trigger;if(kind!=='cook')setEatingDate(selected);setComposer(kind)
  }
  function openReceipt(productId:string,quantity:number,trigger:HTMLButtonElement){
    if(receipt){notify('Продолжите черновик запаса через незавершённые операции.','info');return}
    receiptTrigger.current=trigger;setReceipt({productId,quantity})
  }
  function openProduct(mealId:string,ingredient:Ingredient,trigger:HTMLButtonElement){
    if(productCreate){notify('Продолжите черновик товара через незавершённые операции.','info');return}
    productTrigger.current=trigger;setProductCreate({mealId,ingredient})
  }
  async function assign(mealId:string,ingredientId:string,productId:string){
    await a.run(()=>planning.assignProduct({mealId,ingredientId,productId}),'Товар выбран для приготовления. КБЖУ не изменены.')
  }
  function openEdit(kind:'copy'|'move',meal:MealPlanRecord,trigger:HTMLButtonElement){
    if(copyId||moveId){notify('Продолжите открытый черновик события через незавершённые операции.','info');return}
    editTrigger.current=trigger;remember(meal)
    if(kind==='copy'){setCopyId(meal.id);setCopyDate(shiftDay(meal.date,1))}
    else {setMoveId(meal.id);setMoveDate(meal.date)}
  }

  // Expiry values live in state even when a different day is selected. Never
  // discard an unsaved change by a section gesture.
  const expiryIds=Object.entries(expiryDrafts).filter(([id,value])=>{
    return Boolean(value&&meals.some(item=>item.id===id&&item.status==='planned'))
  }).map(([id])=>id)
  const expiryOperation=useInlineOperation({enabled:expiryIds.length>0,label:'Срок хранения',dirty:true,onCancel:()=>setExpiryDrafts({}),onResume:()=>{
    const id=expiryIds[0],meal=meals.find(m=>m.id===id&&m.status==='planned')
    if(meal)setSelected(meal.date)
    requestAnimationFrame(()=>document.getElementById('meal-expiry-'+id)?.focus())
  },status:'draft'})
  const expiryGroupSuspended=expiryIds.length>0&&!expiryOperation.visible
  const suspendedExpiry=(id:string)=>expiryGroupSuspended&&expiryIds.includes(id)
  const renderMeal=(m:MealPlanRecord)=><li key={m.id} className={`${styles.historyCard} ${m.status==='planned'?styles.plannedCard:''}`}><MealCardHeader meal={m} today={today} busy={a.busy} onUndo={m.eatServings>0&&m.status==='cooked'&&!isVoidedConsumption(m)?async()=>{if(await ask({title:m.consumptionGroup?'Отменить всю группу употребления?':'Отменить запись в дневнике?',message:m.consumptionGroup?'Все записи этой группы останутся в истории, а порции будут возвращены вместе.':'Запись останется в истории, КБЖУ не будут учтены.',confirmLabel:'Подтвердить отмену'}))void a.run(()=>planning.voidConsumption(m.id),'Употребление отменено.')}:undefined}/><ActualNutritionCorrectionAction meal={m} disabled={a.busy}/>{m.status==='planned'&&m.directProduct&&(shortDirect.has(m.id)||stock.some(lot=>lot.id===m.directProduct!.lotId&&Boolean(lot.expiresOn&&lot.expiresOn<today)))&&<p role="status" className={styles.error}>Запас недоступен или просрочен. Проверьте количество и дату.</p>}{m.status==='planned'&&m.cookServings===0&&!m.directProduct&&batches.some(b=>b.id===m.batchId&&b.expiresOn&&b.expiresOn<m.date)&&<p role="status" className={styles.error}>На плановую дату партия просрочена. Перенесите или пропустите употребление.</p>}{m.status==='planned'&&m.cookServings>0&&<FloatingLabel caption={<>Срок хранения после приготовления</>}><input id={'meal-expiry-'+m.id} aria-label={`Годен до для ${m.snapshot.title} ${displayDate(m.date)}`} type="date" min={today} disabled={expiryGroupSuspended} aria-describedby={expiryGroupSuspended?'expiry-group-suspended':undefined} value={suspendedExpiry(m.id)?'':expiryDrafts[m.id]??''} onChange={e=>{const row=e.currentTarget.closest('li');if(row)a.refresh(row,e.currentTarget);remember(m);setExpiryDrafts(old=>({...old,[m.id]:e.target.value}))}}/></FloatingLabel>}{m.status==='planned'&&m.cookServings>0&&<UnallocatedIngredients meal={m} ingredients={ingredients} products={products} stock={stock} held={held} today={today} busy={a.busy} onCreate={(ingredient,trigger)=>openProduct(m.id,ingredient,trigger)} onAssign={(ingredientId,productId)=>assign(m.id,ingredientId,productId)}/>}{m.status==='planned'&&m.cookServings>0&&<CookingStockReceipts meal={m} ingredients={ingredients} products={products} stock={stock} held={held} today={today} busy={a.busy} onReceipt={openReceipt}/>}{m.status==='cooked'&&m.cookServings>0&&m.snapshot.items.some(i=>!i.productId)&&operations!==undefined&&<GenericCookedSummary meal={m} ingredients={ingredients} operations={operations}/>}{m.status==='planned'&&<div className={styles.plannedActions} data-testid="planned-meal-actions"><Button className={styles.compactButton} icon="check" type="button" disabled={a.busy||suspendedExpiry(m.id)} onClick={event=>{
      const row=event.currentTarget.closest('li'),expiry=row?.querySelector<HTMLInputElement>('input[type=date]')
      if(row&&expiry&&!expiry.validity.valid){a.fail('Срок хранения не может быть раньше приготовления.',row,expiry);return}
      void a.run(()=>planning.markCooked(m.id,today,m.cookServings?expiryDrafts[m.id]||undefined:undefined,m.cookServings>0),m.cookServings?(m.snapshot.items.some(i=>!i.productId)?'Приготовление подтверждено.':'Приготовление подтверждено; сырьё списано.'):m.directProduct?'Товар списан из запасов.':'Употребление подтверждено.',undefined,m.cookServings===0?m.id:undefined)
    }}>{m.cookServings?'Приготовлено':consumptionPast(mealConsumptionUnit(m))}</Button><ActionMenu label="Действия события" cardTrigger actions={[
      {label:'Пропустить',icon:'close',disabled:a.busy||suspendedExpiry(m.id),onSelect:()=>void a.run(()=>planning.skipMeal(m.id),'Событие пропущено.')},
      {label:'Перенести',icon:'meal-plan',onSelect:trigger=>openEdit('move',m,trigger)},
      {label:'Копировать',icon:'repeat',onSelect:trigger=>openEdit('copy',m,trigger)}
    ]}/></div>}
</li>
  return <section className={styles.screen} aria-label="Календарь рациона" aria-busy={a.busy} data-no-swipe={expiryIds.length>0&&expiryOperation.visible||a.busy||undefined}>
    <DayRationDashboard selected={selected} today={today} totals={dayActual} targets={nutritionTargetsForDate(settings?.nutritionGoals,selected)} loading={calendarRows===undefined||settings===undefined} settingsReady={settings!==undefined} onChange={chooseDate} onOpenSettings={onOpenNutritionSettings}/>
    {overdue.length>0&&<Badge tone="info" icon="error">Прошло без подтверждения: {fmt(overdue.length)}</Badge>}
    <div className={styles.composerActions} data-testid="meal-composer-actions">
      <Button icon="add" variant={composer==='cook'?'tonal':'primary'} data-testid="tour-plan-cook" aria-label="Запланировать приготовление" aria-expanded={composer==='cook'} onClick={event=>openComposer('cook',event.currentTarget)}>Готовить</Button>
      <Button icon={selected>today?'meal-plan':'recipes'} variant="secondary" data-testid="tour-plan-eat"
        aria-label={selected>today?'Запланировать съесть':'Добавить употребление'} aria-expanded={composer==='eat'||composer==='planEat'}
        onClick={event=>openComposer(selected>today?'planEat':'eat',event.currentTarget)}><span className={styles.composerDateLabel}><span>{selected>today?'Запланировать':'Съесть'}</span></span></Button>
    </div>
    <ReadyFoodCarousel batches={batches} meals={persistedMeals} today={today} active={sectionVisible&&selected===today} onEaten={()=>setSelected(today)} onShare={openBatchShare} onGroupShare={openGroupShare} shareBlocked={Boolean(shareTarget)||a.busy}/>

    {shareTarget&&<ShareDialog target={shareTarget} returnFocusRef={shareTrigger} onDone={()=>setShareTarget(undefined)}/>}
    {series.length>0&&<Card className={styles.card} aria-label="Серии приготовлений"><ExpansionItem heading={<>Еженедельные повторения · активных: {series.filter(rule=>!rule.disabledFrom).length}</>}>
      <ul className={styles.list}>{series.map(rule=><li key={rule.id}><div className={styles.headerRow}><strong>{rule.snapshot.title}</strong><Badge tone={rule.disabledFrom?'neutral':'info'}>{rule.disabledFrom?'Остановлено':'Без последней даты'}</Badge></div>
        <small>С {displayDate(rule.start)} · {weekdays.filter(day=>rule.weekdays.includes(day.id)).map(day=>day.label).join(', ')} · готовить {fmt(rule.cookServings)} порц.</small>
        {rule.disabledFrom?<small>Остановлено с {displayDate(rule.disabledFrom)}. История сохраняется.</small>:<Button variant="text" icon="close" disabled={a.busy||stopBusy} onClick={()=>void stopSeries(rule.id)}>Остановить повторение</Button>}
      </li>)}</ul>
    </ExpansionItem></Card>}
    {composer==='cook'&&<PlannedCookingDialog initialDate={selected} returnFocusRef={composerTrigger} onCancel={()=>setComposer(null)} onSaved={(rows,firstSeriesDate)=>{setComposer(null);const day=firstSeriesDate??rows[0]?.date;if(day)setSelected(day)}}/>}
    {(composer==='eat'||composer==='planEat')&&<PlannedEatingDialog key={composer} actual={composer==='eat'} initialDate={eatingDate} selectedDate={selected} onSwitchPlan={()=>setComposer('planEat')} source={eatSource} onSource={setEatSource} returnFocusRef={composerTrigger} onCancel={()=>setComposer(null)} onSaved={day=>{setComposer(null);setSelected(day)}}/>}

    {a.error&&<p className={styles.error}>{a.error}</p>}
    {expiryIds.length>0&&expiryOperation.visible&&expiryOperation.managed&&<div className={styles.actions}><small>Срок хранения изменён</small><Button variant="text" onClick={expiryOperation.minimize} disabled={a.busy}>Свернуть срок хранения</Button></div>}
    {expiryGroupSuspended&&<p className={styles.muted} id="expiry-group-suspended">Продолжите свёрнутый черновик срока хранения в списке операций, чтобы изменить даты.</p>}
    {receipt&&<StockReceiptDialog initialKind="home" initialProductId={receipt.productId} fixedProduct hintQuantity={receipt.quantity} returnFocusRef={receiptTrigger} onCancel={()=>setReceipt(undefined)} onSaved={()=>setReceipt(undefined)}/>}
    {productCreate&&<ProductFormDialog portal title="Создать товар для приготовления" returnFocusRef={productTrigger} initialIngredientId={productCreate.ingredient.id} initialName={productCreate.ingredient.name} ingredients={[productCreate.ingredient]} allowIngredientCreate={false} lookupLocal={code=>catalogue.findByBarcode(code)} cancel={()=>setProductCreate(undefined)}
      save={async(draft,photo)=>{
        if(draft.ingredientId!==productCreate.ingredient.id)throw new Error('Выберите ингредиент этого приготовления.')
        const saved=await catalogue.saveProduct(draft,photo),mealId=productCreate.mealId,ingredientId=productCreate.ingredient.id
        setProductCreate(undefined);notify('Товар создан.','success')
        await assign(mealId,ingredientId,saved.id)
        requestAnimationFrame(()=>document.getElementById('meal-receipt-'+mealId+'-'+saved.id)?.focus({preventScroll:true}))
      }}/>}

    <Card className={`${styles.card} ${styles.day} ${selected===today?styles.today:''}`} aria-label="Блюда выбранной даты">
      <div className={styles.headerRow}><h3>{fullCalendarDate(selected)}</h3>{selected===today&&<Badge tone="success">Сегодня</Badge>}</div>
      <small>Факт: {dayActual?totalsText(dayActual):'—'}</small>{activeEntries.length===0?<p className={styles.emptyState}>{skippedEntries.length?'Все события этого дня пропущены.':'Нет блюд на выбранную дату. Добавьте приготовление или употребление кнопками выше.'}</p>:<><small>План: {totals(activeEntries.filter(m=>m.status==='planned'))}</small>{otherEntries.length>0&&<>{consumptionGroups.length>0&&<h4 className={styles.daypartHeading}>Другие события</h4>}<ul className={styles.list}>{otherEntries.map(renderMeal)}</ul></>}
      {consumptionGroups.map(({part,items})=><section className={styles.daypartGroup} key={part} aria-labelledby={'daypart-'+part} data-testid={'daypart-'+part}><h4 id={'daypart-'+part} className={styles.daypartHeading}>{DAYPART_LABELS[part]}</h4><ul className={styles.list}>{items.map(renderMeal)}</ul></section>)}</>}
      {skippedEntries.length>0&&<ExpansionItem key={selected} className={styles.skippedDetails} heading={<><span>Пропущенные ({skippedEntries.length})</span><span className={styles.skippedShow}>Показать пропущенные</span><span className={styles.skippedHide}>Скрыть пропущенные</span></>}>
        <ul className={styles.skippedList} aria-label="Пропущенные события">{skippedEntries.map(m=><li key={m.id} className={styles.historyCard}>
          <MealCardHeader meal={m} today={today}/>
        </li>)}</ul>
      </ExpansionItem>}
    </Card>
    {copyId&&<EntityDialogShell title="Копировать событие" returnFocusRef={editTrigger} onCancel={()=>setCopyId('')} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.screen} id="calendar-event-edit" aria-label="Копировать событие" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(copySource?.status!=='planned')return;void a.run(async()=>{await planning.copyMeal({sourceId:copyId,id:crypto.randomUUID(),date:copyDate,cookOnly:true});setCopyId('');setSelected(copyDate)},'Копия добавлена в календарь.',message=>{if(/дата|порци|партия/i.test(message))return mealFieldError(form,message,'copyDate')})}}><EventSource source={copySource} selected={selected}/><p className={styles.muted}>{copySource?.restaurant?'Копия ресторанного употребления не влияет на запасы.':copySource?.directProduct?'Копия резервирует указанное количество той же партии товара.':'Состав блюда не меняется. Копия приготовления создаст отдельную готовку, а копия готовой порции использует дополнительные порции той же партии.'}</p><FloatingLabel caption={<><RequiredText>Дата копии</RequiredText></>}><input name="copyDate" required type="date" value={copyDate} onChange={e=>setCopyDate(e.target.value)}/></FloatingLabel><div className={styles.actions}><Button icon="check" disabled={a.busy||copySource?.status!=='planned'} type="submit">Создать копию</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>}
    {moveId&&<EntityDialogShell title="Перенести событие" returnFocusRef={editTrigger} onCancel={()=>setMoveId('')} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.screen} id="calendar-event-edit" aria-label="Перенести событие" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(moveSource?.status!=='planned')return;void a.run(async()=>{await planning.moveMeal(moveId,moveDate);setMoveId('');setSelected(moveDate)},'Дата перенесена.',message=>{if(/дата|партия|приготовлен/i.test(message))return mealFieldError(form,message,'moveDate')})}}><EventSource source={moveSource} selected={selected}/><FloatingLabel caption={<><RequiredText>Новая дата</RequiredText></>}><input name="moveDate" required type="date" value={moveDate} onChange={e=>setMoveDate(e.target.value)}/></FloatingLabel><div className={styles.actions}><Button icon="check" disabled={a.busy||moveSource?.status!=='planned'} type="submit">Сохранить перенос</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>}
    {batches.some(b=>b.remainingServings>0)&&<Card className={styles.card} aria-label="Готовые партии"><div className={styles.headingGroup}><Icon name="products"/><h2>Готовые партии</h2></div><p className={styles.muted}>Срок хранения указываете вы. Дата включительно. После неё можно записать уже состоявшееся употребление с предупреждением.</p><ul className={styles.list}>{batches.filter(b=>b.remainingServings>0).map(b=><li key={b.id}><div className={styles.headerRow}><strong className={styles.itemTitle}>{b.snapshot.title}</strong><Badge tone={b.expiresOn&&b.expiresOn<today?'error':'success'} icon="products">{fmt(b.remainingServings)} порц.</Badge></div><RecipeCategoryBadge category={b.snapshot.category}/><div className={styles.categoryRow}><Badge icon="meal-plan" title="Дата приготовления">{displayDate(b.cookedDate)}</Badge><Badge tone={b.expiresOn&&b.expiresOn<today?'error':b.expiresOn?'success':'neutral'}>{b.expiresOn?'До '+displayDate(b.expiresOn):'Срок не указан'}</Badge>{b.sharedFrom&&<Badge>Получено через QR</Badge>}</div><ExpiredBatchActions batch={b} meals={persistedMeals} today={today}/><BatchExpiryField batch={b} disabled={a.busy}/>{freeCookedServings(b,persistedMeals)>=1&&b.cookedDate<=today&&(!b.expiresOn||b.expiresOn>=today)&&<Button variant="tonal" icon="scanner" disabled={Boolean(shareTarget)||a.busy} onClick={event=>openBatchShare(b,event.currentTarget)}>Поделиться</Button>}</li>)}</ul></Card>}
    {batches.some(b=>b.discarded)&&<ExpansionItem heading="Списанные готовые партии"><ul className={styles.list}>{batches.filter(b=>b.discarded).map(b=><li key={b.id}><strong>{b.snapshot.title}</strong><small>{displayDate(b.discarded!.date)} · выкинуто {fmt(b.discarded!.servings)} порц.</small></li>)}</ul></ExpansionItem>}
  </section>
}
