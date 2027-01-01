import {ReadyStock,ReadyStockAmountDialog,type ReadyStockAction} from './ReadyStock'
import type {CookedBatchRecord} from '../../infrastructure/planning/types'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {forecastNeedBadge,forecastNeedDetails} from './forecastCopy'
import { InfoBadgePopover } from '../../ui/InfoBadgePopover'
import { FloatingLabel } from '../../ui/FloatingLabel'
import { ShareDialog,type ShareTarget } from '../sharing/ShareDialog'
import { oneStockUnit } from '../../infrastructure/sharing/snapshots'
import { RequiredText } from '../../ui/RequiredText'
import { markFieldError } from '../../ui/formValidation'
import { useEffect, useMemo, useRef, useState } from 'react'
import {useOperationVisibility} from '../../app/operations'
import {trackAppOperation} from '../../app/updateGuard'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {useNotify} from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import { useLiveQuery } from 'dexie-react-hooks'
import {addDays,isLocalDate,directReservations,type IngredientNetDemand,type PlanningWarning,type Weekday} from '../../domain/forecast'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { planning, reversalReason } from '../../infrastructure/planning/repository'
import { isExistingStockReceipt, operationLabel } from '../../infrastructure/planning/operationLabels'
import { amountInput, displayDate, fmt, quantityText, useAction, useCurrentLocalDate, weekdays } from '../planning/common'
import styles from '../planning/Planning.module.css'
import { Badge, Button, Card, IconButton, ExpansionItem } from '../../ui/components'
import { Icon } from '../../app/Icon'
import {SectionExpansionItem} from '../../ui/ExpansionItem'
import {DateNavigation} from '../planning/DateNavigation'
import {latestHistoryDay,operationsForDay} from './stockHistoryDate'
import type {NotificationRoute} from '../../domain/notifications'
import {notifications} from '../../infrastructure/notifications/repository'
import {ReceiptImportDialog} from '../smart-scanner/ReceiptImportDialog'
import {StockReceiptDialog,type ReceiptKind} from '../planning/StockReceiptDialog'
const purchaseNames={product:'товар',quantity:'количество',purchased:'дату покупки',expires:'срок годности',remaining:'новый остаток'}
function stockFieldError(form:HTMLFormElement,message:string,field?:string){
  const name=field??(/срок годности/i.test(message)?'expires':/покупк.*будущ/i.test(message)?'purchased':/количество/i.test(message)?'quantity':/товар|единиц/i.test(message)?'product':undefined)
  const target=name?form.elements.namedItem(name):undefined
  if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
  return false
}
const warningText:Record<PlanningWarning['code'],string>={'select-product':'Выберите товар для ингредиента.','unknown-product':'Товар не найден.','invalid-quantity':'Неполное или неверное количество.','incompatible-unit':'Единицы измерения не совпадают.','ingredient-mismatch':'Товар не соответствует ингредиенту.','unknown-shelf-life':'Срок хранения неизвестен — проверьте свежесть при ранней покупке.','expired-stock':'Срок годности истёк. Этот запас не учитывается.','buy-earlier':'До следующего дня покупок продуктов не хватит.','expiry-shortage':'Продукт не доживёт до нужной даты. Купите его ближе к готовке.','shortage':'Не хватает продуктов.','missing-package':'Укажите размер упаковки или сколько товара покупаете за раз.'}
type ShoppingPreference={shoppingWeekdays:readonly Weekday[];horizonDays:number}
function ShoppingPreferences({initial,close,blocked,pendingRef,onCommitted}:{initial:ShoppingPreference;close:()=>void;blocked:boolean;pendingRef:{current:boolean};onCommitted:(value:ShoppingPreference)=>void}){
 const [requested,setRequested]=useState(initial),[pending,setPending]=useState(false)
 const committed=useRef(initial),latest=useRef(0),tail=useRef<Promise<unknown>>(Promise.resolve()),mounted=useRef(true)
 const {notify,notifyError,claimError}=useReportNotify()
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 function choose(next:ShoppingPreference){
  const id=++latest.current
  setRequested(next);setPending(true);pendingRef.current=true
  // Serialize persisted writes: a stale in-flight transaction cannot overwrite
  // the newer requested preference. Skip superseded work not yet started.
  tail.current=tail.current.then(async()=>{
   if(id!==latest.current)return
   try{
    await trackAppOperation(()=>planning.saveSettings(next.shoppingWeekdays,next.horizonDays))
    committed.current=next
    if(id===latest.current){pendingRef.current=false;onCommitted(next);notify('Настройки закупок обновлены.');if(mounted.current)setPending(false)}
   }catch(error){
    if(id===latest.current){pendingRef.current=false;onCommitted(committed.current);if(mounted.current){setRequested(committed.current);setPending(false)}notifyError('Не удалось сохранить настройки закупок.',error)}else claimError(error)
   }
  })
 }
 return <div className={styles.screen}>
  <fieldset><legend>Когда удобно покупать</legend><div className={styles.weekdays}>{weekdays.map(d=><label key={d.id} className={styles.check}><input type="checkbox" disabled={blocked} checked={requested.shoppingWeekdays.includes(d.id)} onChange={e=>choose({...requested,shoppingWeekdays:e.target.checked?[...requested.shoppingWeekdays,d.id]:requested.shoppingWeekdays.filter(w=>w!==d.id)})}/>{d.label}</label>)}</div></fieldset>
  <FloatingLabel caption={<>Период закупок</>}><select disabled={blocked} value={requested.horizonDays} onChange={e=>choose({...requested,horizonDays:Number(e.target.value)})}><option value={7}>7 дней</option><option value={14}>14 дней</option><option value={31}>31 день</option></select></FloatingLabel>
  {pending&&<p role="status">Сохраняем настройки…</p>}
  <Button onClick={close} disabled={blocked||pending}>Готово</Button>
 </div>
}
export function Shopping({notificationFilter,onClearNotificationFilter}:{notificationFilter?:NotificationRoute;onClearNotificationFilter?:()=>void}={}){
  const sectionVisible=useOperationVisibility()
  const today=useCurrentLocalDate();const [adjustId,setAdjustId]=useState(''),[adjustQty,setAdjustQty]=useState(''),[note,setNote]=useState(''),[showResiduals,setShowResiduals]=useState(false)
  const [expanded,setExpanded]=useState({plan:notificationFilter?.type==='shopping_needed',stock:notificationFilter?.type==='expiring_today',history:false,ready:notificationFilter?.type==='expiring_today'})
  const toggle=(id:keyof typeof expanded)=>setExpanded(old=>({...old,[id]:!old[id]}))
  const [historyDate,setHistoryDate]=useState<string>()
  const selectedHistoryDate=historyDate??today
  const [expectedExpiry,setExpectedExpiry]=useState<Record<string,string>>({})
  const [purchaseOpen,setPurchaseOpen]=useState<{kind:ReceiptKind;productId?:string;quantity?:number;allowKindChange?:boolean}>(),[settingsOpen,setSettingsOpen]=useState(false)
  const [receiptImportOpen,setReceiptImportOpen]=useState(false)
  const settingsPending=useRef(false)
  const purchaseTrigger=useRef<HTMLButtonElement|null>(null),adjustTrigger=useRef<HTMLButtonElement|null>(null),settingsTrigger=useRef<HTMLButtonElement|null>(null)
  const notify=useNotify(),ask=useQuestion(),quickLock=useRef(false),[quickBusy,setQuickBusy]=useState(false)
  const [shareTarget,setShareTarget]=useState<ShareTarget>(),shareTrigger=useRef<HTMLButtonElement|null>(null)
  const settings=useLiveQuery(()=>planning.settings(),[]),stock=useLiveQuery(()=>planning.stock(),[],[]),ops=useLiveQuery(()=>planning.operations(),[],[]),products=useLiveQuery(()=>catalogue.products(),[],[]),ingredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
  const [confirmedShopping,setConfirmedShopping]=useState<{value:ShoppingPreference;before:typeof settings}>()
  // A newly opened dialog can use the confirmed commit even before LiveQuery
  // publishes it; discard the bridge as soon as the actual record updates.
  if(confirmedShopping&&confirmedShopping.before!==settings)setConfirmedShopping(undefined)
  const notice=useLiveQuery(async()=>notificationFilter?await notifications.db.notifications.get(notificationFilter.id):undefined,[notificationFilter?.id])
  const {batches:readyBatches,meals:readyMeals}=useLiveQuery(()=>planning.readyFoodState(),[],{batches:[],meals:[]})
  const [readyAction,setReadyAction]=useState<{batchId:string;kind:ReadyStockAction}>(),readyTrigger=useRef<HTMLButtonElement|null>(null)
  const expiryFilter=notificationFilter?.type==='expiring_today'?notificationFilter.date:undefined
  const [lastFilterId,setLastFilterId]=useState(notificationFilter?.id)
  if(lastFilterId!==notificationFilter?.id){setLastFilterId(notificationFilter?.id);if(notificationFilter)setExpanded(old=>({...old,[notificationFilter.type==='expiring_today'?'stock':'plan']:true,...(notificationFilter.type==='expiring_today'?{ready:true}:{})}))}
  const disposalRows=readyBatches.flatMap(batch=>batch.disposals?.map(row=>({...row,title:batch.snapshot.title}))??[])
  const historyRows=operationsForDay(ops,selectedHistoryDate),disposalHistory=operationsForDay(disposalRows,selectedHistoryDate)
  const historyCount=historyRows.length+disposalHistory.length,historyLimit=latestHistoryDay([...ops,...disposalRows],today)
  const visibleReady=readyBatches.filter(batch=>batch.remainingServings>0&&(!expiryFilter||batch.expiresOn===expiryFilter))
  function selectHistoryDate(date:string){if(isLocalDate(date)&&date<=historyLimit)setHistoryDate(date===today?undefined:date)}
  const visibleStock=stock.filter(l=>l.state==='active'&&l.remainingQty>0&&(!expiryFilter||l.expiresOn===expiryFilter))
  const stockGroups=new Map<string,{lots:typeof visibleStock;totals:Map<string,number>}>()
  for(const lot of visibleStock){
    let group=stockGroups.get(lot.productId)
    if(!group){group={lots:[],totals:new Map()};stockGroups.set(lot.productId,group)}
    group.lots.push(lot);group.totals.set(lot.unit,(group.totals.get(lot.unit)??0)+lot.remainingQty)
  }

  const horizonDays=settings?.horizonDays??7,meals=useLiveQuery(()=>planning.calendarMeals(today,addDays(today,horizonDays-1)),[today,horizonDays],[])
  // Forecast does not back a suspended mutation draft. Stop observing its
  // seven source tables when shopping is hidden; reopen with fresh reads.
  // useLiveQuery can retain a prior result while dependencies change, so an
  // activation generation identifies the only safe actionable forecast.
  const [forecastActivation,setForecastActivation]=useState({visible:sectionVisible,generation:0})
  const generation=forecastActivation.visible===sectionVisible?forecastActivation.generation:forecastActivation.generation+1
  if(forecastActivation.visible!==sectionVisible)setForecastActivation({visible:sectionVisible,generation})
  const loadedForecast=useLiveQuery(async()=>{
    if(!sectionVisible)return undefined
    const key={generation,today,expectedExpiry}
    try{return {...key,value:await planning.forecast(today,expectedExpiry),error:''}}
    catch(e){return {...key,value:undefined,error:e instanceof Error?e.message:'Расчёт недоступен.'}}
  },[today,expectedExpiry,sectionVisible,generation])
  const forecast=sectionVisible&&loadedForecast?.generation===generation&&loadedForecast.today===today&&loadedForecast.expectedExpiry===expectedExpiry?loadedForecast:undefined,a=useAction()
  const productsById=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]),ingredientsById=useMemo(()=>new Map(ingredients.map(i=>[i.id,i])),[ingredients])
  const name=(id:string)=>productsById.get(id)?.name??id
  const adjustedLot=stock.find(l=>l.id===adjustId)
  function beginReceipt(draft:{kind:ReceiptKind;productId?:string;quantity?:number;allowKindChange?:boolean},trigger:HTMLButtonElement){
    if(purchaseOpen){notify('Продолжите открытый черновик запаса через незавершённые операции.','info');return}
    purchaseTrigger.current=trigger;setPurchaseOpen(draft)
  }
  function beginAdjustment(id:string,quantity:number,trigger:HTMLButtonElement){
    if(adjustId){notify('Продолжите черновик коррекции через незавершённые операции.','info');return}
    adjustTrigger.current=trigger;setAdjustId(id);setAdjustQty(String(quantity/1000));setNote('')
  }

  async function buyIngredient(row:IngredientNetDemand){
    if(quickLock.current||a.busy||!row.additionalShort)return
    quickLock.current=true;setQuickBusy(true)
    try{
      await a.run(()=>planning.purchaseIngredientNeed({key:crypto.randomUUID(),ingredientId:row.ingredientId,date:row.date,quantity:row.additionalShort,unit:row.unit,purchasedOn:today,expectedIngredientExpiry:expectedExpiry}),
        'Куплено: '+ingredientName(row.ingredientId)+' · '+quantityText(row.additionalShort,row.unit)+'.')
    }finally{quickLock.current=false;setQuickBusy(false)}
  }
  const overdue=meals.filter(m=>m.status==='planned'&&m.date<today)
  const genericNeeds=forecast?.value?.ingredientNetDemand??[]
  // Date entry must not unmount a native editor while its new forecast is
  // pending. Retain only the ingredient identities from this activation/day;
  // never reuse its previous quantities, warnings or purchase actions.
  const [expiryEditor,setExpiryEditor]=useState<{generation:number;today:string;ids:string[]}>({generation:-1,today:'',ids:[]})
  const freshExpiryIds=forecast?.value?[...new Set(genericNeeds.map(row=>row.ingredientId))]:undefined
  if(freshExpiryIds&&(expiryEditor.generation!==generation||expiryEditor.today!==today||freshExpiryIds.length!==expiryEditor.ids.length||freshExpiryIds.some((id,index)=>id!==expiryEditor.ids[index]))){
    setExpiryEditor({generation,today,ids:freshExpiryIds})
  }
  const expiryEditorIds=sectionVisible?(freshExpiryIds??(expiryEditor.generation===generation&&expiryEditor.today===today?expiryEditor.ids:[])):[]
  const ingredientSuggestions=forecast?.value?.ingredientPurchaseSuggestions??[]
  const leftoverSuggestions=forecast?.value?.leftoverSuggestions??[]
  const ingredientName=(id:string)=>ingredientsById.get(id)?.name??id
  const mealsById=useMemo(()=>new Map(meals.map(m=>[m.id,m])),[meals])
  const mealNames=(ids:readonly string[])=>[...new Set(ids.map(id=>mealsById.get(id)?.snapshot.title).filter(Boolean))].join(', ')
  const remainingWarnings=forecast?.value?.warnings.filter(w=>w.code!=='select-product')??[]
  const purchaseDates=[...new Set(forecast?.value?.purchases.map(p=>p.date)??[])]
  const homeLots=new Set(ops.filter(isExistingStockReceipt).map(o=>o.id))
  const activeStock=stock.filter(l=>l.state==='active'&&l.remainingQty>0&&(!l.expiresOn||l.expiresOn>=today))
  const {held}=useMemo(()=>directReservations(stock,meals),[stock,meals]),freeQty=(lot:typeof stock[number])=>lot.remainingQty-(held.get(lot.id)??0)
  const sharedLots=new Set(ops.filter(row=>row.kind==='share_in').flatMap(row=>row.lines.map(line=>line.lotId)))
  function shareUnit(id:string){const product=productsById.get(id),ingredient=product?ingredientsById.get(product.ingredientId):undefined;if(!product||!ingredient)return;try{return {product,ingredient,qty:oneStockUnit(product,ingredient)}}catch{return {product,ingredient,qty:0}}}
  function openStockShare(id:string,selectedId:string,trigger:HTMLButtonElement){
    const unit=shareUnit(id);if(!unit)return
    const lots=activeStock.filter(row=>row.productId===id&&row.purchasedOn<=today&&(!row.openedOn||row.openedOn<=today)&&freeQty(row)>0)
      .sort((a,b)=>(a.expiresOn??'9999-12-31').localeCompare(b.expiresOn??'9999-12-31')||a.purchasedOn.localeCompare(b.purchasedOn)||a.id.localeCompare(b.id))
      .map(row=>({id:row.id,label:'Партия от '+displayDate(row.purchasedOn),max:unit.qty?Math.floor(freeQty(row)/unit.qty):0,maxQuantity:freeQty(row),expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'product_stock',productId:id,title:unit.product.name,lots,selectedId,unitLabel:unit.product.purchaseMode==='packaged'?'уп.':'шт.',baseQty:unit.qty,baseUnit:unit.ingredient.baseUnit})
  }
  function openReadyShare(batch:CookedBatchRecord,trigger:HTMLButtonElement){
    const lots=readyBatches.filter(row=>row.id===batch.id||row.recipeId===batch.recipeId&&freeCookedServings(row,readyMeals)>=1&&row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today))
      .sort((a,b)=>(a.expiresOn??'9999-12-31').localeCompare(b.expiresOn??'9999-12-31')||a.cookedDate.localeCompare(b.cookedDate)||a.id.localeCompare(b.id))
      .map(row=>({id:row.id,label:'Партия от '+displayDate(row.cookedDate),max:row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today)?Math.floor(freeCookedServings(row,readyMeals)):0,expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'cooked_batch',title:batch.snapshot.title,lots,selectedId:batch.id,initialPortions:1})
  }
  return <section className={styles.screen} aria-label="Закупки и запасы" aria-busy={a.busy}>
    {notificationFilter&&<Card className={styles.card} aria-label="Фильтр уведомления">
      <div className={styles.headerRow}><h2>{notificationFilter.type==='expiring_today'?'Срок годности':'Потребность в продуктах'} · {notificationFilter.date.split('-').reverse().join('.')}</h2><Button variant="text" onClick={onClearNotificationFilter}>Сбросить фильтр</Button></div>
      {notificationFilter.type==='shopping_needed'&&notice?.payload.type==='shopping_needed'?<><p className={styles.muted}>Сохранённая потребность на дату уведомления</p><ul className={styles.list}>{notice.payload.items.map(item=><li key={item.kind+item.id}><strong>{item.name}</strong><small>{quantityText(item.quantity,item.unit)}</small></li>)}</ul></>:notificationFilter.type==='shopping_needed'?<p>Запись недоступна. Текущий план ниже.</p>:<>
        <p>Партии с остатком и указанной датой годности показаны ниже.</p>
      </>}
    </Card>}
    <div className={`${styles.summary} ${styles.shoppingSummary}`} data-has-generic={expiryEditorIds.length>0}>
      <div className={styles.metric} data-testid="shopping-plan-metric"><span className={styles.metricLabel}>План закупок</span><strong>{forecast?.value?.purchases.length??'—'}</strong><small>Дней покупки: {forecast?.value?purchaseDates.length:'—'}</small>{expiryEditorIds.length>0&&<small>Докупить ингредиенты: {forecast?.value?ingredientSuggestions.length:'—'}</small>}</div>
      <div className={styles.metric} data-testid="shopping-stock-metric"><span className={styles.metricLabel}>Запасы</span><strong>{activeStock.length}</strong><small>Партий без просрочки</small></div>
    </div>

    <div className={styles.shoppingAddRow}>
      <Button data-testid="tour-shopping-buy" icon="add" variant="secondary" onClick={event=>beginReceipt({kind:'purchase',allowKindChange:true},event.currentTarget)}>Добавить покупку</Button>
      <IconButton icon="upload" label="Импорт чека" variant="tonal" onClick={()=>setReceiptImportOpen(true)}/>
    </div>
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}>
      <SectionExpansionItem title="План закупок" heading={<><Icon name="shopping"/><span>План закупок</span></>} headerTestId="tour-shopping-plan" open={expanded.plan} onToggle={()=>toggle('plan')} action={<IconButton density="card" icon="settings" label="Дни покупок" variant="tonal" aria-haspopup="dialog" onClick={event=>{settingsTrigger.current=event.currentTarget;setSettingsOpen(true)}}/>}>
      <p className={styles.muted}>План закупок не меняет остатки. Отметьте покупку, когда купите продукты.</p>
      {settings&&<small className={styles.muted}>Период: {settings.horizonDays} дней · {settings.shoppingWeekdays.length?weekdays.filter(d=>settings.shoppingWeekdays.includes(d.id)).map(d=>d.label).join(", "):"Дни не выбраны"}</small>}
      {overdue.length>0&&<p role="status" className={styles.warning}>Есть {overdue.length} прошлых неподтверждённых событий. Перенесите или подтвердите их в «Рационе»; они не превращены в сегодняшние покупки.</p>}
      {forecast?.error&&<p role="alert" className={styles.error}>{forecast.error}</p>}
      {expiryEditorIds.length>0&&<section className={styles.panel} aria-label="Ингредиенты без выбранного товара">
        <div className={styles.headerRow}><h3>Что нужно по рецептам</h3><InfoBadgePopover label="Без товара">Кнопка корзины сразу добавляет указанное количество в запасы как покупку без марки. Сначала учитываем запланированные блюда и то, что уже есть дома. Количество в рецепте не значит, что всё нужно покупать. Сам план не меняет запасы.</InfoBadgePopover></div>
        <ExpansionItem heading={<>Уточнить срок годности будущих покупок</>}><p className={styles.muted}>Укажите срок годности, если знаете его. Это поможет понять, можно ли купить всё за один раз. Запасы не изменятся.</p>
          {expiryEditorIds.map(id=><FloatingLabel key={id} caption={<>{ingredientName(id)}</>}><input aria-label={'Ожидаемый срок годности — '+ingredientName(id)} type="date" value={expectedExpiry[id]??''} onChange={event=>{const value=event.target.value;setExpectedExpiry(previous=>Object.fromEntries([...Object.entries(previous).filter(([key])=>key!==id),...(value?[[id,value]]:[])]))}}/>
          </FloatingLabel>)}
        </ExpansionItem>
        {genericNeeds.length>0&&<>{ingredientSuggestions.length>0?<section className={styles.groupList} aria-label="Сколько докупить по ингредиентам"><h4>Сколько докупить</h4>
          <ul className={styles.list}>{ingredientSuggestions.map(row=><li key={JSON.stringify([row.buyOn,row.ingredientId,row.unit,row.neededBy])}>
            <div className={styles.headerRow}><strong>{ingredientName(row.ingredientId)} · {quantityText(row.quantity,row.unit)}</strong><Badge tone="info">{row.evidence==='conditional'?(row.dates.length>1?'Если годен до '+displayDate(row.neededBy):'Срок неизвестен'):row.evidence==='insufficient-date'?'Нужна свежая покупка':row.evidence==='catalogue'?(row.dates.length>1?'Можно купить вместе по сроку хранения':'Срок по данным товара'):row.dates.length>1?'Можно купить вместе':'Срок известен'}</Badge></div>
            <small>{row.dates.length>1?'Дни приготовления: ': 'Нужно к: '}{row.dates.map(displayDate).join(', ')} · {mealNames(row.mealIds)}</small>
            <span>{row.evidence==='entered-date'?'Можно купить '+displayDate(row.buyOn)+', если срок годности действительно до '+displayDate(row.expiresOn!)+'.':
              row.evidence==='catalogue'?'Вариант покупки '+displayDate(row.buyOn)+'; срок по каталогу до '+displayDate(row.expiresOn!)+'. Проверьте срок на упаковке.':
              row.evidence==='insufficient-date'?'Указанный срок '+displayDate(row.expiresOn!)+' истекает до этой даты. Нужна отдельная свежая покупка к '+displayDate(row.neededBy)+'.':
              row.dates.length>1?'Можно объединить '+displayDate(row.buyOn)+' только если ингредиент будет годен до '+displayDate(row.neededBy)+'. Иначе купите отдельно к датам.':'Купите к '+displayDate(row.neededBy)+'; срок хранения неизвестен.'}</span>
            {row.needsExtraShoppingDay&&<small className={styles.warning}>Понадобится купить ещё: {displayDate(row.buyOn)}.</small>}
            {row.catalogueProductIds?.length&&<small>Подходящие товары по сроку хранения: {row.catalogueProductIds.map(name).join(', ')}</small>}
          </li>)}</ul>
        </section>:<p className={styles.muted}>{genericNeeds.some(row=>row.coveredRequiringProduct)?'Ингредиентов хватит, если выбрать подходящие товары.':'По плану ингредиентов хватает.'} Проверьте сроки и не забудьте запланированные покупки.</p>}
        <ExpansionItem open heading={<>Что нужно по дням</>}><ul className={styles.list}>{genericNeeds.map(row=>{
          const details=forecastNeedDetails(row),badge=forecastNeedBadge(row)
          return <li key={JSON.stringify([row.date,row.ingredientId,row.unit])}>
            <strong>{ingredientName(row.ingredientId)} · {quantityText(row.quantity,row.unit)}</strong><small>{displayDate(row.date)} · Приготовлений: {row.mealIds.length} · {mealNames(row.mealIds)}</small>
            {details.coverage&&<small><span className={styles.srOnly}>В наличии из необходимого: </span><span>{details.coverage}</span></small>}
            {details.freshness&&<small>{details.freshness}</small>}
            {details.shortage&&<small>{details.shortage}</small>}
            {row.coveredRequiringProduct>0&&<small>Нужно выбрать товар: {quantityText(row.coveredRequiringProduct,row.unit)}.</small>}
            <div className={styles.quickIngredientRow}><Badge tone={badge.tone}>{badge.text}</Badge>
              {row.additionalShort>0&&<IconButton density="card" icon="shopping" label={'Купить '+ingredientName(row.ingredientId)+' · '+quantityText(row.additionalShort,row.unit)} disabled={a.busy||quickBusy} onClick={()=>void buyIngredient(row)}/>}
            </div>
          </li>
        })}</ul></ExpansionItem></>}
      </section>}
      {leftoverSuggestions.length>0&&<section className={styles.panel} aria-label="Варианты с готовыми порциями"><h3>Можно использовать готовые порции</h3><p className={styles.muted}>Можно выбрать готовое блюдо вместо новой готовки. Пока план закупок не изменился.</p><ul className={styles.list}>{leftoverSuggestions.map(row=><li key={row.mealId}><strong>{mealNames([row.mealId])} · {fmt(row.servings)} порц.</strong><small>{displayDate(row.date)} · готовая партия годна до {displayDate(row.expiresOn)}</small></li>)}</ul></section>}
      {!forecast?<p>Расчёт…</p>:forecast.value&&<>{forecast.value.purchases.length===0?<p className={styles.emptyState}>{genericNeeds.length>0?'Выбранные товары докупать не нужно. Ингредиенты без товара показаны выше.':'Закупок в периоде нет. Проверьте неполные расчёты и предупреждения ниже.'}</p>:<div className={styles.groupList}>{purchaseDates.map(date=><section key={date} className={styles.day}><div className={styles.headerRow}><h3>{displayDate(date)}</h3><Badge tone="neutral" icon="shopping">Позиций: {forecast.value!.purchases.filter(p=>p.date===date).length}</Badge></div><ul className={styles.list}>{forecast.value!.purchases.filter(p=>p.date===date).map(p=><li key={`${p.date}:${p.productId}`}><strong className={styles.itemTitle}>{name(p.productId)}</strong><small>{p.packCount!==undefined?`${p.packCount} уп. · `:''}{quantityText(p.purchaseQty,p.unit)} · нужно {quantityText(p.neededQty,p.unit)} к {displayDate(p.neededBy)}</small><Button variant="tonal" icon="add" aria-label="Заполнить форму покупки" onClick={event=>beginReceipt({kind:'purchase',productId:p.productId,quantity:p.purchaseQty},event.currentTarget)}>Внести покупку</Button></li>)}</ul></section>)}</div>}
      {remainingWarnings.length>0&&<div className={styles.groupList}><div className={styles.headerRow}><h3>Проверьте перед покупкой</h3><Badge tone="info" icon="error">{remainingWarnings.length}</Badge></div><ul className={styles.list}>{remainingWarnings.map((w,i)=><li key={i}><Badge tone={w.code==='shortage'||w.code==='expiry-shortage'||w.code==='buy-earlier'?'error':'info'} icon="error">{w.code==='shortage'||w.code==='expiry-shortage'||w.code==='buy-earlier'?'Не хватает':w.code==='expired-stock'?'Просрочено':'Проверка'}</Badge><strong>{displayDate(w.date)}{w.productId?` · ${name(w.productId)}`:''}</strong><span>{w.code==='shortage'&&meals.some(m=>m.id===w.mealId&&m.directProduct)?'Не хватает количества в выбранной партии. Проверьте запас или измените план.':warningText[w.code]} {w.qty!==undefined&&w.productId&&(()=>{const p=products.find(x=>x.id===w.productId),unit=ingredients.find(x=>x.id===p?.ingredientId)?.baseUnit;return unit?quantityText(w.qty,unit):''})()}{w.suggestedShoppingDate?` Дополнительная покупка: ${displayDate(w.suggestedShoppingDate)}.`:''}</span></li>)}</ul></div>}
      <Button variant="text" icon="chevron" onClick={()=>setShowResiduals(!showResiduals)} aria-expanded={showResiduals}>{showResiduals?'Скрыть':'Показать'} прогноз остатков по дням</Button>{showResiduals&&<div className={styles.dayGrid}>{forecast.value.days.map(d=><div key={d.date} className={styles.panel}><strong>{displayDate(d.date)}</strong>{Object.entries(d.remaining).filter(([id,q])=>q>0||d.coverage.some(c=>c.productId===id)).map(([id,q])=>{const p=products.find(x=>x.id===id),unit=ingredients.find(i=>i.id===p?.ingredientId)?.baseUnit;return unit?<span key={id}>{name(id)}: {quantityText(q,unit)}{d.expired[id]?` (просрочено ${quantityText(d.expired[id]!,unit)})`:''}</span>:null})}</div>)}</div>}</>}
      </SectionExpansionItem>
    </Card>
    {settingsOpen&&<EntityDialogShell title="Дни покупок" closeLabel="Закрыть дни покупок" returnFocusRef={settingsTrigger} dirtyOnClose={false} beforeClose={()=>{if(settingsPending.current){notify('Дождитесь сохранения настроек.','info');return false}return true}} operation={{enabled:false}} onCancel={()=>setSettingsOpen(false)}>{close=>settings?<ShoppingPreferences initial={confirmedShopping?.value??settings} close={close} blocked={a.busy} pendingRef={settingsPending} onCommitted={value=>setConfirmedShopping({value,before:settings})}/>:<p role="status">Загрузка настроек…</p>}</EntityDialogShell>}
    {receiptImportOpen&&<ReceiptImportDialog onClose={()=>setReceiptImportOpen(false)}/>}
    {purchaseOpen&&<StockReceiptDialog title="Добавить покупку" allowKindChange={purchaseOpen.allowKindChange} initialKind={purchaseOpen.kind} initialProductId={purchaseOpen.productId} initialQuantity={purchaseOpen.quantity} returnFocusRef={purchaseTrigger} onCancel={()=>setPurchaseOpen(undefined)} onSaved={()=>setPurchaseOpen(undefined)}/>}
    {a.error&&<p className={styles.error}>{a.error}</p>}
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}><SectionExpansionItem title="В наличии" heading={<><Icon name="products"/><span>В наличии</span><Badge>{visibleStock.length}</Badge></>} description={'Партий: '+fmt(visibleStock.length)} open={expanded.stock} onToggle={()=>toggle('stock')}>{visibleStock.length===0?<p className={styles.emptyState}>{expiryFilter?'Нет партий с остатком на эту дату.':'Запас пуст. Подтвердите первую покупку.'}</p>:<div className={styles.groupList}>{[...stockGroups].map(([id,group])=><ExpansionItem key={id} className={styles.day} data-testid="stock-product-group" open={Boolean(expiryFilter)} heading={<span className={styles.stockGroupHeading}><span className={styles.stockGroupName} role="heading" aria-level={3}>{name(id)}</span><span className={styles.stockGroupTotals}>{[...group.totals].map(([unit,qty])=><Badge key={unit} aria-label={'Всего '+quantityText(qty,unit)}>{quantityText(qty,unit)}</Badge>)}</span></span>}><ul className={styles.list}>{group.lots.map(l=><li key={l.id}><div className={styles.headerRow}><div className={styles.headingGroup}>{(!l.expiresOn||l.expiresOn>=today)&&l.purchasedOn<=today&&(!l.openedOn||l.openedOn<=today)&&freeQty(l)>0&&shareUnit(l.productId)&&<IconButton density="card" icon="share" label="Поделиться" disabled={a.busy||Boolean(shareTarget)} onClick={event=>openStockShare(l.productId,l.id,event.currentTarget)}/>}<strong className={styles.itemTitle}>{name(l.productId)} · {quantityText(l.remainingQty,l.unit)}</strong></div><Badge tone={l.state==='discarded'?'neutral':l.expiresOn&&l.expiresOn<today?'error':l.remainingQty>0?'success':'neutral'} icon={l.state==='discarded'?'close':l.expiresOn&&l.expiresOn<today?'error':'products'}>{l.state==='discarded'?'Списано':l.expiresOn&&l.expiresOn<today?'Просрочено':l.remainingQty>0?'В запасе':'Исчерпано'}</Badge></div><small>{sharedLots.has(l.id)?'Получено через QR · исходная покупка':homeLots.has(l.id)?'Добавлено':'Куплено'} {displayDate(l.purchasedOn)} · {l.expiresOn?`годен до ${displayDate(l.expiresOn)}`:'срок не указан'}{l.state==='discarded'?' · списано':l.expiresOn&&l.expiresOn<today?' · просрочено':''}</small>{l.state==='active'&&<div className={styles.actions}><Button icon="edit" variant="tonal" disabled={a.busy} onClick={event=>beginAdjustment(l.id,l.remainingQty,event.currentTarget)} aria-label="Коррекция остатка">Коррекция</Button><Button variant="text" icon="delete" disabled={a.busy||adjustId===l.id} onClick={async()=>{if(await ask({title:'Списать остаток партии?',message:quantityText(l.remainingQty,l.unit)+' будет списано; история сохранится.',confirmLabel:'Списать',cancelLabel:'Оставить запас'}))void a.run(()=>planning.adjust({key:crypto.randomUUID(),lotId:l.id,remainingQty:0,discard:true}),'Партия списана.')}} aria-label="Списать остаток">Списать</Button></div>}
</li>)}</ul></ExpansionItem>)}</div>}</SectionExpansionItem></Card>
    <ReadyStock batches={visibleReady} meals={readyMeals} today={today} expanded={expanded.ready} onToggle={()=>toggle('ready')} blocked={a.busy||Boolean(shareTarget)||Boolean(readyAction)} onAction={(batch,kind,trigger)=>{readyTrigger.current=trigger;setReadyAction({batchId:batch.id,kind})}} onShare={openReadyShare}/>
    {readyAction&&<ReadyStockAmountDialog batch={readyBatches.find(batch=>batch.id===readyAction.batchId)} meals={readyMeals} today={today} kind={readyAction.kind} returnFocusRef={readyTrigger} onDone={()=>setReadyAction(undefined)}/>}
    {shareTarget&&<ShareDialog target={shareTarget} returnFocusRef={shareTrigger} onDone={()=>setShareTarget(undefined)}/>}
    {adjustId&&<EntityDialogShell title="Коррекция остатка" returnFocusRef={adjustTrigger} operation={{status:a.busy?'running':'draft'}} onCancel={()=>{setAdjustId('');setAdjustQty('');setNote('')}}>{close=><form className={styles.screen} noValidate onChange={e=>a.refresh(e.currentTarget,e.target,purchaseNames)} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget;if(!a.validate(form,purchaseNames))return
      let remainingQty:number
      try{remainingQty=amountInput(adjustQty);if(!adjustedLot||adjustedLot.state!=='active')throw new Error('Партия недоступна.');if(remainingQty>adjustedLot.initialQty)throw new Error('Остаток выше исходного количества.')}
      catch(error){a.fail(error instanceof Error?error.message:'Проверьте остаток.',form,form.elements.namedItem('remaining') as HTMLElement);return}
      void a.run(async()=>{await planning.adjust({key:crypto.randomUUID(),lotId:adjustId,remainingQty,note:note.trim()||undefined});setAdjustId('')},'Остаток откорректирован.',message=>{if(/остаток|количество/i.test(message))return stockFieldError(form,message,'remaining')})}}>{adjustedLot&&<p>{name(adjustedLot.productId)} · {quantityText(adjustedLot.remainingQty,adjustedLot.unit)}</p>}<FloatingLabel caption={<><RequiredText>Новый остаток</RequiredText></>}><input name="remaining" required inputMode="decimal" value={adjustQty} onChange={e=>setAdjustQty(e.target.value)}/></FloatingLabel><FloatingLabel caption={<>Причина</>}><input value={note} onChange={e=>setNote(e.target.value)}/></FloatingLabel><div className={styles.actions}><Button icon="check" disabled={a.busy} type="submit" aria-label="Сохранить коррекцию остатка">Сохранить</Button><Button variant="text" onClick={close}>Отмена</Button></div></form>}</EntityDialogShell>}
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}>
      <SectionExpansionItem title="История запасов" heading={<><Icon name="recipes"/><span>История запасов</span><Badge><span data-testid="stock-journal-count">{fmt(historyCount)}</span></Badge></>} description={'Операций за выбранный день: '+fmt(historyCount)} open={expanded.history} onToggle={()=>toggle('history')}>
      <DateNavigation selected={selectedHistoryDate} today={today} latest={historyLimit} onChange={selectHistoryDate} compact groupLabel="Выбор дня истории" previousLabel="Предыдущий день истории" nextLabel="Следующий день истории" dateLabel="Дата истории запасов" titleTestId="history-date-title"/>
      {selectedHistoryDate!==today&&<Button variant="text" onClick={()=>setHistoryDate(undefined)}>Сегодня</Button>}
      {historyCount===0?<p className={styles.emptyState}>Нет операций за выбранный день.</p>:<ul className={styles.list}>{historyRows.map(o=>{
        const reason=reversalReason(o,ops,stock)
        return <li key={o.id}>
          <div className={styles.journalHeader}><strong>{operationLabel(o)} · {new Date(o.occurredAt).toLocaleString('ru-RU')}</strong>{o.kind!=='reversal'&&reason&&<InfoBadgePopover variant="question" label="Почему нельзя отменить операцию">{reason}</InfoBadgePopover>}</div>
          {o.lines.map(l=><small key={l.lotId}>{name(l.productId)}: {quantityText(l.beforeQty,l.unit)} → {quantityText(l.afterQty,l.unit)}</small>)}
          {o.note&&!(isExistingStockReceipt(o)&&o.note==='Запас дома')&&<small>{o.note}</small>}
          {o.kind!=='reversal'&&!reason&&<Button variant="text" icon="repeat" disabled={a.busy} onClick={async()=>{if(await ask({title:'Отменить ошибочную операцию?',message:'Будет добавлена новая обратная запись; история сохранится.',confirmLabel:'Отменить операцию',cancelLabel:'Оставить операцию'}))void a.run(()=>planning.reverseOperation({key:crypto.randomUUID(),operationId:o.id}),'Обратная операция записана.') }}>Отменить операцию</Button>}
        </li>
      })}{disposalHistory.map(row=><li key={'ready-discard:'+row.id}><strong>Списано готовое блюдо · {new Date(row.occurredAt).toLocaleString('ru-RU')}</strong><small>{row.title}: {fmt(row.servings)} порций</small></li>)}</ul>}
      </SectionExpansionItem>
    </Card>
  </section>
}
