import {productPresentation} from '../../i18n/content/products'
import {ingredientPresentation} from '../../i18n/content/ingredients'
import {useLocale} from '../../i18n/react'
import {formatNumber} from '../../i18n/translate'
import type {BuiltInLocale} from '../../i18n/locale'
import type {Translate} from '../../i18n/types'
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
import styles from '../planning/Planning.module.css'

const unitLabel=(t:Translate,unit:string)=>unit==='g'||unit==='ml'||unit==='pcs'?t(`recipe.unit.${unit}`):unit
const fmt=(locale:BuiltInLocale,value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
const quantityText=(t:Translate,locale:BuiltInLocale,quantity:number,unit:string)=>`${fmt(locale,quantity/1000)} ${unitLabel(t,unit)}`
function coverageText(t:Translate,locale:BuiltInLocale,available:number,needed:number,unit:string){return fmt(locale,available/1000)+'/'+fmt(locale,needed/1000)+' '+unitLabel(t,unit)}
function Coverage({available,needed,unit}:{available:number;needed:number;unit:string}){
 const {t,locale}=useLocale()
 return <Badge tone={available>=needed?'success':'info'} aria-label={t('cookStock.coverage',{available:quantityText(t,locale,available,unit),needed:quantityText(t,locale,needed,unit)})}>{coverageText(t,locale,available,needed,unit)}</Badge>
}
function productForecasts(products:readonly Product[],ingredients:readonly Ingredient[]){
 return products.flatMap(product=>{const ingredient=ingredients.find(item=>item.id===product.ingredientId);return ingredient?[forecastProduct(product,ingredient)]:[]})
}
export function UnallocatedIngredients({meal,ingredients,products,stock,held,today,busy,onCreate,onAssign}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;
  onCreate:(ingredient:Ingredient,trigger:HTMLButtonElement)=>void;onAssign:(ingredientId:string,productId:string)=>Promise<void>
}){
  const {t,locale}=useLocale()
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
  return <section className={styles.cookStockPanel} aria-label={t('cookStock.unallocated')} data-no-swipe={busy||undefined}>
    <div className={styles.cookIngredientHeading}><h3>{t('cookStock.ingredients')}</h3><div className={styles.headingGroup}><Badge>{t('cookStock.unbrandedCount',{count:ids.length})}</Badge><InfoBadgePopover label={t('cookStock.productChoice')} variant="question">{t('cookStock.unbrandedHelp')}</InfoBadgePopover></div></div>
    {ids.map(id=>{
      const ingredient=ingredients.find(i=>i.id===id),name=ingredient?ingredientPresentation(ingredient,locale).name:id
      const options=products.filter(p=>p.ingredientId===id)
      const quantities=ingredientDemand.filter(row=>row.ingredientId===id)
      const qty=quantities.map(row=>quantityText(t,locale,row.quantity,row.unit)).join(' + ')||t('cookStock.unknownQuantity')
      const resolved=coverage.filter(row=>row.ingredientId===id)
      return <div className={styles.cookStockRow} key={id}>
        <div className={styles.cookIngredientTitle}><strong>{name}</strong>{resolved.length?resolved.map(row=><Coverage key={row.unit} available={row.fromStock} needed={row.quantity} unit={row.unit}/>):<Badge>{qty}</Badge>}</div>
        <SearchSelect testId="mealPlan.cookingStock.unbranded" id={'meal-sku-'+meal.id+'-'+id} label={t('cookStock.productFor',{name})} visibleLabel={t('cookStock.product')} value="" disabled={busy}
          options={options.map(p=>({value:p.id,label:[productPresentation(p,ingredient,locale).name,p.brand,p.purchaseMode==='packaged'&&p.packageQty?quantityText(t,locale,p.packageQty,p.packageUnit):''].filter(Boolean).join(' · '),keywords:[p.gtin14??'']}))}
          placeholder={t('cookStock.unbranded')} onChange={value=>{if(value)void onAssign(id,value)}}
          onCreate={ingredient?trigger=>onCreate(ingredient,trigger):undefined} createLabel={t('cookStock.createProduct',{name})}/>
      </div>
    })}
  </section>
}
export function GenericCookedSummary({meal,ingredients,operations}:{meal:MealPlanRecord;ingredients:readonly Ingredient[];operations:readonly StockOperationRecord[]}){
 const {t,locale}=useLocale()
 if(!meal.snapshot.items.some(i=>!i.productId))return null
 const op=operations.find(row=>row.kind==='consume'&&row.referenceId===meal.id)
 let rows:ReturnType<typeof genericCookingHistory>
 try{rows=genericCookingHistory(meal,op?.lines??[])}catch{return <small>{t('cookStock.history')}</small>}
 if(!rows.length)return null
 // A completed cooking is not actionable stock demand. Keep its immutable
 // journal intact, but do not show historical shortages in the diary.
 if(rows.some(row=>row.notTracked>0))return null
 const renderRow=(row:typeof rows[number])=><small className={styles.cookedGenericRow} key={row.ingredientId+row.unit}>
  <span>{(()=>{const ingredient=ingredients.find(i=>i.id===row.ingredientId);return ingredient?ingredientPresentation(ingredient,locale).name:t('cookStock.ingredient')})()}</span>
  <Coverage available={row.fromStock} needed={row.quantity} unit={row.unit}/>
 </small>
 // The historic journal is the source of truth, including a successful
 // cooking with no stock movements; opening this disclosure performs no calculation
 // against current stock and no writes.
 return <ExpansionItem className={styles.historyCoverage} heading={<><Icon name="products" size={20}/><span>{t('cookStock.debit')}</span></>} data-testid="cooked-ingredient-disclosure">
  <div className={styles.cookedGeneric} data-testid="cooked-ingredient-summary">
   <div className={styles.cookedGenericRows}>
    {rows.map(renderRow)}
   </div>
   <div className={styles.cookedGenericHelp}><InfoBadgePopover label={t('cookStock.debit')} variant="question">{t('cookStock.debitHelp')}</InfoBadgePopover></div>
  </div>
 </ExpansionItem>
}

