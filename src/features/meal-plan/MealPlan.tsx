import { ShareDialog,type ShareTarget } from '../sharing/ShareDialog'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import type { CookedBatchRecord } from '../../infrastructure/planning/types'
import {useQuestion} from '../../ui/QuestionDialog'
import { RequiredText } from '../../ui/RequiredText'
import { markFieldError } from '../../ui/formValidation'
import { useRef,useState, type KeyboardEvent } from 'react'
import {useInlineOperation} from '../../app/operations'
import {useNotify} from '../../ui/notify'
import type {Ingredient} from '../../domain/catalogue/types'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import {StockReceiptDialog} from '../planning/StockReceiptDialog'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import { useLiveQuery } from 'dexie-react-hooks'
import { directReservations, isLocalDate,isVoidedRestaurantMeal } from '../../domain/forecast'
import {matchesCookingOccurrence} from '../../domain/recurrence'
import { calculateConsumption, type NutritionTotals } from '../../domain/nutrition'
import {effectiveActualNutrition} from '../../domain/nutrition/actualCorrection'
import {ActualNutritionCorrectionAction} from '../planning/ActualNutritionCorrection'
import { planning } from '../../infrastructure/planning/repository'
import { catalogue } from '../../infrastructure/catalogue/repository'
import type { MealPlanRecord } from '../../infrastructure/planning/types'
import { displayDate, fmt, quantityText, useAction, useCurrentLocalDate, weekdays } from '../planning/common'
import styles from '../planning/Planning.module.css'
import { Badge, Button, Card, IconButton } from '../../ui/components'
import { Icon, recipeCategoryIcons } from '../../app/Icon'
import { recipeCategoryLabels, type RecipeCategory } from '../../domain/recipes'
import { UnallocatedIngredients, CookingStockReceipts } from './CookingStock'
import { PlannedCookingDialog } from './PlannedCookingDialog'
import { PlannedEatingDialog,type EatingSource } from './PlannedEatingDialog'
import { calendarSpan, calendarTitle, fullCalendarDate, shiftCalendarDate, shiftDay, type CalendarPeriod } from '../planning/calendar'
const mealNames={date:'дату',cookServings:'число порций приготовления',eatServings:'число съедаемых порций',repeatEnd:'последнюю дату повторения',batchId:'партию',eatDate:'дату употребления',eatCount:'число порций',copyDate:'дату копии',moveDate:'новую дату',batchExpiry:'срок хранения'}
function mealFieldError(form:HTMLFormElement,message:string,name:string){
  const target=form.elements.namedItem(name)
  if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
  return false
}
const labelStatus=(m:MealPlanRecord,today:string)=>isVoidedRestaurantMeal(m)?'Отменено':m.status==='skipped'?'Пропущено':m.status==='cooked'?(m.cookServings>0?'Приготовлено':'Съедено'):m.date<today?'Просрочено':'Запланировано'
function eatingSummary(meal:MealPlanRecord):string {
  if(meal.fromOutsideStock){
    const item=meal.snapshot.items[0]
    const amount=item?.normalizedQty!==undefined&&item.normalizedUnit!==undefined
      ?quantityText(item.normalizedQty,item.normalizedUnit):'количество неизвестно'
    return 'Съедено: '+amount+' · вне запасов'
  }
  return meal.directProduct?'Съесть: '+quantityText(meal.directProduct.quantity,meal.directProduct.unit)+' · товар из запасов':'Съесть: '+fmt(meal.eatServings)+' порц.'
}
function MealStatus({meal,today}:{meal:MealPlanRecord;today:string}){
  const overdue=meal.status==='planned'&&meal.date<today
  return <Badge tone={isVoidedRestaurantMeal(meal)?'neutral':meal.status==='cooked'?'success':overdue?'info':'neutral'} icon={meal.status==='cooked'?'check':overdue?'error':meal.status==='skipped'?'close':'meal-plan'}>{labelStatus(meal,today)}</Badge>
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
function totals(meals:MealPlanRecord[],actual=false){const result=calculateConsumption(meals.map(m=>({perServing:actual?effectiveActualNutrition(m):m.snapshot.perServing,consumedServings:m.eatServings})));return result.ok?totalsText(result.value):'Неполный расчёт'}
export function MealPlan({selectedDate,onSelectedDateChange}:{selectedDate?:string;onSelectedDateChange?:(day:string)=>void}={}){
  const today=useCurrentLocalDate();const [localSelected,setLocalSelected]=useState(today),selected=selectedDate??localSelected,setSelected=onSelectedDateChange??setLocalSelected,[period,setPeriod]=useState<CalendarPeriod>('month'),[moveId,setMoveId]=useState(''),[moveDate,setMoveDate]=useState(today),[copyId,setCopyId]=useState(''),[copyDate,setCopyDate]=useState(today),[expiryDrafts,setExpiryDrafts]=useState<Record<string,string>>({})
  const [composer,setComposer]=useState<'cook'|'eat'|null>(null),composerTrigger=useRef<HTMLButtonElement|null>(null),editTrigger=useRef<HTMLButtonElement|null>(null)
  const ask=useQuestion()
  const [eatSource,setEatSource]=useState<EatingSource>('batch')
  const notify=useNotify()
  const [shareTarget,setShareTarget]=useState<ShareTarget>(),shareTrigger=useRef<HTMLButtonElement|null>(null)
  const [receipt,setReceipt]=useState<{productId:string;quantity:number}>(),receiptTrigger=useRef<HTMLButtonElement|null>(null)
  const [productCreate,setProductCreate]=useState<{mealId:string;ingredient:Ingredient}>(),productTrigger=useRef<HTMLButtonElement|null>(null)
  const [draftRows,setDraftRows]=useState<Record<string,MealPlanRecord>>({})
  const [stopBusy,setStopBusy]=useState(false),stopLock=useRef(false)
  const [skuChoices,setSkuChoices]=useState<Record<string,Record<string,string>>>({})

  const calendar=calendarSpan(selected,period)
  const ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[]),products=useLiveQuery(()=>catalogue.products(),[],[]),calendarRows=useLiveQuery(()=>planning.calendarMeals(calendar.start,calendar.end),[calendar.start,calendar.end,today],[]),batches=useLiveQuery(()=>planning.batches(),[],[]),stock=useLiveQuery(()=>planning.stock(),[],[]),a=useAction()
  const series=useLiveQuery(()=>planning.cookingSeries(),[],[])
  // Open drafts keep their source when month/week navigation moves beyond its
  // projection window. Authoritative persisted rows override cached ones;
  // stopped/missed rule occurrences are not recreated by remembered drafts.
  const meals=[...calendarRows,...Object.values(draftRows).filter(row=>{
    const rule=series.find(item=>item.id===row.recurrence?.seriesId)
    return (row.id===copyId||row.id===moveId||productCreate?.mealId===row.id||Boolean(expiryDrafts[row.id])||Object.values(skuChoices[row.id]??{}).some(Boolean))&&!calendarRows.some(item=>item.id===row.id)&&Boolean(rule&&row.recurrence&&row.date>=today&&matchesCookingOccurrence(rule,row.recurrence.originalDate))
  })]
  const remember=(row:MealPlanRecord)=>{if(row.recurrence)setDraftRows(previous=>({...previous,[row.id]:row}))}
  async function stopSeries(id:string){
    if(stopLock.current)return
    // Stopping may invalidate projected rows; do not silently discard an
    // open or minimized edit for one of those same occurrences.
    const affectedDraft=meals.some(row=>row.recurrence?.seriesId===id&&row.status==='planned'&&(
      row.id===copyId||row.id===moveId||productCreate?.mealId===row.id||expiryIds.includes(row.id)||hasPendingSku(row)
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
  const {claims,held}=directReservations(stock,meals)
  const shortDirect=new Set(claims.filter(({meal,covered})=>covered<meal.directProduct.quantity).map(({meal})=>meal.id))
  const visible=meals.filter(m=>m.date>=calendar.start&&m.date<=calendar.end)
  const planned=visible.filter(m=>m.status==='planned')
  const actual=meals.filter(m=>m.status==='cooked'&&!isVoidedRestaurantMeal(m)&&(m.actualDate??m.date)>=calendar.start&&(m.actualDate??m.date)<=calendar.end)
  const overdue=meals.filter(m=>m.status==='planned'&&m.date<today)
  const forDate=(day:string)=>meals.filter(m=>m.date===day||m.status==='cooked'&&(m.actualDate??m.date)===day)
  const entries=forDate(selected),dayActual=actual.filter(m=>(m.actualDate??m.date)===selected)
  const activeEntries=entries.filter(m=>m.status!=='skipped'),skippedEntries=entries.filter(m=>m.status==='skipped')
  const copySource=meals.find(m=>m.id===copyId),moveSource=meals.find(m=>m.id===moveId)
  function openBatchShare(batch:CookedBatchRecord,trigger:HTMLButtonElement){
    const lots=batches.filter(row=>row.recipeId===batch.recipeId&&freeCookedServings(row,meals)>=1&&row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today))
      .sort((a,b)=>(a.expiresOn??'9999-12-31').localeCompare(b.expiresOn??'9999-12-31')||a.cookedDate.localeCompare(b.cookedDate)||a.id.localeCompare(b.id))
      .map(row=>({id:row.id,label:'Партия от '+displayDate(row.cookedDate),max:Math.floor(freeCookedServings(row,meals)),expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'cooked_batch',title:batch.snapshot.title,lots,selectedId:batch.id})
  }
  function chooseDate(day:string){
    if(!isLocalDate(day))return
    setSelected(day)
    // A selected-day change never changes an open form's explicit date or draft.
  }
  function openComposer(kind:'cook'|'eat',trigger:HTMLButtonElement){
    if(composer){notify('Продолжите открытый черновик через незавершённые операции.','info');return}
    composerTrigger.current=trigger;setComposer(kind)
  }
  function openReceipt(productId:string,quantity:number,trigger:HTMLButtonElement){
    if(receipt){notify('Продолжите черновик запаса через незавершённые операции.','info');return}
    receiptTrigger.current=trigger;setReceipt({productId,quantity})
  }
  function openProduct(mealId:string,ingredient:Ingredient,trigger:HTMLButtonElement){
    if(productCreate){notify('Продолжите черновик товара через незавершённые операции.','info');return}
    productTrigger.current=trigger;setProductCreate({mealId,ingredient})
  }
  function setChoice(mealId:string,ingredientId:string,value:string){const row=meals.find(m=>m.id===mealId);if(row&&value)remember(row);setSkuChoices(old=>({...old,[mealId]:{...old[mealId],[ingredientId]:value}}))}
  async function assign(mealId:string,ingredientId:string,productId:string){
    await a.run(async()=>{await planning.assignProduct({mealId,ingredientId,productId});setChoice(mealId,ingredientId,'')},'Товар выбран для приготовления. КБЖУ не изменены.')
  }
  function openEdit(kind:'copy'|'move',meal:MealPlanRecord,trigger:HTMLButtonElement){
    if(copyId||moveId){notify('Продолжите открытый черновик события через незавершённые операции.','info');return}
    editTrigger.current=trigger;remember(meal)
    if(kind==='copy'){setCopyId(meal.id);setCopyDate(shiftDay(meal.date,1))}
    else {setMoveId(meal.id);setMoveDate(meal.date)}
  }

  function calendarKey(event:KeyboardEvent<HTMLButtonElement>,day:string){
    let target:string|undefined
    if(event.key==='ArrowLeft')target=shiftDay(day,-1)
    else if(event.key==='ArrowRight')target=shiftDay(day,1)
    else if(event.key==='ArrowUp')target=shiftDay(day,-7)
    else if(event.key==='ArrowDown')target=shiftDay(day,7)
    else if(event.key==='Home')target=calendar.start
    else if(event.key==='End')target=calendar.end
    else if(event.key==='PageUp')target=shiftCalendarDate(day,period,-1)
    else if(event.key==='PageDown')target=shiftCalendarDate(day,period,1)
    if(!target)return
    event.preventDefault();chooseDate(target)
    requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-calendar-day="${target}"]`)?.focus())
  }
  // Expiry values live in state even when a different day is selected. Never
  // discard an unsaved change by a section gesture.
  const expiryIds=Object.entries(expiryDrafts).filter(([id,value])=>{
    const batch=batches.find(item=>item.id===id&&item.remainingServings>0)
    if(batch)return value!==(batch.expiresOn??'')
    return Boolean(value&&meals.some(item=>item.id===id&&item.status==='planned'))
  }).map(([id])=>id)
  const hasPendingSku=(m:MealPlanRecord)=>m.status==='planned'&&m.snapshot.items.some(i=>!i.productId&&Boolean(skuChoices[m.id]?.[i.ingredientId]))
  const pendingSku=meals.find(hasPendingSku)
  const expiryOperation=useInlineOperation({enabled:expiryIds.length>0,label:'Срок хранения',dirty:true,onCancel:()=>setExpiryDrafts({}),onResume:()=>{
    const id=expiryIds[0],meal=meals.find(m=>m.id===id&&m.status==='planned')
    if(meal)setSelected(meal.date)
    requestAnimationFrame(()=>document.getElementById((meal?'meal-expiry-':'batch-expiry-')+id)?.focus())
  },status:'draft'})
  const skuOperation=useInlineOperation({enabled:Boolean(pendingSku),label:'Выбор товаров для приготовления',dirty:true,onCancel:()=>setSkuChoices({}),onResume:()=>{
    if(pendingSku){setSelected(pendingSku.date);const ingredient=pendingSku.snapshot.items.find(i=>!i.productId&&Boolean(skuChoices[pendingSku.id]?.[i.ingredientId]));if(ingredient)requestAnimationFrame(()=>document.getElementById('meal-sku-'+pendingSku.id+'-'+ingredient.ingredientId)?.focus())}
  },status:'draft'})
  const expiryGroupSuspended=expiryIds.length>0&&!expiryOperation.visible
  const suspendedExpiry=(id:string)=>expiryGroupSuspended&&expiryIds.includes(id)
  return <section className={styles.screen} aria-label="Календарь рациона" aria-busy={a.busy} data-no-swipe={expiryIds.length>0&&expiryOperation.visible||a.busy||undefined}>
    <Card className={styles.card}>
      <div className={styles.headerRow}><div className={styles.headingGroup}><Icon name="meal-plan"/><h2>Календарь</h2></div>{overdue.length>0&&<Badge tone="info" icon="error">Прошло без подтверждения: {fmt(overdue.length)}</Badge>}</div>
      <div className={styles.monthNav}><IconButton icon="chevron" label={period==='month'?'Предыдущий месяц':'Предыдущая неделя'} className={styles.previous} onClick={()=>chooseDate(shiftCalendarDate(selected,period,-1))}/><h3 data-testid="calendar-title" aria-live="polite">{calendarTitle(selected,period)}</h3><IconButton icon="chevron" label={period==='month'?'Следующий месяц':'Следующая неделя'} onClick={()=>chooseDate(shiftCalendarDate(selected,period,1))}/></div>
      <div className={styles.calendarTools}><label>Выбранная дата<input type="date" value={selected} onChange={e=>chooseDate(e.target.value)}/></label><label>Вид<select value={period} onChange={e=>setPeriod(e.target.value as CalendarPeriod)}><option value="month">Месяц</option><option value="week">Неделя</option></select></label><Button variant="tonal" className={styles.todayButton} onClick={()=>chooseDate(today)}>Сегодня</Button></div>
      <div className={styles.calendarGrid} role="group" aria-label={period==='month'?'Календарь месяца':'Календарь недели'}>
        {weekdays.map(d=><span key={d.id} className={styles.calendarWeekday}>{d.label}</span>)}
        {calendar.cells.map((day,index)=>{
          if(!day)return <span aria-hidden="true" key={'blank-'+index} className={styles.calendarBlank}/>
          const events=forDate(day),p=events.filter(m=>m.status==='planned').length,c=events.filter(m=>m.status==='cooked'&&!isVoidedRestaurantMeal(m)&&(m.actualDate??m.date)===day).length,s=events.filter(m=>m.status==='skipped').length,h=events.filter(m=>m.status==='cooked'&&!isVoidedRestaurantMeal(m)&&(m.actualDate??m.date)!==day).length
          const count=p+c+s
          return <button type="button" key={day} data-calendar-day={day} aria-label={fullCalendarDate(day)+(count||h?` · Блюд: ${count}; план: ${p}; подтверждено: ${c}; пропущено: ${s}`+(h?`; факт в другой день: ${h}`:''):' · Нет блюд')} aria-current={day===today?'date':undefined} aria-pressed={day===selected} tabIndex={day===selected?0:-1} className={styles.calendarDate} onClick={()=>chooseDate(day)} onKeyDown={e=>calendarKey(e,day)}>
            <span className={styles.dateNumber}>{Number(day.slice(-2))}</span><span className={styles.dateMarks} aria-hidden="true">{p>0&&<span className={styles.plannedMark}>П{p}</span>}{c>0&&<span className={styles.cookedMark}>✓{c}</span>}{s>0&&<span className={styles.skippedMark}>×{s}</span>}{h>0&&<span className={styles.skippedMark}>↗{h}</span>}</span>
          </button>
        })}
      </div>
      <p className={styles.calendarLegend}><span>П — план</span><span>✓ — подтверждено</span><span>× — пропущено</span><span>Подчёркнуто: сегодня</span>{visible.some(m=>m.status==='cooked'&&m.actualDate&&m.actualDate!==m.date)&&<span>↗ — факт в другой день</span>}</p>
      <div className={styles.composerActions}><Button icon="add" variant={composer==='cook'?'tonal':'primary'} aria-label="Запланировать приготовление" aria-expanded={composer==='cook'} onClick={event=>openComposer('cook',event.currentTarget)}>Готовить</Button><Button icon="recipes" variant="secondary" aria-label="Запланировать съесть" aria-expanded={composer==='eat'} onClick={event=>openComposer('eat',event.currentTarget)}>Съесть</Button></div>
      <details className={styles.nutritionDetails}><summary>КБЖУ за период <span className={styles.muted}>План: {planned.length} · факт: {actual.length}</span></summary><div className={styles.nutritionSummary}><div className={styles.metric}><span className={styles.metricLabel}>КБЖУ по плану</span><strong>{totals(planned)}</strong><small>Событий: {planned.length}</small></div><div className={styles.metric}><span className={styles.metricLabel}>КБЖУ фактически</span><strong>{totals(actual,true)}</strong><small>Подтверждено: {actual.length}</small></div></div></details>
    </Card>

    {shareTarget&&<ShareDialog target={shareTarget} returnFocusRef={shareTrigger} onDone={()=>setShareTarget(undefined)}/>}
    {series.length>0&&<Card className={styles.card} aria-label="Серии приготовлений"><details><summary>Еженедельные повторения · активных: {series.filter(rule=>!rule.disabledFrom).length}</summary>
      <ul className={styles.list}>{series.map(rule=><li key={rule.id}><div className={styles.headerRow}><strong>{rule.snapshot.title}</strong><Badge tone={rule.disabledFrom?'neutral':'info'}>{rule.disabledFrom?'Остановлено':'Без последней даты'}</Badge></div>
        <small>С {displayDate(rule.start)} · {weekdays.filter(day=>rule.weekdays.includes(day.id)).map(day=>day.label).join(', ')} · готовить {fmt(rule.cookServings)} порц., съесть {fmt(rule.eatServings)} порц.</small>
        {rule.disabledFrom?<small>Остановлено с {displayDate(rule.disabledFrom)}. История сохраняется.</small>:<Button variant="text" icon="close" disabled={a.busy||stopBusy} onClick={()=>void stopSeries(rule.id)}>Остановить повторение</Button>}
      </li>)}</ul>
    </details></Card>}
    {composer==='cook'&&<PlannedCookingDialog initialDate={selected} returnFocusRef={composerTrigger} onCancel={()=>setComposer(null)} onSaved={(rows,firstSeriesDate)=>{setComposer(null);const day=firstSeriesDate??rows[0]?.date;if(day)setSelected(day)}}/>}
    {composer==='eat'&&<PlannedEatingDialog initialDate={selected} source={eatSource} onSource={setEatSource} returnFocusRef={composerTrigger} onCancel={()=>setComposer(null)} onSaved={day=>{setComposer(null);setSelected(day)}}/>}

    {a.error&&<p className={styles.error}>{a.error}</p>}
    {expiryIds.length>0&&expiryOperation.visible&&expiryOperation.managed&&<div className={styles.actions}><small>Срок хранения изменён</small><Button variant="text" onClick={expiryOperation.minimize} disabled={a.busy}>Свернуть срок хранения</Button></div>}
    {expiryGroupSuspended&&<p className={styles.muted} id="expiry-group-suspended">Продолжите свёрнутый черновик срока хранения в списке операций, чтобы изменить даты.</p>}
    {pendingSku&&skuOperation.visible&&skuOperation.managed&&<div className={styles.actions}><small>Выбор товара не подтверждён</small><Button variant="text" onClick={skuOperation.minimize} disabled={a.busy}>Свернуть выбор товара</Button></div>}
    {receipt&&<StockReceiptDialog initialKind="home" initialProductId={receipt.productId} fixedProduct hintQuantity={receipt.quantity} returnFocusRef={receiptTrigger} onCancel={()=>setReceipt(undefined)} onSaved={()=>setReceipt(undefined)}/>}
    {productCreate&&<ProductFormDialog portal title="Создать товар для приготовления" returnFocusRef={productTrigger} initialIngredientId={productCreate.ingredient.id} initialName={productCreate.ingredient.name} ingredients={[productCreate.ingredient]} allowIngredientCreate={false} lookupLocal={code=>catalogue.findByBarcode(code)} cancel={()=>setProductCreate(undefined)}
      save={async(draft,photo)=>{
        if(draft.ingredientId!==productCreate.ingredient.id)throw new Error('Выберите ингредиент этого приготовления.')
        const saved=await catalogue.saveProduct(draft,photo),mealId=productCreate.mealId,ingredientId=productCreate.ingredient.id
        setChoice(mealId,ingredientId,saved.id);setProductCreate(undefined);notify('Товар создан.','success')
        await assign(mealId,ingredientId,saved.id)
        requestAnimationFrame(()=>document.getElementById('meal-receipt-'+mealId+'-'+saved.id)?.focus({preventScroll:true}))
      }}/>}

    <Card className={`${styles.card} ${styles.day} ${selected===today?styles.today:''}`} aria-label="Блюда выбранной даты">
      <div className={styles.headerRow}><h3>{fullCalendarDate(selected)}</h3>{selected===today&&<Badge tone="success">Сегодня</Badge>}</div>
      <small>Факт: {totals(dayActual,true)}</small>{activeEntries.length===0?<p className={styles.emptyState}>{skippedEntries.length?'Все события этого дня пропущены.':'Нет блюд на выбранную дату. Добавьте приготовление или употребление кнопками выше.'}</p>:<><small>План: {totals(activeEntries.filter(m=>m.status==='planned'))}</small><ul className={styles.list}>{activeEntries.map(m=><li key={m.id}><div className={styles.headerRow}><strong className={styles.itemTitle}>{m.snapshot.title}</strong><MealStatus meal={m} today={today}/></div><RecipeCategoryBadge category={m.snapshot.category}/>{m.recurrence&&<small>Еженедельное повторение</small>}{m.snapshot.restaurant&&<small>Ресторан · {m.snapshot.restaurant.venueName}</small>}{m.status==='cooked'&&m.actualDate&&m.actualDate!==m.date&&<small className={styles.muted}>По плану: {displayDate(m.date)} · факт: {displayDate(m.actualDate)}</small>}<small>{m.slot&&`${m.slot} · `}{m.cookServings?`Приготовить: ${fmt(m.cookServings)} · `:''}{eatingSummary(m)}</small><ActualNutritionCorrectionAction meal={m} disabled={a.busy}/>{m.status==='planned'&&m.directProduct&&(shortDirect.has(m.id)||stock.some(lot=>lot.id===m.directProduct!.lotId&&Boolean(lot.expiresOn&&lot.expiresOn<today)))&&<p role="status" className={styles.error}>Запас недоступен или просрочен. Проверьте количество и дату.</p>}{m.status==='planned'&&m.cookServings===0&&!m.directProduct&&batches.some(b=>b.id===m.batchId&&b.expiresOn&&b.expiresOn<m.date)&&<p role="status" className={styles.error}>На плановую дату партия просрочена. Перенесите или пропустите употребление.</p>}{m.status==='planned'&&m.cookServings>0&&m.cookServings>m.eatServings&&<label>Срок хранения после приготовления (необязательно)<input id={'meal-expiry-'+m.id} aria-label={`Годен до для ${m.snapshot.title} ${displayDate(m.date)}`} type="date" min={today} disabled={expiryGroupSuspended} aria-describedby={expiryGroupSuspended?'expiry-group-suspended':undefined} value={suspendedExpiry(m.id)?'':expiryDrafts[m.id]??''} onChange={e=>{const row=e.currentTarget.closest('li');if(row)a.refresh(row,e.currentTarget);remember(m);setExpiryDrafts(old=>({...old,[m.id]:e.target.value}))}}/></label>}{m.status==='planned'&&m.cookServings>0&&<UnallocatedIngredients meal={m} ingredients={ingredients} products={products} busy={a.busy||!skuOperation.visible} choices={skuOperation.visible?skuChoices[m.id]??{}:{}} onChoice={(ingredientId,value)=>setChoice(m.id,ingredientId,value)} onCreate={(ingredient,trigger)=>openProduct(m.id,ingredient,trigger)} onAssign={(ingredientId,productId)=>assign(m.id,ingredientId,productId)}/>}{m.status==='planned'&&m.cookServings>0&&<CookingStockReceipts meal={m} ingredients={ingredients} products={products} stock={stock} held={held} today={today} busy={a.busy} onReceipt={openReceipt}/>}{m.status==='cooked'&&m.cookServings>0&&m.snapshot.items.some(i=>!i.productId)&&<small>Ингредиенты без товара не списаны из запасов.</small>}{m.status==='planned'&&hasPendingSku(m)&&<p className={styles.muted}>Подтвердите выбранный товар или оставьте ингредиент без товара.</p>}{m.status==='planned'&&<div className={styles.actions}><Button className={styles.compactButton} icon="check" type="button" disabled={a.busy||suspendedExpiry(m.id)||hasPendingSku(m)} onClick={event=>{
      const row=event.currentTarget.closest('li'),expiry=row?.querySelector<HTMLInputElement>('input[type=date]')
      if(row&&expiry&&!expiry.validity.valid){a.fail('Срок хранения не может быть раньше приготовления.',row,expiry);return}
      void a.run(()=>planning.markCooked(m.id,today,m.cookServings?expiryDrafts[m.id]||undefined:undefined),m.cookServings?(m.snapshot.items.every(i=>!i.productId)?'Приготовление подтверждено; запасы не изменены.':m.snapshot.items.some(i=>!i.productId)?'Приготовление подтверждено; списаны только выбранные товары.':'Приготовление подтверждено; сырьё списано.'):m.directProduct?'Товар списан из запасов.':'Употребление подтверждено.')
    }}>{m.cookServings?'Приготовлено':'Съедено'}</Button><Button variant="text" className={styles.compactButton} icon="close" disabled={a.busy||suspendedExpiry(m.id)} onClick={()=>void a.run(()=>planning.skipMeal(m.id),'Событие пропущено.')}>Пропустить</Button><Button variant="text" className={styles.compactButton} icon="meal-plan" onClick={event=>openEdit('move',m,event.currentTarget)}>Перенести</Button><Button variant="text" className={styles.compactButton} icon="repeat" onClick={event=>openEdit('copy',m,event.currentTarget)}>Копировать</Button></div>}
{m.restaurant&&m.status==='cooked'&&!isVoidedRestaurantMeal(m)&&<div className={styles.actions}><Button variant="text" disabled={a.busy} onClick={async()=>{if(await ask({title:'Отменить фактическое употребление?',message:'Запись останется в истории, КБЖУ не будут учтены.',confirmLabel:'Подтвердить отмену'}))void a.run(()=>planning.voidRestaurantConsumption(m.id),'Употребление отменено.')}}>Отменить факт</Button></div>}
</li>)}</ul></>}
      {skippedEntries.length>0&&<details key={selected} className={styles.skippedDetails}>
        <summary><span>Пропущенные ({skippedEntries.length})</span><span className={styles.skippedShow}>Показать пропущенные</span><span className={styles.skippedHide}>Скрыть пропущенные</span></summary>
        <ul className={styles.skippedList} aria-label="Пропущенные события">{skippedEntries.map(m=><li key={m.id}>
          <strong>{m.snapshot.title}</strong><RecipeCategoryBadge category={m.snapshot.category}/>
          <small>{m.slot&&`${m.slot} · `}{m.cookServings?`Приготовить: ${fmt(m.cookServings)} · `:''}{eatingSummary(m)}</small>
        </li>)}</ul>
      </details>}
    </Card>
    {copyId&&<EntityDialogShell title="Копировать событие" returnFocusRef={editTrigger} onCancel={()=>setCopyId('')} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.screen} id="calendar-event-edit" aria-label="Копировать событие" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(copySource?.status!=='planned')return;void a.run(async()=>{await planning.copyMeal({sourceId:copyId,id:crypto.randomUUID(),date:copyDate});setCopyId('');setSelected(copyDate)},'Копия добавлена в календарь.',message=>{if(/дата|порци|партия/i.test(message))return mealFieldError(form,message,'copyDate')})}}><EventSource source={copySource} selected={selected}/><p className={styles.muted}>{copySource?.restaurant?'Копия ресторанного употребления не влияет на запасы.':copySource?.directProduct?'Копия резервирует указанное количество той же партии товара.':'Состав блюда не меняется. Копия приготовления создаст отдельную готовку, а копия готовой порции использует дополнительные порции той же партии.'}</p><label><RequiredText>Дата копии</RequiredText><input name="copyDate" required type="date" value={copyDate} onChange={e=>setCopyDate(e.target.value)}/></label><div className={styles.actions}><Button icon="check" disabled={a.busy||copySource?.status!=='planned'} type="submit">Создать копию</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>}
    {moveId&&<EntityDialogShell title="Перенести событие" returnFocusRef={editTrigger} onCancel={()=>setMoveId('')} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.screen} id="calendar-event-edit" aria-label="Перенести событие" noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;if(moveSource?.status!=='planned')return;void a.run(async()=>{await planning.moveMeal(moveId,moveDate);setMoveId('');setSelected(moveDate)},'Дата перенесена.',message=>{if(/дата|партия|приготовлен/i.test(message))return mealFieldError(form,message,'moveDate')})}}><EventSource source={moveSource} selected={selected}/><label><RequiredText>Новая дата</RequiredText><input name="moveDate" required type="date" value={moveDate} onChange={e=>setMoveDate(e.target.value)}/></label><div className={styles.actions}><Button icon="check" disabled={a.busy||moveSource?.status!=='planned'} type="submit">Сохранить перенос</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>}
    {batches.some(b=>b.remainingServings>0)&&<Card className={styles.card}><div className={styles.headingGroup}><Icon name="products"/><h2>Готовые партии</h2></div><p className={styles.muted}>Срок хранения указываете вы. Дата включительно; после неё употребление недоступно.</p><ul className={styles.list}>{batches.filter(b=>b.remainingServings>0).map(b=><li key={b.id}><div className={styles.headerRow}><strong className={styles.itemTitle}>{b.snapshot.title}</strong><Badge tone={b.expiresOn&&b.expiresOn<today?'error':'success'} icon="products">{fmt(b.remainingServings)} порц.</Badge></div><RecipeCategoryBadge category={b.snapshot.category}/><small>{b.sharedFrom?'Получено через QR · приготовлено':'Приготовлено'} {displayDate(b.cookedDate)}{b.expiresOn?` · годен до ${displayDate(b.expiresOn)}`:' · срок хранения не указан'}</small>{b.expiresOn&&b.expiresOn<today&&<p role="status" className={styles.error}>Срок хранения истёк, употребление заблокировано.</p>}<form className={styles.actions} data-swipe-passive noValidate onChange={e=>a.refresh(e.currentTarget,e.target,mealNames)} onSubmit={e=>{e.preventDefault();const form=e.currentTarget;if(!a.validate(form,mealNames))return;void a.run(async()=>{await planning.setBatchExpiry({batchId:b.id,expiresOn:expiryDrafts[b.id]??b.expiresOn});setExpiryDrafts(old=>{const next={...old};delete next[b.id];return next})},'Срок хранения обновлён.',message=>{if(/срок хранения/i.test(message))return mealFieldError(form,message,'batchExpiry')})}}><label>Годен до<input name="batchExpiry" id={'batch-expiry-'+b.id} aria-label={`Срок хранения партии ${b.snapshot.title} ${displayDate(b.cookedDate)}`} type="date" min={b.cookedDate} disabled={expiryGroupSuspended} aria-describedby={expiryGroupSuspended?'expiry-group-suspended':undefined} value={suspendedExpiry(b.id)?b.expiresOn??'':expiryDrafts[b.id]??b.expiresOn??''} onChange={e=>setExpiryDrafts(old=>({...old,[b.id]:e.target.value}))}/></label><Button variant="tonal" icon="check" type="submit" disabled={a.busy||expiryGroupSuspended}>Сохранить срок</Button></form>{freeCookedServings(b,meals)>=1&&b.cookedDate<=today&&(!b.expiresOn||b.expiresOn>=today)&&<Button variant="tonal" icon="scanner" disabled={Boolean(shareTarget)||a.busy} onClick={event=>openBatchShare(b,event.currentTarget)}>Поделиться</Button>}</li>)}</ul></Card>}
  </section>
}
