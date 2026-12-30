import { buildDemand, type IngredientDemand } from '../../domain/forecast'
import { allocateCookingStock, genericCookingHistory, type GenericCookingCoverage } from '../../domain/forecast/cooking-stock'
import { isGenericIngredientProduct } from '../../domain/catalogue/genericProduct'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { forecastProduct } from '../../infrastructure/planning/repository'
import type { MealPlanRecord, StockLotRecord, StockOperationRecord } from '../../infrastructure/planning/types'
import { Badge, ExpansionItem, IconButton } from '../../ui/components'
import {Icon} from '../../app/Icon'
import { InfoBadgePopover } from '../../ui/InfoBadgePopover'
import { SearchSelect } from '../../ui/SearchSelect'
import { fmt, quantityText, unitLabel } from '../planning/common'
import styles from '../planning/Planning.module.css'

function coverageText(available:number,needed:number,unit:string){return fmt(available/1000)+'/'+fmt(needed/1000)+' '+unitLabel(unit)}
function Coverage({available,needed,unit}:{available:number;needed:number;unit:string}){
 return <Badge tone={available>=needed?'success':'info'} aria-label={'Доступно '+quantityText(available,unit)+' из необходимых '+quantityText(needed,unit)}>{coverageText(available,needed,unit)}</Badge>
}
function productForecasts(products:readonly Product[],ingredients:readonly Ingredient[]){
 return products.flatMap(product=>{const ingredient=ingredients.find(item=>item.id===product.ingredientId);return ingredient?[forecastProduct(product,ingredient)]:[]})
}
export function UnallocatedIngredients({meal,ingredients,products,stock,held,today,busy,onCreate,onAssign}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;
  onCreate:(ingredient:Ingredient,trigger:HTMLButtonElement)=>void;onAssign:(ingredientId:string,productId:string)=>Promise<void>
}){
  const ids=[...new Set(meal.snapshot.items.filter(item=>!item.productId).map(item=>item.ingredientId))]
  if(!ids.length)return null
  let ingredientDemand:IngredientDemand[]=[],coverage:GenericCookingCoverage[]=[]
  try {
    const forecasts=productForecasts(products,ingredients)
    ingredientDemand=buildDemand({start:meal.date,end:meal.date,products:forecasts,stock:[],meals:[meal]}).ingredientDemand
    const genericProductIds=new Set(products.filter(p=>{const i=ingredients.find(row=>row.id===p.ingredientId);return i&&isGenericIngredientProduct(p,i)}).map(p=>p.id))
    const allocation=allocateCookingStock({meal,date:today,products:forecasts,stock:stock.filter(l=>!l.openedOn||l.openedOn<=today).map(l=>({...l,remainingQty:l.remainingQty-(held.get(l.id)??0)})),genericProductIds})
    if(allocation.ok)coverage=allocation.generic
  }catch{/* Never guess stock or quantity. */}
  return <section className={styles.panel+' '+styles.cookStockPanel} aria-label="Ингредиенты без выбранного товара" data-no-swipe={busy||undefined}>
    <div className={styles.headerRow}><h3>Ингредиенты</h3><div className={styles.headingGroup}><Badge>Без марки: {ids.length}</Badge><InfoBadgePopover label="Выбор товара" variant="question">Товар выбирать не обязательно. При готовке спишутся доступные запасы этого ингредиента «Без марки». Если запасов не хватит, остальное не спишется. КБЖУ по рецепту останутся прежними.</InfoBadgePopover></div></div>
    {ids.map(id=>{
      const ingredient=ingredients.find(i=>i.id===id),name=ingredient?.name??id
      const options=products.filter(p=>p.ingredientId===id)
      const quantities=ingredientDemand.filter(row=>row.ingredientId===id)
      const qty=quantities.map(row=>quantityText(row.quantity,row.unit)).join(' + ')||'Количество не определено'
      const resolved=coverage.filter(row=>row.ingredientId===id)
      return <div className={styles.cookStockRow} key={id}>
        <div className={styles.headerRow}><strong>{name}</strong>{resolved.length?resolved.map(row=><Coverage key={row.unit} available={row.fromStock} needed={row.quantity} unit={row.unit}/>):<Badge>{qty}</Badge>}</div>
        <SearchSelect id={'meal-sku-'+meal.id+'-'+id} label={'Товар для '+name} visibleLabel="Товар" value="" disabled={busy}
          options={options.map(p=>({value:p.id,label:[p.name,p.brand,p.purchaseMode==='packaged'&&p.packageQty?quantityText(p.packageQty,p.packageUnit):''].filter(Boolean).join(' · '),keywords:[p.gtin14??'']}))}
          placeholder="Без марки" onChange={value=>{if(value)void onAssign(id,value)}}
          onCreate={ingredient?trigger=>onCreate(ingredient,trigger):undefined} createLabel={'Создать товар для '+name}/>
      </div>
    })}
  </section>
}
export function GenericCookedSummary({meal,ingredients,operations}:{meal:MealPlanRecord;ingredients:readonly Ingredient[];operations:readonly StockOperationRecord[]}){
 if(!meal.snapshot.items.some(i=>!i.productId))return null
 const op=operations.find(row=>row.kind==='consume'&&row.referenceId===meal.id)
 let rows:ReturnType<typeof genericCookingHistory>
 try{rows=genericCookingHistory(meal,op?.lines??[])}catch{return <small>Откройте историю запасов для просмотра списания.</small>}
 if(!rows.length)return null
 const shortage=rows.filter(row=>row.notTracked>0),covered=rows.filter(row=>row.notTracked===0)
 const missingCount=new Set(shortage.map(row=>row.ingredientId)).size
 const plural=new Intl.PluralRules('ru').select(missingCount)
 const warning=missingCount>0
 const label=warning?'Не хватило '+fmt(missingCount)+' '+(plural==='one'?'ингредиента':'ингредиентов'):'Списание ингредиентов'
 const renderRow=(row:typeof rows[number])=><small className={styles.cookedGenericRow} key={row.ingredientId+row.unit}>
  <span>{ingredients.find(i=>i.id===row.ingredientId)?.name??'Ингредиент'}</span>
  <Coverage available={row.fromStock} needed={row.quantity} unit={row.unit}/>
 </small>
 // The historic journal is the source of truth, including a successful
 // cooking with no stock movements; opening this disclosure performs no calculation
 // against current stock and no writes.
 return <ExpansionItem className={warning?styles.historyShortage:styles.historyCoverage} heading={<><Icon name={warning?'error':'products'} size={20}/><span>{label}</span></>} data-testid="cooked-ingredient-disclosure">
  <div className={styles.cookedGeneric} data-testid="cooked-ingredient-summary">
   <div className={styles.cookedGenericRows}>
    {shortage.map(renderRow)}
    {warning&&covered.length>0&&<span className={styles.cookedCoveredLabel}>Списано полностью</span>}
    {covered.map(renderRow)}
   </div>
   <div className={styles.cookedGenericHelp}><InfoBadgePopover label="Списание ингредиентов" variant="question">Списано из запасов «Без марки» / нужно по рецепту. Если продуктов не было, недостающее количество не списано.</InfoBadgePopover></div>
  </div>
 </ExpansionItem>
}