export function CookingStockReceipts({meal,ingredients,products,stock,held,today,busy,onReceipt}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;onReceipt:(productId:string,quantity:number,trigger:HTMLButtonElement)=>void
}){
  const {t,locale}=useLocale()
  let needs:ReturnType<typeof buildDemand>['demand']=[]
  try{needs=buildDemand({start:meal.date,end:meal.date,products:productForecasts(products,ingredients),stock:[],meals:[meal]}).demand}catch{/* Do not invent a suggested quantity. */}
  if(!needs.length)return null
  return <section className={styles.cookStockPanel} aria-label={t('cookStock.stock')} data-no-swipe={busy||undefined}>
    <div className={styles.headerRow}><h3>{t('cookStock.stock')}</h3><InfoBadgePopover label={t('cookStock.quantity')} variant="question">{t('cookStock.stockHelp')}</InfoBadgePopover></div>
    {needs.map(need=>{
      const product=products.find(item=>item.id===need.productId)
      if(!product)return null
      const name=productPresentation(product,ingredients.find(i=>i.id===product.ingredientId),locale).name
      const active=stock.filter(lot=>lot.productId===product.id&&lot.unit===need.unit&&lot.state==='active'&&lot.purchasedOn<=today&&(!lot.openedOn||lot.openedOn<=today)&&(!lot.expiresOn||lot.expiresOn>=today))
      const available=active.reduce((sum,lot)=>sum+lot.remainingQty-(held.get(lot.id)??0),0)
      return <div className={styles.cookStockRow+' '+styles.cookReceiptRow} key={product.id}>
        <strong>{name}</strong><Coverage available={available} needed={need.quantity} unit={need.unit}/>
        <IconButton data-testid="mealPlan.cookingStock.receipt" id={'meal-receipt-'+meal.id+'-'+product.id} label={t('cookStock.receipt',{name})} variant="tonal" icon="add" disabled={busy} onClick={event=>onReceipt(product.id,need.quantity,event.currentTarget)}/>
      </div>
    })}
  </section>
}
