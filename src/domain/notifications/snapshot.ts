import {directReservations,isVoidedRestaurantMeal,planPurchases,type ForecastProduct} from '../forecast'
import {calculateConsumption} from '../nutrition'
import {effectiveActualNutrition} from '../nutrition/actualCorrection'
import type {Ingredient,Product} from '../catalogue/types'
import type {CookedBatchRecord,MealPlanRecord,StockLotRecord} from '../../infrastructure/planning/types'
import type {ExpiringNeed,NotificationSnapshot,ShoppingNeed} from './index'

interface Input{date:string;meals:readonly MealPlanRecord[];stock:readonly StockLotRecord[];batches:readonly CookedBatchRecord[];products:readonly Product[];ingredients:readonly Ingredient[];forecastProducts?:readonly ForecastProduct[];targetKcal?:number}
export function notificationSnapshot(input:Input):NotificationSnapshot{
 const {date,meals,stock,batches,products,ingredients}=input
 let shopping:ShoppingNeed[]|undefined
 if(input.forecastProducts)try{
  // Same forecast engine, one actual day, explicitly NO simulated purchases.
  // Direct-lot reservations hold stock, but their own shortage is not cooking.
  const forecast=planPurchases({start:date,end:date,products:input.forecastProducts,stock,meals,cookedBatches:batches,shoppingWeekdays:[]})
  if(!forecast.warnings.some(w=>['unknown-product','invalid-quantity','incompatible-unit','ingredient-mismatch'].includes(w.code))){
   const directShort=new Map<string,number>()
   for(const {meal,covered} of directReservations(stock,meals).claims)if(meal.date===date){
    const d=meal.directProduct;directShort.set(d.productId,(directShort.get(d.productId)??0)+d.quantity-covered)
   }
   const rows:ShoppingNeed[]=[]
   for(const coverage of forecast.days[0]?.coverage??[]){
    const quantity=coverage.short-(directShort.get(coverage.productId)??0)
    if(quantity<=0)continue
    const product=products.find(p=>p.id===coverage.productId),unit=input.forecastProducts.find(p=>p.id===coverage.productId)?.unit
    if(!product||!unit)throw Error('Missing product')
    rows.push({kind:'product',id:product.id,name:product.name,unit,quantity})
   }
   for(const need of forecast.ingredientNetDemand){
    if(!need.additionalShort)continue
    const ingredient=ingredients.find(i=>i.id===need.ingredientId)
    if(!ingredient||ingredient.baseUnit!==need.unit)throw Error('Missing ingredient')
    rows.push({kind:'ingredient',id:ingredient.id,name:ingredient.name,unit:need.unit,quantity:need.additionalShort})
   }
   shopping=rows.sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id))
  }
 }catch{/* Incomplete data: do not claim a complete shopping need. */}
 const expiring:ExpiringNeed[]=[]
 for(const lot of stock){
  if(lot.state!=='active'||lot.remainingQty<=0||lot.expiresOn!==date||lot.purchasedOn>date)continue
  const product=products.find(p=>p.id===lot.productId)
  if(product)expiring.push({kind:'stock',id:lot.id,name:product.name,quantity:lot.remainingQty,unit:lot.unit})
 }
 for(const batch of batches){
  if(batch.remainingServings<=0||batch.expiresOn!==date||batch.cookedDate>date)continue
  expiring.push({kind:'batch',id:batch.id,name:batch.snapshot.title,quantity:Math.round(batch.remainingServings*1000),unit:'portion'})
 }
 expiring.sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.id.localeCompare(b.id))
 let calories:NotificationSnapshot['calories']
 const actual=meals.filter(m=>m.status==='cooked'&&(m.actualDate??m.date)===date&&m.eatServings>0&&!isVoidedRestaurantMeal(m))
 if(input.targetKcal!==undefined)try{
  const result=calculateConsumption(actual.map(m=>({perServing:effectiveActualNutrition(m),consumedServings:m.eatServings})))
  if(result.ok){const kcal=result.value.kcal;calories={targetKcal:input.targetKcal,consumedKcal:actual.length?kcal.known:0,complete:!actual.length||kcal.status==='complete',estimated:kcal.estimated,events:actual.length}}
 }catch{/* Unknown nutrition stays unknown. */}
 return {shopping,expiring,calories}
}
