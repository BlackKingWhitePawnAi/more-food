import {createTranslator} from '../../i18n/translate'
const canonical=createTranslator('ru')
import {DomainValidationError} from '../validationError'
import {genericIngredientProductId} from '../catalogue/genericProduct'
import {allocateActualStock,buildDemand,type BaseUnit,type ForecastMeal,type ForecastProduct,type ForecastStockLot,type IngredientDemand,type StockChange,type StockRequirement,type StockShortage} from './index'

export interface GenericCookingCoverage extends IngredientDemand { fromStock:number;notTracked:number }
/** Explicit SKU requirements remain mandatory. For an unassigned ingredient
 * only a verified canonical no-brand product may contribute a stock movement.
 * Take the available amount, not more, without creating a fictitious lot. */
export function allocateCookingStock(input:{meal:ForecastMeal;date:string;products:readonly ForecastProduct[];stock:readonly ForecastStockLot[];genericProductIds:ReadonlySet<string>}):
 {ok:false;shortages:readonly StockShortage[]}|{ok:true;lines:StockChange[];generic:GenericCookingCoverage[]}{
 const built=buildDemand({start:input.meal.date,end:input.meal.date,meals:[input.meal],products:input.products,stock:[]})
 if(built.warnings.some(w=>w.code!=='select-product'))throw new DomainValidationError(canonical('cooking.stock.incomplete'))
 const products=new Map(input.products.map(p=>[p.id,p]))
 // An unrelated future/changed-unit lot cannot be used on this day.
 const stock=input.stock.filter(l=>l.purchasedOn<=input.date&&products.get(l.productId)?.unit===l.unit)
 const explicit=allocateActualStock({date:input.date,products:input.products,stock,requirements:built.demand})
 if(!explicit.ok)return explicit
 const requirements:StockRequirement[]=[]
 const generic=built.ingredientDemand.map(row=>{
  const id=genericIngredientProductId(row.ingredientId),product=products.get(id)
  let fromStock=0
  if(input.genericProductIds.has(id)&&product?.ingredientId===row.ingredientId&&product.unit===row.unit){
   for(const lot of explicit.stock)if(lot.productId===id&&lot.unit===row.unit&&lot.state==='active'&&(!lot.expiresOn||lot.expiresOn>=input.date)){
    fromStock+=Math.min(row.quantity-fromStock,lot.remainingQty)
    if(fromStock===row.quantity)break
   }
   if(fromStock>0)requirements.push({productId:id,unit:row.unit,quantity:fromStock})
  }
  return {...row,fromStock,notTracked:row.quantity-fromStock}
 })
 const extra=allocateActualStock({date:input.date,products:input.products,stock:explicit.stock,requirements})
 if(!extra.ok)throw new DomainValidationError(canonical('cooking.stock.changed'))
 const lines=new Map(explicit.lines.map(line=>[line.lotId,{...line}]))
 for(const line of extra.lines){
  const earlier=lines.get(line.lotId)
  lines.set(line.lotId,earlier?{...earlier,afterQty:line.afterQty,consumedQty:earlier.beforeQty-line.afterQty}:{...line})
 }
 return {ok:true,lines:[...lines.values()],generic}
}
/** Historical generic amounts come only from the committed journal. Selected
 * canonical SKU quantities take priority when the same lot covers both. */
export function genericCookingHistory(meal:ForecastMeal,lines:readonly StockChange[]):{ingredientId:string;unit:BaseUnit;quantity:number;fromStock:number;notTracked:number}[]{
 const explicitById=new Map<string,number>()
 // buildDemand with no product catalogue cannot calculate explicit amounts.
 // A tiny historical catalogue derived from the frozen recipe is sufficient.
 const historicalProducts=[...new Map(meal.snapshot.items.filter(i=>i.productId&&i.normalizedUnit).map(i=>[i.productId!,{id:i.productId!,ingredientId:i.ingredientId,unit:i.normalizedUnit!,purchaseMode:'loose' as const}])).values()]
 const historical=buildDemand({start:meal.date,end:meal.date,meals:[{...meal,status:'planned'} as ForecastMeal],products:historicalProducts,stock:[]})
 for(const row of historical.demand)explicitById.set(row.productId,row.quantity)
 return historical.ingredientDemand.map(row=>{
  const id=genericIngredientProductId(row.ingredientId)
  const total=lines.filter(l=>l.productId===id&&l.unit===row.unit).reduce((sum,l)=>sum+l.consumedQty,0)
  const fromStock=Math.max(0,Math.min(row.quantity,total-(explicitById.get(id)??0)))
  return {ingredientId:row.ingredientId,unit:row.unit,quantity:row.quantity,fromStock,notTracked:row.quantity-fromStock}
 })
}