export function CookingStockReceipts({meal,ingredients,products,stock,held,today,busy,onReceipt}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;onReceipt:(productId:string,quantity:number,trigger:HTMLButtonElement)=>void
}){
  let needs:ReturnType<typeof buildDemand>['demand']=[]
  try{needs=buildDemand({start:meal.date,end:meal.date,products:productForecasts(products,ingredients),stock:[],meals:[meal]}).demand}catch{/* Do not invent a suggested quantity. */}
  if(!needs.length)return null
  return <section className={styles.panel+' '+styles.cookStockPanel} aria-label="Запасы для приготовления" data-no-swipe={busy||undefined}>
    <div className={styles.headerRow}><h3>Запасы для приготовления</h3><InfoBadgePopover label="Количество в запасах" variant="question">Свободный запас / нужно по рецепту. Зарезервированные и просроченные продукты не учитываются.</InfoBadgePopover></div>
    {needs.map(need=>{
      const product=products.find(item=>item.id===need.productId)
      if(!product)return null
      const active=stock.filter(lot=>lot.productId===product.id&&lot.unit===need.unit&&lot.state==='active'&&lot.purchasedOn<=today&&(!lot.openedOn||lot.openedOn<=today)&&(!lot.expiresOn||lot.expiresOn>=today))
      const available=active.reduce((sum,lot)=>sum+lot.remainingQty-(held.get(lot.id)??0),0)
      return <div className={styles.cookStockRow+' '+styles.cookReceiptRow} key={product.id}>
        <strong>{product.name}</strong><Coverage available={available} needed={need.quantity} unit={need.unit}/>
        <IconButton id={'meal-receipt-'+meal.id+'-'+product.id} label={'Есть дома · Добавить в запасы '+product.name} variant="tonal" icon="add" disabled={busy} onClick={event=>onReceipt(product.id,need.quantity,event.currentTarget)}/>
      </div>
    })}
  </section>
}
