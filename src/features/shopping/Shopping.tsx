import {useInitialSectionReady} from '../../ui/SectionSkeleton'
import {ReadyStock,ReadyStockAmountDialog,type ReadyStockAction} from './ReadyStock'
import type {CookedBatchRecord} from '../../infrastructure/planning/types'
import {freeCookedServings} from '../../infrastructure/sharing/snapshots'
import {productPresentation} from '../../i18n/content/products'
import {planningFailureField,PlanningDetailError} from '../../infrastructure/planning/failures'
import {useLocale} from '../../i18n/react'
import {message,messageWith,localizedValue,renderMessage,type MessageInput} from '../../i18n/message'
import {planningFailureMessage} from '../../i18n/planningFailure'
import {createTranslator,formatCivilDate} from '../../i18n/translate'
import {ingredientPresentation} from '../../i18n/content/ingredients'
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
import {addDays,isLocalDate,directReservations,type IngredientNetDemand,type Weekday} from '../../domain/forecast'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { planning, reversalReasonCode } from '../../infrastructure/planning/repository'
import { isExistingStockReceipt, operationLabelCode } from '../../infrastructure/planning/operationLabels'
import { amountInput, useAction, useCurrentLocalDate, weekdays as legacyWeekdays,displayDate as formatPlanningDate,fmt as formatPlanningNumber,quantityText as formatPlanningQuantity } from '../planning/common'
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
function stockFieldError(form:HTMLFormElement,message:string,field?:string,description:MessageInput=message){
  const name=field??(/срок годности/i.test(message)?'expires':/покупк.*будущ/i.test(message)?'purchased':/количество/i.test(message)?'quantity':/товар|единиц/i.test(message)?'product':undefined)
  const target=name?form.elements.namedItem(name):undefined
  if(target instanceof HTMLElement){markFieldError(form,target,description);return true}
  return false
}
type ShoppingPreference={shoppingWeekdays:readonly Weekday[];horizonDays:number}
function ShoppingPreferences({initial,close,blocked,pendingRef,onCommitted,weekdays}:{initial:ShoppingPreference;close:()=>void;blocked:boolean;pendingRef:{current:boolean};onCommitted:(value:ShoppingPreference)=>void;weekdays:readonly {id:Weekday;label:string}[]}){
 const {t}=useLocale()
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
    if(id===latest.current){pendingRef.current=false;onCommitted(next);notify(message('shopping.settingsUpdated'));if(mounted.current)setPending(false)}
   }catch(error){
    if(id===latest.current){pendingRef.current=false;onCommitted(committed.current);if(mounted.current){setRequested(committed.current);setPending(false)}notifyError(message('shopping.settingsSaveError'),error)}else claimError(error)
   }
  })
 }
 return <div className={styles.screen}>
  <fieldset><legend>{t('shopping.whenToBuy')}</legend><div className={styles.weekdays}>{weekdays.map(d=><label key={d.id} className={styles.check}><input data-testid="shopping.days.weekday" type="checkbox" disabled={blocked} checked={requested.shoppingWeekdays.includes(d.id)} onChange={e=>choose({...requested,shoppingWeekdays:e.target.checked?[...requested.shoppingWeekdays,d.id]:requested.shoppingWeekdays.filter(w=>w!==d.id)})}/>{d.label}</label>)}</div></fieldset>
  <FloatingLabel caption={<>{t('shopping.shoppingPeriod')}</>}><select data-testid="shopping.shopping.shoppingPeriod" disabled={blocked} value={requested.horizonDays} onChange={e=>choose({...requested,horizonDays:Number(e.target.value)})}><option value={7}>{t('shopping.day7')}</option><option value={14}>{t('shopping.day14')}</option><option value={31}>{t('shopping.day31')}</option></select></FloatingLabel>
  {pending&&<p role="status">{t('shopping.settingsSaving')}</p>}
  <Button data-testid="shopping.shopping.done" onClick={close} disabled={blocked||pending}>{t('settings.done')}</Button>
 </div>
}
export function Shopping({notificationFilter,onClearNotificationFilter}:{notificationFilter?:NotificationRoute;onClearNotificationFilter?:()=>void}={}){
  const sectionVisible=useOperationVisibility()
  const {locale,t}=useLocale()
  const legacyT=createTranslator('ru')
  const purchaseNames={product:legacyT('shopping.productField'),quantity:legacyT('shopping.quantityField'),purchased:legacyT('shopping.purchasedField'),expires:legacyT('shopping.expiryField'),remaining:legacyT('shopping.remainingField')}
  const displayDate=(date:string)=>formatPlanningDate(date,locale)
  const fmt=(value:number)=>formatPlanningNumber(value,locale)
  const quantityText=(quantity:number,unit:string)=>formatPlanningQuantity(quantity,unit,locale)
  const weekdays=legacyWeekdays.map(day=>{const name=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2024,0,day.id)));return {...day,label:name[0]!.toLocaleUpperCase(locale)+name.slice(1)}})
  const today=useCurrentLocalDate();const [adjustId,setAdjustId]=useState(''),[adjustQty,setAdjustQty]=useState(''),[note,setNote]=useState(''),[showResiduals,setShowResiduals]=useState(false)
  const [expanded,setExpanded]=useState({plan:notificationFilter?.type==='shopping_needed',stock:notificationFilter?.type==='expiring_today',history:false,ready:notificationFilter?.type==='expiring_today'})
  const toggle=(id:keyof typeof expanded)=>setExpanded(old=>({...old,[id]:!old[id]}))
  const [historyDate,setHistoryDate]=useState<string>()
  const selectedHistoryDate=historyDate??today
  const [expectedExpiry,setExpectedExpiry]=useState<Record<string,string>>({})
  const [purchaseOpen,setPurchaseOpen]=useState<{kind:ReceiptKind;productId?:string;quantity?:number;allowKindChange?:boolean}>(),[settingsOpen,setSettingsOpen]=useState(false)
  const [receiptImportOpen,setReceiptImportOpen]=useState(false)
  const purchaseTrigger=useRef<HTMLButtonElement|null>(null),adjustTrigger=useRef<HTMLButtonElement|null>(null),settingsTrigger=useRef<HTMLButtonElement|null>(null)
  const settingsPending=useRef(false)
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
    catch(e){return {...key,value:undefined,error:planningFailureMessage(e)??message('shopping.forecastError')}}
  },[today,expectedExpiry,sectionVisible,generation])
  const forecast=sectionVisible&&loadedForecast?.generation===generation&&loadedForecast.today===today&&loadedForecast.expectedExpiry===expectedExpiry?loadedForecast:undefined,a=useAction()
  const productsById=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]),ingredientsById=useMemo(()=>new Map(ingredients.map(i=>[i.id,i])),[ingredients])
  const name=(id:string)=>{const product=productsById.get(id);return product?productPresentation(product,ingredientsById.get(product.ingredientId),locale).name:id}
  const adjustedLot=stock.find(l=>l.id===adjustId)
  function beginReceipt(draft:{kind:ReceiptKind;productId?:string;quantity?:number;allowKindChange?:boolean},trigger:HTMLButtonElement){
    if(purchaseOpen){notify(message('shopping.receiptDraft'),'info');return}
    purchaseTrigger.current=trigger;setPurchaseOpen(draft)
  }
  function beginAdjustment(id:string,quantity:number,trigger:HTMLButtonElement){
    if(adjustId){notify(message('shopping.adjustDraft'),'info');return}
    adjustTrigger.current=trigger;setAdjustId(id);setAdjustQty(String(quantity/1000));setNote('')
  }

  async function buyIngredient(row:IngredientNetDemand){
    if(quickLock.current||a.busy||!row.additionalShort)return
    quickLock.current=true;setQuickBusy(true)
    try{
      await a.run(()=>planning.purchaseIngredientNeed({key:crypto.randomUUID(),ingredientId:row.ingredientId,date:row.date,quantity:row.additionalShort,unit:row.unit,purchasedOn:today,expectedIngredientExpiry:expectedExpiry}),
        messageWith('shopping.bought',{name:localizedValue((_t,locale)=>{const item=ingredientsById.get(row.ingredientId);return item?ingredientPresentation(item,locale).name:row.ingredientId}),quantity:localizedValue((_t,locale)=>formatPlanningQuantity(row.additionalShort,row.unit,locale))}))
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
  const ingredientName=(id:string)=>{const item=ingredientsById.get(id);return item?ingredientPresentation(item,locale).name:id}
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
      .map(row=>({id:row.id,presentation:{kind:'purchased-date' as const,date:row.purchasedOn},max:unit.qty?Math.floor(freeQty(row)/unit.qty):0,maxQuantity:freeQty(row),expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'product_stock',productId:id,title:unit.product.name,lots,selectedId,purchaseMode:unit.product.purchaseMode,baseQty:unit.qty,baseUnit:unit.ingredient.baseUnit})
  }
  function openReadyShare(batch:CookedBatchRecord,trigger:HTMLButtonElement){
    const lots=readyBatches.filter(row=>row.id===batch.id||row.recipeId===batch.recipeId&&freeCookedServings(row,readyMeals)>=1&&row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today))
      .sort((a,b)=>(a.expiresOn??'9999-12-31').localeCompare(b.expiresOn??'9999-12-31')||a.cookedDate.localeCompare(b.cookedDate)||a.id.localeCompare(b.id))
      .map(row=>({id:row.id,presentation:{kind:'cooked-date' as const,date:row.cookedDate},max:row.cookedDate<=today&&(!row.expiresOn||row.expiresOn>=today)?Math.floor(freeCookedServings(row,readyMeals)):0,expiresOn:row.expiresOn}))
    shareTrigger.current=trigger;setShareTarget({kind:'cooked_batch',title:batch.snapshot.title,lots,selectedId:batch.id,initialPortions:1})
  }
  const initialReady=useInitialSectionReady(Boolean(settings&&forecast))
  return <section data-section-content data-section-ready={initialReady} className={styles.screen} aria-label={t('shopping.title')} aria-busy={a.busy}>
    {notificationFilter&&<Card className={styles.card} aria-label={t('shopping.filter')}>
      <div className={styles.headerRow}><h2>{notificationFilter.type==='expiring_today'?t('shopping.expiry'):t('shopping.foodNeed')} · {formatCivilDate(locale,notificationFilter.date,{day:'2-digit',month:'2-digit',year:'numeric'})}</h2><Button data-testid="shopping.shopping.resetFilter" variant="text" onClick={onClearNotificationFilter}>{t('shopping.resetFilter')}</Button></div>
      {notificationFilter.type==='shopping_needed'&&notice?.payload.type==='shopping_needed'?<><p className={styles.muted}>{t('shopping.savedNeed')}</p><ul className={styles.list}>{notice.payload.items.map(item=><li key={item.kind+item.id}><strong>{item.name}</strong><small>{quantityText(item.quantity,item.unit)}</small></li>)}</ul></>:notificationFilter.type==='shopping_needed'?<p>{t('shopping.missingNotice')}</p>:<>
        <p>{t('shopping.expiryFilterHint')}</p>
        {readyBatches.filter(batch=>batch.remainingServings>0&&batch.expiresOn===expiryFilter).map(batch=><div key={batch.id} className={styles.panel}><strong>{batch.snapshot.title}</strong><small>{t('shopping.readyBatch',{count:batch.remainingServings})}</small></div>)}
      </>}
    </Card>}
    <div className={`${styles.summary} ${styles.shoppingSummary}`} data-has-generic={expiryEditorIds.length>0}>
      <div className={styles.metric} data-testid="shopping-plan-metric"><span className={styles.metricLabel}>{t('shopping.plan')}</span><strong>{forecast?.value?.purchases.length??'—'}</strong><small>{forecast?.value?t('shopping.purchaseDays',{count:purchaseDates.length}):t('shopping.purchaseDaysPending')}</small>{expiryEditorIds.length>0&&<small>{forecast?.value?t('shopping.ingredientsToBuy',{count:ingredientSuggestions.length}):t('shopping.ingredientsToBuyPending')}</small>}</div>
      <div className={styles.metric} data-testid="shopping-stock-metric"><span className={styles.metricLabel}>{t('shopping.stock')}</span><strong>{activeStock.length}</strong><small>{t('shopping.unexpiredLots')}</small></div>
    </div>

    <div className={styles.shoppingAddRow}>
      <Button data-testid="tour-shopping-buy" icon="add" variant="secondary" onClick={event=>beginReceipt({kind:'purchase',allowKindChange:true},event.currentTarget)}>{t('shopping.addPurchase')}</Button>
      <IconButton data-testid="shopping.receipt.import" icon="upload" label={t('shopping.receiptImport')} variant="tonal" onClick={()=>setReceiptImportOpen(true)}/>
    </div>
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}>
      <SectionExpansionItem title={t('shopping.plan')} heading={<><Icon name="shopping"/><span>{t('shopping.plan')}</span></>} headerTestId="tour-shopping-plan" open={expanded.plan} onToggle={()=>toggle('plan')} action={<IconButton data-testid="shopping.forecast.settings" density="card" icon="settings" label={t('shopping.shoppingDays')} variant="tonal" aria-haspopup="dialog" onClick={event=>{settingsTrigger.current=event.currentTarget;setSettingsOpen(true)}}/>}>
      <p className={styles.muted}>{t('shopping.planHint')}</p>
      {settings&&<small className={styles.muted}>{t('shopping.periodSummary',{count:settings.horizonDays,days:settings.shoppingWeekdays.length?weekdays.filter(d=>settings.shoppingWeekdays.includes(d.id)).map(d=>d.label).join(', '):t('shopping.noDays')})}</small>}
      {overdue.length>0&&<p role="status" className={styles.warning}>{t('shopping.overdue',{count:overdue.length})}</p>}
      {forecast?.error&&<p role="alert" className={styles.error}>{renderMessage(t,forecast.error)}</p>}
      {expiryEditorIds.length>0&&<section className={styles.panel} aria-label={t('shopping.ingredientsWithoutProduct')}>
        <div className={styles.headerRow}><h3>{t('shopping.recipeNeeds')}</h3><InfoBadgePopover label={t('shopping.withoutProduct')}>{t('shopping.genericHint')}</InfoBadgePopover></div>
        <ExpansionItem data-testid="shopping.shopping.clarifyExpiry" heading={<>{t('shopping.clarifyExpiry')}</>}><p className={styles.muted}>{t('shopping.clarifyExpiryHint')}</p>
          {expiryEditorIds.map(id=><FloatingLabel key={id} caption={<>{ingredientName(id)}</>}><input data-testid="shopping.shopping.expectedExpiry" aria-label={t('shopping.expectedExpiry',{name:ingredientName(id)})} type="date" value={expectedExpiry[id]??''} onChange={event=>{const value=event.target.value;setExpectedExpiry(previous=>Object.fromEntries([...Object.entries(previous).filter(([key])=>key!==id),...(value?[[id,value]]:[])]))}}/>
          </FloatingLabel>)}
        </ExpansionItem>
        {genericNeeds.length>0&&<>{ingredientSuggestions.length>0?<section className={styles.groupList} aria-label={t('shopping.howMuchIngredients')}><h4>{t('shopping.howMuch')}</h4>
          <ul className={styles.list}>{ingredientSuggestions.map(row=><li key={JSON.stringify([row.buyOn,row.ingredientId,row.unit,row.neededBy])}>
            <div className={styles.headerRow}><strong>{ingredientName(row.ingredientId)} · {quantityText(row.quantity,row.unit)}</strong><Badge tone="info">{row.evidence==='conditional'?(row.dates.length>1?t('shopping.goodUntil',{date:displayDate(row.neededBy)}):t('shopping.unknownExpiry')):row.evidence==='insufficient-date'?t('shopping.freshPurchase'):row.evidence==='catalogue'?(row.dates.length>1?t('shopping.catalogueShelfTogether'):t('shopping.catalogueShelf')):row.dates.length>1?t('shopping.buyTogether'):t('shopping.knownExpiry')}</Badge></div>
            <small>{t(row.dates.length>1?'shopping.cookingDays':'shopping.needDate',{dates:row.dates.map(displayDate).join(', '),meals:mealNames(row.mealIds)})}</small>
            <span>{row.evidence==='entered-date'?t('shopping.buyEntered',{buy:displayDate(row.buyOn),expiry:displayDate(row.expiresOn!)}):
              row.evidence==='catalogue'?t('shopping.buyCatalogue',{buy:displayDate(row.buyOn),expiry:displayDate(row.expiresOn!)}):
              row.evidence==='insufficient-date'?t('shopping.buyInsufficient',{expiry:displayDate(row.expiresOn!),needed:displayDate(row.neededBy)}):
              row.dates.length>1?t('shopping.buyConditional',{buy:displayDate(row.buyOn),needed:displayDate(row.neededBy)}):t('shopping.buyUnknown',{needed:displayDate(row.neededBy)})}</span>
            {row.needsExtraShoppingDay&&<small className={styles.warning}>{t('shopping.extraDay',{date:displayDate(row.buyOn)})}</small>}
            {row.catalogueProductIds?.length&&<small>{t('shopping.suitableProducts',{products:row.catalogueProductIds.map(name).join(', ')})}</small>}
          </li>)}</ul>
        </section>:<p className={styles.muted}>{t(genericNeeds.some(row=>row.coveredRequiringProduct)?'shopping.enoughConditional':'shopping.enough')}</p>}
        <ExpansionItem data-testid="shopping.shopping.dailyNeeds" open heading={<>{t('shopping.dailyNeeds')}</>}><ul className={styles.list}>{genericNeeds.map(row=>{
          const details=forecastNeedDetails(row,locale),badge=forecastNeedBadge(row,locale)
          return <li key={JSON.stringify([row.date,row.ingredientId,row.unit])}>
            <strong>{ingredientName(row.ingredientId)} · {quantityText(row.quantity,row.unit)}</strong><small>{t('shopping.dailyMealCount',{date:displayDate(row.date),count:row.mealIds.length,meals:mealNames(row.mealIds)})}</small>
            {details.coverage&&<small><span className={styles.srOnly}>{t('shopping.availableNeed')}</span><span>{details.coverage}</span></small>}
            {details.freshness&&<small>{details.freshness}</small>}
            {details.shortage&&<small>{details.shortage}</small>}
            {row.coveredRequiringProduct>0&&<small>{t('shopping.selectProductQty',{quantity:quantityText(row.coveredRequiringProduct,row.unit)})}</small>}
            <div className={styles.quickIngredientRow}><Badge tone={badge.tone}>{badge.text}</Badge>
              {row.additionalShort>0&&<IconButton data-testid="shopping.shopping.buy" density="card" icon="shopping" label={t('shopping.buy',{name:ingredientName(row.ingredientId),quantity:quantityText(row.additionalShort,row.unit)})} disabled={a.busy||quickBusy} onClick={()=>void buyIngredient(row)}/>}
            </div>
          </li>
        })}</ul></ExpansionItem></>}
      </section>}
      {leftoverSuggestions.length>0&&<section className={styles.panel} aria-label={t('shopping.leftoverOptions')}><h3>{t('shopping.useReady')}</h3><p className={styles.muted}>{t('shopping.useReadyHint')}</p><ul className={styles.list}>{leftoverSuggestions.map(row=><li key={row.mealId}><strong>{mealNames([row.mealId])} · {t('shopping.servingShort',{count:row.servings})}</strong><small>{t('shopping.readyExpiry',{date:displayDate(row.date),expiry:displayDate(row.expiresOn)})}</small></li>)}</ul></section>}
      {!forecast?<p>{t('shopping.calculating')}</p>:forecast.value&&<>{forecast.value.purchases.length===0?<p className={styles.emptyState}>{genericNeeds.length>0?t('shopping.noneSelectedNeed'):t('shopping.nonePurchases')}</p>:<div className={styles.groupList}>{purchaseDates.map(date=><section key={date} className={styles.day}><div className={styles.headerRow}><h3>{displayDate(date)}</h3><Badge tone="neutral" icon="shopping">{t('shopping.itemCount',{count:forecast.value!.purchases.filter(p=>p.date===date).length})}</Badge></div><ul className={styles.list}>{forecast.value!.purchases.filter(p=>p.date===date).map(p=><li key={`${p.date}:${p.productId}`}><strong className={styles.itemTitle}>{name(p.productId)}</strong><small>{p.packCount!==undefined?t('shopping.packPurchaseDetail',{count:p.packCount,purchase:quantityText(p.purchaseQty,p.unit),needed:quantityText(p.neededQty,p.unit),date:displayDate(p.neededBy)}):t('shopping.purchaseDetail',{purchase:quantityText(p.purchaseQty,p.unit),needed:quantityText(p.neededQty,p.unit),date:displayDate(p.neededBy)})}</small><Button data-testid="shopping.shopping.fillPurchase" variant="tonal" icon="add" aria-label={t('shopping.fillPurchase')} onClick={event=>beginReceipt({kind:'purchase',productId:p.productId,quantity:p.purchaseQty},event.currentTarget)}>{t('shopping.recordPurchase')}</Button></li>)}</ul></section>)}</div>}
      {remainingWarnings.length>0&&<div className={styles.groupList}><div className={styles.headerRow}><h3>{t('shopping.checkBeforePurchase')}</h3><Badge tone="info" icon="error">{remainingWarnings.length}</Badge></div><ul className={styles.list}>{remainingWarnings.map((w,i)=><li key={i}><Badge tone={w.code==='shortage'||w.code==='expiry-shortage'||w.code==='buy-earlier'?'error':'info'} icon="error">{w.code==='shortage'||w.code==='expiry-shortage'||w.code==='buy-earlier'?t('shopping.shortage'):w.code==='expired-stock'?t('shopping.expired'):t('shopping.check')}</Badge><strong>{displayDate(w.date)}{w.productId?` · ${name(w.productId)}`:''}</strong><span>{w.code==='shortage'&&meals.some(m=>m.id===w.mealId&&m.directProduct)?t('shopping.quantityShort'):t(`shopping.warning.${w.code}`)} {w.qty!==undefined&&w.productId&&(()=>{const p=products.find(x=>x.id===w.productId),unit=ingredients.find(x=>x.id===p?.ingredientId)?.baseUnit;return unit?quantityText(w.qty,unit):''})()}{w.suggestedShoppingDate?' '+t('shopping.warningExtra',{date:displayDate(w.suggestedShoppingDate)}):''}</span></li>)}</ul></div>}
      <Button data-testid="shopping.shopping.showForecast" variant="text" icon="chevron" onClick={()=>setShowResiduals(!showResiduals)} aria-expanded={showResiduals}>{showResiduals?t('shopping.hideForecast'):t('shopping.showForecast')}</Button>{showResiduals&&<div className={styles.dayGrid}>{forecast.value.days.map(d=><div key={d.date} className={styles.panel}><strong>{displayDate(d.date)}</strong>{Object.entries(d.remaining).filter(([id,q])=>q>0||d.coverage.some(c=>c.productId===id)).map(([id,q])=>{const p=products.find(x=>x.id===id),unit=ingredients.find(i=>i.id===p?.ingredientId)?.baseUnit;return unit?<span key={id}>{d.expired[id]?t('shopping.residualExpired',{name:name(id),remaining:quantityText(q,unit),expired:quantityText(d.expired[id]!,unit)}):t('shopping.residual',{name:name(id),remaining:quantityText(q,unit)})}</span>:null})}</div>)}</div>}</>}
      </SectionExpansionItem>
    </Card>
    {settingsOpen&&<EntityDialogShell testId="shopping.days.dialog" title={t('shopping.shoppingDays')} closeLabel={t('shopping.closeDays')} returnFocusRef={settingsTrigger} dirtyOnClose={false} beforeClose={()=>{if(settingsPending.current){notify(message('shopping.settingsWait'),'info');return false}return true}} operation={{enabled:false}} onCancel={()=>setSettingsOpen(false)}>{close=>settings?<ShoppingPreferences initial={confirmedShopping?.value??settings} close={close} blocked={a.busy} pendingRef={settingsPending} weekdays={weekdays} onCommitted={value=>setConfirmedShopping({value,before:settings})}/>:<p role="status">{t('shopping.settingsLoading')}</p>}</EntityDialogShell>}
    {receiptImportOpen&&<ReceiptImportDialog onClose={()=>setReceiptImportOpen(false)}/>}
    {purchaseOpen&&<StockReceiptDialog title={t('shopping.addPurchase')} allowKindChange={purchaseOpen.allowKindChange} initialKind={purchaseOpen.kind} initialProductId={purchaseOpen.productId} initialQuantity={purchaseOpen.quantity} returnFocusRef={purchaseTrigger} onCancel={()=>setPurchaseOpen(undefined)} onSaved={()=>setPurchaseOpen(undefined)}/>}
    {a.error&&<p className={styles.error}>{a.error}</p>}
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}><SectionExpansionItem headerTestId="shopping.stock.toggle" title={t('shopping.available')} heading={<><Icon name="products"/><span>{t('shopping.available')}</span><Badge>{visibleStock.length}</Badge></>} description={t('shopping.lotCount',{count:visibleStock.length})} open={expanded.stock} onToggle={()=>toggle('stock')}>{visibleStock.length===0?<p className={styles.emptyState}>{expiryFilter?t('shopping.noLotsDate'):t('shopping.emptyStock')}</p>:<div className={styles.groupList}>{[...stockGroups].map(([id,group])=><ExpansionItem key={id} className={styles.day} data-testid="stock-product-group" open={Boolean(expiryFilter)} heading={<span className={styles.stockGroupHeading}><span className={styles.stockGroupName} role="heading" aria-level={3}>{name(id)}</span><span className={styles.stockGroupTotals}>{[...group.totals].map(([unit,qty])=><Badge key={unit} aria-label={t('shopping.total',{quantity:quantityText(qty,unit)})}>{quantityText(qty,unit)}</Badge>)}</span></span>}><ul className={styles.list}>{group.lots.map(l=><li key={l.id}><div className={styles.headerRow}><div className={styles.headingGroup}>{(!l.expiresOn||l.expiresOn>=today)&&l.purchasedOn<=today&&(!l.openedOn||l.openedOn<=today)&&freeQty(l)>0&&shareUnit(l.productId)&&<IconButton data-testid="shopping.shopping.share" density="card" icon="share" label={t('shopping.share')} disabled={a.busy||Boolean(shareTarget)} onClick={event=>openStockShare(l.productId,l.id,event.currentTarget)}/>}<strong className={styles.itemTitle}>{name(l.productId)} · {quantityText(l.remainingQty,l.unit)}</strong></div><Badge tone={l.state==='discarded'?'neutral':l.expiresOn&&l.expiresOn<today?'error':l.remainingQty>0?'success':'neutral'} icon={l.state==='discarded'?'close':l.expiresOn&&l.expiresOn<today?'error':'products'}>{l.state==='discarded'?t('shopping.discarded'):l.expiresOn&&l.expiresOn<today?t('shopping.expired'):l.remainingQty>0?t('shopping.stocked'):t('shopping.depleted')}</Badge></div><small>{t(sharedLots.has(l.id)?'shopping.receivedDate':homeLots.has(l.id)?'shopping.addedDate':'shopping.purchasedDate',{date:displayDate(l.purchasedOn)})} · {l.expiresOn?t('shopping.expiryDate',{date:displayDate(l.expiresOn)}):t('shopping.expiryMissing')}{l.state==='discarded'?' · '+t('shopping.discardedShort'):l.expiresOn&&l.expiresOn<today?' · '+t('shopping.expiredShort'):''}</small>{l.state==='active'&&<div className={styles.actions}><Button data-testid="shopping.shopping.adjust" icon="edit" variant="tonal" disabled={a.busy} onClick={event=>beginAdjustment(l.id,l.remainingQty,event.currentTarget)} aria-label={t('shopping.adjust')}>{t('shopping.adjustShort')}</Button><Button data-testid="shopping.shopping.discardRemaining" variant="text" icon="delete" disabled={a.busy||adjustId===l.id} onClick={async()=>{if(await ask({title:message('shopping.discardQuestion'),message:messageWith('shopping.discardMessage',{quantity:localizedValue((_t,locale)=>formatPlanningQuantity(l.remainingQty,l.unit,locale))}),confirmLabel:message('shopping.discard'),cancelLabel:message('shopping.keepStock')}))void a.run(()=>planning.adjust({key:crypto.randomUUID(),lotId:l.id,remainingQty:0,discard:true}),message('shopping.lotDiscarded'))}} aria-label={t('shopping.discardRemaining')}>{t('shopping.discard')}</Button></div>}
</li>)}</ul></ExpansionItem>)}</div>}</SectionExpansionItem></Card>
    <ReadyStock batches={visibleReady} meals={readyMeals} today={today} expanded={expanded.ready} onToggle={()=>toggle('ready')} blocked={a.busy||Boolean(shareTarget)||Boolean(readyAction)} onAction={(batch,kind,trigger)=>{readyTrigger.current=trigger;setReadyAction({batchId:batch.id,kind})}} onShare={openReadyShare}/>
    {readyAction&&<ReadyStockAmountDialog batch={readyBatches.find(batch=>batch.id===readyAction.batchId)} meals={readyMeals} today={today} kind={readyAction.kind} returnFocusRef={readyTrigger} onDone={()=>setReadyAction(undefined)}/>}
    {shareTarget&&<ShareDialog target={shareTarget} returnFocusRef={shareTrigger} onDone={()=>setShareTarget(undefined)}/>}
    {adjustId&&<EntityDialogShell testId="shopping.stock.adjust" title={t('shopping.adjust')} returnFocusRef={adjustTrigger} operation={{status:a.busy?'running':'draft'}} onCancel={()=>{setAdjustId('');setAdjustQty('');setNote('')}}>{close=><form className={styles.screen} noValidate onChange={e=>a.refresh(e.currentTarget,e.target,purchaseNames)} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget;if(!a.validate(form,purchaseNames))return
      let remainingQty:number
      try{remainingQty=amountInput(adjustQty);if(!adjustedLot||adjustedLot.state!=='active')throw new PlanningDetailError(t('shopping.lotUnavailable'),message('shopping.lotUnavailable'));if(remainingQty>adjustedLot.initialQty)throw new PlanningDetailError(t('shopping.aboveInitial'),message('shopping.aboveInitial'))}
      catch(error){a.fail(planningFailureMessage(error)??message('shopping.checkRemainder'),form,form.elements.namedItem('remaining') as HTMLElement);return}
      void a.run(async()=>{await planning.adjust({key:crypto.randomUUID(),lotId:adjustId,remainingQty,note:note.trim()||undefined});setAdjustId('')},message('shopping.adjusted'),(message,error,legacyText,description)=>{if(planningFailureField(error)==='remaining'||/остаток|количество/i.test(legacyText??message))return stockFieldError(form,message,'remaining',description)})}}>{adjustedLot&&<p>{name(adjustedLot.productId)} · {quantityText(adjustedLot.remainingQty,adjustedLot.unit)}</p>}<FloatingLabel caption={<><RequiredText>{t('shopping.newRemainder')}</RequiredText></>}><input data-testid="shopping.shopping.newRemainder" name="remaining" required inputMode="decimal" value={adjustQty} onChange={e=>setAdjustQty(e.target.value)}/></FloatingLabel><FloatingLabel caption={<>{t('shopping.reason')}</>}><input data-testid="shopping.shopping.reason" value={note} onChange={e=>setNote(e.target.value)}/></FloatingLabel><div className={styles.actions}><Button data-testid="shopping.shopping.saveAdjustment" icon="check" disabled={a.busy} type="submit" aria-label={t('shopping.saveAdjustment')}>{t('shopping.save')}</Button><Button data-testid="shopping.shopping.cancel" variant="text" onClick={close}>{t('common.cancel')}</Button></div></form>}</EntityDialogShell>}
    <Card className={`${styles.card} ${styles.shoppingDisclosure}`}>
      <SectionExpansionItem headerTestId="shopping.history.toggle" title={t('shopping.stockHistory')} heading={<><Icon name="recipes"/><span>{t('shopping.stockHistory')}</span><Badge><span data-testid="stock-journal-count">{fmt(historyCount)}</span></Badge></>} description={t('shopping.operationCount',{count:historyCount})} open={expanded.history} onToggle={()=>toggle('history')}>
      <DateNavigation selected={selectedHistoryDate} today={today} latest={historyLimit} onChange={selectHistoryDate} compact groupLabel={t('shopping.historyChoose')} previousLabel={t('shopping.historyPrevious')} nextLabel={t('shopping.historyNext')} dateLabel={t('shopping.historyDate')} titleTestId="history-date-title"/>
      {selectedHistoryDate!==today&&<Button data-testid="shopping.shopping.today" variant="text" onClick={()=>setHistoryDate(undefined)}>{t('calendar.today')}</Button>}
      {historyCount===0?<p className={styles.emptyState}>{t('shopping.emptyHistory')}</p>:<ul className={styles.list}>{historyRows.map(o=>{
        const reason=reversalReasonCode(o,ops,stock)
        return <li key={o.id}>
          <div className={styles.journalHeader}><strong>{t(`shopping.operation.${operationLabelCode(o)}`)} · {new Date(o.occurredAt).toLocaleString(locale)}</strong>{o.kind!=='reversal'&&reason&&<InfoBadgePopover variant="question" label={t('shopping.cannotUndo')}>{t(`shopping.reversal.${reason}`)}</InfoBadgePopover>}</div>
          {o.lines.map(l=><small key={l.lotId}>{name(l.productId)}: {quantityText(l.beforeQty,l.unit)} → {quantityText(l.afterQty,l.unit)}</small>)}
          {o.note&&!(isExistingStockReceipt(o)&&o.note==='Запас дома')&&<small>{o.note}</small>}
          {o.kind!=='reversal'&&!reason&&<Button data-testid="shopping.shopping.reverseAction" variant="text" icon="repeat" disabled={a.busy} onClick={async()=>{if(await ask({title:message('shopping.reverseQuestion'),message:message('shopping.reverseMessage'),confirmLabel:message('shopping.reverseAction'),cancelLabel:message('shopping.keepOperation')}))void a.run(()=>planning.reverseOperation({key:crypto.randomUUID(),operationId:o.id}),message('shopping.reversed')) }}>{t('shopping.reverseAction')}</Button>}
        </li>
      })}{disposalHistory.map(row=><li key={'ready-discard:'+row.id}><strong>{t('readyStock.discardedHistory')} · {new Date(row.occurredAt).toLocaleString(locale)}</strong><small>{row.title}: {t('readyStock.servings',{count:row.servings})}</small></li>)}</ul>}
      </SectionExpansionItem>
    </Card>
  </section>
}
