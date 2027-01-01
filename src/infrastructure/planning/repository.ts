import {PlanningFailure,PlanningDetailFailure,PlanningDetailError} from './failures'
import {message as describeMessage} from '../../i18n/message'
import {groupMealId,isConsumptionGroupId,validGroupMembers,MAX_CONSUMPTION_GROUP} from '../../domain/forecast/consumptionGroup'
import {isActualTime,localCivilTime} from '../../domain/nutrition/dayparts'
import {type DiagnosticTrace} from '../diagnostics/journal'
import {scannedConsumptionSnapshot,type ScannedConsumption} from '../../domain/nutrition/scanned'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import {allocateCookingStock} from '../../domain/forecast/cooking-stock'
import {isGenericIngredientProduct,genericIngredientProductId} from '../../domain/catalogue/genericProduct'
import {dateSeries} from '../../domain/analytics'
import {materializeCookingOccurrence,MAX_SERIES_PROJECTION_DAYS,normalizeSeriesWeekdays,planDisableCookingSeries,projectCookingOccurrences,validateCookingSeries,type DisableSeriesPlan} from '../../domain/recurrence'
import {calculateProductConsumption} from '../../domain/nutrition/product'
import {calculateNutritionTargets,validateNutritionGoals,validateManualTargets,NUTRITION_ALGORITHM,type NutritionProfile,type NutritionTargets} from '../../domain/nutrition/targets'
import type Dexie from 'dexie'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import {isActualConsumption,isVoidedConsumption, addDays, directReservations, expandRepeat, isLocalDate, weekday, planPurchases, type BaseUnit, type DirectProduct, type ForecastProduct, type PlanningResult, type Weekday } from '../../domain/forecast'
import { calculateNutrition } from '../../domain/nutrition'
import {previewActualNutritionCorrection,isAppliedCorrection,mergeActualNutritionCorrection,type CorrectionPreview} from '../../domain/nutrition/actualCorrection'
import { convertQuantity } from '../../domain/quantities'
import { isRecipeCategory, recipeOperationBlock, recipeOperationBlockReason, type ResolvedRecipe } from '../../domain/recipes'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import {validateProduct} from '../../domain/catalogue/validation'
import { catalogue } from '../catalogue/repository'
import {isHomeRecipe,isHomeRecipeItem,type AnyRecipeRecord,type AnyRecipeItemRecord} from '../recipes/types'
import {calculateRestaurantNutrition,timestamp,type RestaurantRecipeItemRecord,type VenueRecord,type RestaurantSnapshotEvidence} from '../../domain/venues'
import type {ShareTransferRecord} from '../sharing/records'
import { isDirectStockConsumption, isExistingStockReceipt } from './operationLabels'
import type { CookingSeriesRecord,CookedBatchRecord, DirectStockOption, MealPlanRecord, PlanningSettingsRecord, PlanSnapshot, StockLotRecord, StockOperationRecord } from './types'

export function localToday(date=new Date()): string {return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`}
const ALL:Weekday[]=[1,2,3,4,5,6,7]
const defaultSettings=():PlanningSettingsRecord=>({id:'planning',shoppingWeekdays:[...ALL],horizonDays:7})
function dateCheck(value:string):void {if(!isLocalDate(value)) throw new PlanningFailure('INVALID_DATE','date',"Укажите корректную дату.")}
function validServings(value:number,zero=false):boolean {return Number.isFinite(value)&&Math.round(value*1000)/1000===value&&Number.isSafeInteger(Math.round(value*1000))&&(zero?value>=0:value>0)}
function validQty(value:number,zero=false):boolean {return Number.isSafeInteger(value)&&(zero?value>=0:value>0)}
function servingMilli(value:number):number {return Math.round(value*1000)}
export function forecastProduct(product:Product, ingredient:Ingredient): ForecastProduct {
  const factors={densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG}
  const convert=(qty?:number)=>{if(qty===undefined) return undefined;const result=convertQuantity({milli:qty,unit:product.packageUnit},ingredient.baseUnit,factors);return result.ok?result.value.milli:0}
  return {id:product.id,ingredientId:ingredient.id,unit:ingredient.baseUnit,purchaseMode:product.purchaseMode,
    packageQty:convert(product.packageQty),purchaseStep:convert(product.purchaseStep),shelfLifeDays:product.shelfLifeDays,
    ...(isGenericIngredientProduct(product,ingredient)?{canonicalNoBrand:true as const}:{})}
}
export function frozenSnapshot(recipe:ResolvedRecipe, ingredients:readonly Ingredient[],products:readonly Product[]):PlanSnapshot {
  const block=recipeOperationBlock(recipe)
  if(block||recipe.servings===null){const description=block?.code==='invalid'?describeMessage('recipeIntegration.blockInvalid'):block?.code==='ingredients'?describeMessage('recipeIntegration.blockIngredients',{names:block.names.join(', ')}):describeMessage('recipeIntegration.blockServings');throw new PlanningDetailFailure('INVALID_RECIPE',recipeOperationBlockReason(recipe)??'Уточните количество порций в рецепте.',description)}
  if(recipe.category!==undefined&&!isRecipeCategory(recipe.category))throw new PlanningFailure('INVALID_RECIPE','recipeCategoryUnknown','Неизвестная категория рецепта.')
  const enriched=recipe.items.map(item=>{
    const ingredient=ingredients.find(x=>x.id===item.ingredientId)
    if(!ingredient) throw new PlanningFailure('INVALID_RECIPE','recipeIngredientMissing','Ингредиент рецепта не найден.')
    const productId=item.productId??ingredient.preferredProductId,product=products.find(p=>p.id===productId&&p.ingredientId===ingredient.id)
    if(item.normalizedQty.unit!==ingredient.baseUnit) throw new PlanningFailure('INVALID_RECIPE','recipeUnitMismatch','Единицы рецепта не совпадают с каталогом.')
    if(productId&&!product)throw new PlanningDetailFailure('INVALID_RECIPE',`Товар ингредиента «${ingredient.name}» не найден или не соответствует рецепту.`,describeMessage('planning.detail.ingredientProduct',{name:ingredient.name}))
    if(item.productId)return item
    // A generic ingredient is a complete recipe/meal need. Preserve its frozen
    // quantity and nutrition without selecting an arbitrary SKU from catalogue.
    if(!product)return item
    const context=recipeItemContext(ingredient,product)
    if(!context.ok)throw new PlanningDetailFailure('INVALID_RECIPE',context.error.message,describeMessage(context.error.code==='INVALID_PACKAGE'?'planning.detail.invalidPackage':'planning.detail.productMismatch'))
    return {...item,productId:product.id,nutritionSources:context.value.nutritionSources}
  })
  const nutrition=calculateNutrition({...recipe,items:enriched});if(!nutrition.ok) throw new PlanningDetailFailure('invalid',nutrition.error.message,describeMessage(nutrition.error.code==='INVALID_SERVINGS'?'planning.detail.invalidServings':nutrition.error.code==='OVERFLOW'?'planning.detail.nutritionOverflow':nutrition.error.code==='INVALID_QUANTITY'?'planning.detail.invalidNutritionQuantity':'planning.detail.invalidNutrition'))
  const items=enriched.map(item=>({ingredientId:item.ingredientId,...(item.productId?{productId:item.productId}:{}),normalizedQty:item.normalizedQty.milli,normalizedUnit:item.normalizedQty.unit}))

  return {title:recipe.title,servings:recipe.servings,items,perServing:nutrition.value.perServing,...(recipe.recipeOrigin===undefined?{}:{recipeOrigin:structuredClone(recipe.recipeOrigin)}),...(recipe.category===undefined?{}:{category:recipe.category})}
}
const reversalReasonText={
 direct_eating:"Запись о еде нельзя отменить через историю запасов.",
 cooking:"Приготовление нельзя отменить через историю запасов: продукты могли быть уже приготовлены или съедены.",
 share:"Передача через QR не отменяется через журнал. Изменение не отзовёт код у получателя.",
 reversal:"Нельзя отменить отмену. Внесите новую корректировку.",
 already:"Операция уже отменена.",
 invalid:"Некорректная запись операции.",
 changed_qty:"Остаток партии изменился; внесите новую корректировку.",
 home_movement:"Запас дома уже участвовал в движении; отмена недоступна.",
 purchase_movement:"Покупка уже участвовала в движении запаса; отмена недоступна.",
 changed_state:"Состояние партии изменилось.",
 same_qty:"Количество не менялось; обратное движение не требуется.",
 ambiguous:"Нельзя однозначно определить последнее движение. Внесите новую корректировку.",
} as const
export type ReversalReasonCode=keyof typeof reversalReasonText
/** Conservative, clock-independent reversal eligibility. Never infer ordering from equal or changed timestamps. */
export function reversalReasonCode(operation:StockOperationRecord, operations:readonly StockOperationRecord[], stock:readonly StockLotRecord[]):ReversalReasonCode|null {
  if(operation.kind==='consume')return isDirectStockConsumption(operation)?'direct_eating':'cooking'
  if(operation.kind==='share_in'||operation.kind==='share_out')return 'share'
  if(operation.kind==='reversal')return 'reversal'
  if(operations.some(o=>o.kind==='reversal'&&o.referenceId===operation.id))return 'already'
  const line=operation.lines[0]
  if(operation.lines.length!==1||!line)return 'invalid'
  const lot=stock.find(l=>l.id===line.lotId)
  if(!lot||lot.productId!==line.productId||lot.unit!==line.unit||lot.remainingQty!==line.afterQty||line.beforeQty<0||line.beforeQty>lot.initialQty||!Number.isSafeInteger(line.beforeQty))return 'changed_qty'
  const history=operations.filter(o=>o.id!==operation.id&&o.lines.some(l=>l.lotId===lot.id))
  if(operation.kind==='purchase')return lot.state==='active'&&history.length===0&&line.beforeQty===0&&line.afterQty===lot.initialQty?null:isExistingStockReceipt(operation)?'home_movement':'purchase_movement'
  if((operation.kind==='discard'&&lot.state!=='discarded')||(operation.kind==='adjust'&&lot.state!=='active'))return 'changed_state'
  if(line.beforeQty===line.afterQty)return 'same_qty'
  // In any valid movement path, its final edge must arrive at the current amount.
  // If another non-purchase edge also reaches this amount, the last movement is ambiguous.
  if(history.some(o=>o.kind!=='purchase'&&o.lines.some(l=>l.lotId===lot.id&&l.afterQty===lot.remainingQty)))return 'ambiguous'
  return null
}
/** Backward-compatible diagnostic/refusal text; UI uses the stable reason code. */
export function reversalReason(operation:StockOperationRecord, operations:readonly StockOperationRecord[], stock:readonly StockLotRecord[]):string|null {
 const reason=reversalReasonCode(operation,operations,stock)
 return reason===null?null:reversalReasonText[reason]
}
export interface ProductNutritionCorrectionRow { mealId:string; preview:CorrectionPreview }

export class PlanningRepository {
  constructor(public readonly db:Dexie,private readonly clock=()=>new Date().toISOString(),private readonly today=()=>localToday()){}
  /** Explicit time input is validated. Quick 'now' actions can read the
   * civil clock only if the actual date is today and the clock agrees. */
  private actualTimeFields(date:string,actualTime?:string,now=false):{actualTime?:string}{
    if(actualTime!==undefined){
      if(!isActualTime(actualTime))throw new PlanningFailure('invalid','actualTime',"Укажите корректное время употребления.")
      return {actualTime}
    }
    if(!now||date!==this.today())return {}
    const instant=new Date(this.clock()),time=localCivilTime(instant)
    return time!==undefined&&localToday(instant)===date?{actualTime:time}:{}
  }
  get cookingSeriesTable(){return this.db.table<CookingSeriesRecord,string>('cookingSeries')}
  get mealsTable(){return this.db.table<MealPlanRecord,string>('mealPlans')}
  get batchesTable(){return this.db.table<CookedBatchRecord,string>('cookedBatches')}
  get stockTable(){return this.db.table<StockLotRecord,string>('stockLots')}
  get operationsTable(){return this.db.table<StockOperationRecord,string>('stockOperations')}
  get settingsTable(){return this.db.table<PlanningSettingsRecord,string>('settings')}
  get recipesTable(){return this.db.table<AnyRecipeRecord,string>('recipes')}
  get recipeItemsTable(){return this.db.table<AnyRecipeItemRecord,string>('recipeItems')}
  get venuesTable(){return this.db.table<VenueRecord,string>('venues')}
  get productsTable(){return this.db.table<Product,string>('products')}
  get ingredientsTable(){return this.db.table<Ingredient,string>('ingredients')}
  async settings():Promise<PlanningSettingsRecord>{return (await this.settingsTable.get('planning'))??defaultSettings()}
  async saveSettings(days:readonly Weekday[],horizonDays:number):Promise<void>{return diagnoseMutation('planning','saveSettings',async(_setContext,trace)=>{
    if(days.some(d=>!ALL.includes(d))||!Number.isInteger(horizonDays)||horizonDays<1||horizonDays>31)throw new PlanningFailure('invalid','shoppingScheduleInvalid','Проверьте дни покупок и период до 31 дня.')
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.settingsTable,async()=>{await this.settingsTable.put({...await this.settings(),shoppingWeekdays:[...new Set(days)].sort((a,b)=>a-b),horizonDays})}))
  })}
  async applyNutritionProfile(profile:NutritionProfile):Promise<void>{return diagnoseMutation('planning','applyNutritionProfile',async(_setContext,trace)=>{
    const calculated=calculateNutritionTargets(profile)
    if(!calculated.ok)throw new PlanningDetailFailure('invalid',Object.values(calculated.errors)[0]??'Проверьте параметры расчёта.',describeMessage(`norm.error.${Object.values(calculated.errorCodes)[0]??'missing'}`))
    const nutritionGoals=validateNutritionGoals({mode:'auto',profile,algorithm:NUTRITION_ALGORITHM,targets:calculated.targets})
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.settingsTable,async()=>{await this.settingsTable.put({...await this.settings(),nutritionGoals})}))
  })}
  async saveManualNutritionTargets(input:NutritionTargets):Promise<void>{return diagnoseMutation('planning','saveManualNutritionTargets',async(_setContext,trace)=>{
    const targets=validateManualTargets(input)
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.settingsTable,async()=>{
      const settings=await this.settings(),previous=settings.nutritionGoals
      const nutritionGoals=validateNutritionGoals({mode:'manual',targets,...(previous?.profile?{profile:previous.profile,algorithm:previous.algorithm}:{})})
      await this.settingsTable.put({...settings,nutritionGoals})
    }))
  })}
  async clearNutritionTargets():Promise<void>{return diagnoseMutation('planning','clearNutritionTargets',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',this.settingsTable,async()=>{
      const {nutritionGoals,...settings}=await this.settings();void nutritionGoals
      await this.settingsTable.put(settings)
    }))
  })}
  meals(){return this.mealsTable.orderBy('date').toArray()}
  /** One read transaction: a durable intake acknowledgement must never be
   * combined with a stale batch projection from an earlier transaction. */
  readyFoodState(){return this.db.transaction('r',[this.mealsTable,this.batchesTable],async()=>({meals:await this.meals(),batches:await this.batches()}))}

  cookingSeries(){return this.cookingSeriesTable.toArray()}
  /** Calendar reads retain persisted history and project only its requested
   * civil-date window; no background materialization or writes. */
  async calendarMeals(start:string,end:string):Promise<MealPlanRecord[]>{
    return this.db.transaction('r',[this.mealsTable,this.cookingSeriesTable],async()=>{
      const existing=await this.meals(),series=await this.cookingSeries()
      return [...existing,...projectCookingOccurrences(series,existing,start,end,this.today())]
        .sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))
    })
  }
  /** Analytics may explicitly request up to 366 dates; include its equal
   * prior comparison and trailing-seven context, but in bounded 62-day
   * chunks only from today, never backfill historical missing occurrences. */
  async analyticsMeals(start:string,end:string):Promise<MealPlanRecord[]>{
    const count=dateSeries(start,end).length,today=this.today()
    const earliest=addDays(start,-Math.max(count,6))
    return this.db.transaction('r',[this.mealsTable,this.cookingSeriesTable],async()=>{
      const existing=await this.meals(),series=await this.cookingSeries(),projected:MealPlanRecord[]=[]
      for(let cursor=today>earliest?today:earliest;cursor<=end;){
        const remaining=(Date.parse(end)-Date.parse(cursor))/86400000
        const chunkEnd=addDays(cursor,Math.min(MAX_SERIES_PROJECTION_DAYS-1,remaining))
        projected.push(...projectCookingOccurrences(series,existing,cursor,chunkEnd,today))
        if(chunkEnd===end)break
        cursor=addDays(chunkEnd,1)
      }
      return [...existing,...projected].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id))
    })
  }
  private async readOrMaterializeMeal(id:string):Promise<MealPlanRecord|undefined>{
    const existing=await this.mealsTable.get(id);if(existing)return existing
    const match=/^([A-Za-z0-9_-]{1,128}):(\d{4}-\d{2}-\d{2})(?![\s\S])/.exec(id)
    if(!match)return undefined
    const series=await this.cookingSeriesTable.get(match[1]!);if(!series)return undefined
    const row=materializeCookingOccurrence(series,match[2]!,this.today())
    await this.mealsTable.add(row)
    return row
  }
  private async assertUnreservedOccurrenceId(id:string){
    const match=/^([A-Za-z0-9_-]{1,128}):(\d{4}-\d{2}-\d{2})(?![\s\S])/.exec(id)
    if(await this.cookingSeriesTable.get(id)||match&&await this.cookingSeriesTable.get(match[1]!))throw new PlanningFailure('CONFLICT','seriesReservedId','Идентификатор зарезервирован серией приготовления.')
  }
  async createCookingSeries(input:{id:string;recipe:ResolvedRecipe&{updatedAt?:string};start:string;days:readonly Weekday[];cookServings:number;eatServings:number;slot?:string}):Promise<CookingSeriesRecord>{return diagnoseMutation('planning','createCookingSeries',async(_setContext,trace)=>{
    dateCheck(input.start)
    const days=normalizeSeriesWeekdays(input.days)
    if(!validServings(input.cookServings)||!validServings(input.eatServings,true)||input.eatServings>input.cookServings)throw new PlanningFailure('invalid','portions',"Проверьте порции.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.cookingSeriesTable,this.mealsTable,this.recipesTable,this.recipeItemsTable,this.ingredientsTable,this.productsTable],async()=>{
      const prior=await this.cookingSeriesTable.get(input.id)
      if(prior){
        if(prior.recipeId!==input.recipe.id||prior.start!==input.start||prior.cookServings!==input.cookServings||prior.eatServings!==input.eatServings
          ||prior.slot!==input.slot||JSON.stringify(prior.weekdays)!==JSON.stringify(days)||input.recipe.updatedAt!==undefined&&prior.recipeRevision!==input.recipe.updatedAt)
          throw new PlanningFailure('CONFLICT','seriesKeyConflict','Ключ уже использован для другой серии.')
        return prior
      }
      if(input.start<this.today())throw new PlanningFailure('INVALID_DATE','seriesStartInvalid','Бессрочное повторение можно начать только сегодня или в будущем.')
      if(await this.mealsTable.filter(m=>m.id===input.id||m.id.startsWith(input.id+':')).count())throw new PlanningFailure('CONFLICT','seriesIdConflict','Идентификатор серии уже используется.')
      const stored=await this.recipesTable.get(input.recipe.id)
      if(!stored||!isHomeRecipe(stored)||input.recipe.updatedAt!==undefined&&input.recipe.updatedAt!==stored.updatedAt)throw new PlanningFailure('INVALID_RECIPE','currentRecipeRequired','Выберите актуальный сохранённый рецепт.')
      const itemRows=await this.recipeItemsTable.where('recipeId').equals(stored.id).sortBy('order')
      if(!itemRows.every(isHomeRecipeItem))throw new PlanningFailure('INVALID_RECIPE','recipeNoIngredients',"В домашнем рецепте нет ингредиентов.")
      const current:ResolvedRecipe={...stored,items:itemRows.map(({recipeId,order,...item})=>{void recipeId;void order;return item})}
      const {ingredients,products}=await this.catalog(),now=this.clock()
      const series=validateCookingSeries({id:input.id,recipeId:stored.id,recipeRevision:stored.updatedAt,start:input.start,weekdays:days,cookServings:input.cookServings,eatServings:input.eatServings,
        snapshot:frozenSnapshot(current,ingredients,products),createdAt:now,updatedAt:now,...(input.slot===undefined?{}:{slot:input.slot})})
      await this.cookingSeriesTable.add(series);return series
    }))
  })}
  async previewDisableCookingSeries(id:string):Promise<DisableSeriesPlan>{
    return this.db.transaction('r',[this.cookingSeriesTable,this.mealsTable],async()=>{
      const series=await this.cookingSeriesTable.get(id);if(!series)throw new PlanningFailure('NOT_FOUND','seriesMissing',"Серия не найдена.")
      return planDisableCookingSeries(series,await this.meals(),this.today())
    })
  }
  async disableCookingSeries(id:string,expected?:DisableSeriesPlan):Promise<DisableSeriesPlan>{return diagnoseMutation('planning','disableCookingSeries',async(_setContext,trace)=>{
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.cookingSeriesTable,this.mealsTable],async()=>{
      const series=await this.cookingSeriesTable.get(id);if(!series)throw new PlanningFailure('NOT_FOUND','seriesMissing',"Серия не найдена.")
      const plan=planDisableCookingSeries(series,await this.meals(),this.today())
      if(series.disabledFrom!==undefined)return plan
      if(expected&&JSON.stringify(expected)!==JSON.stringify(plan))throw new PlanningFailure('CONFLICT','seriesChanged',"Серия или связанные события изменились. Проверьте отмену ещё раз.")
      const now=this.clock(),updatedAt=now<series.updatedAt?series.updatedAt:now
      await this.cookingSeriesTable.put(validateCookingSeries({...series,updatedAt,disabledFrom:plan.disabledFrom,retainedOccurrences:plan.retainedOccurrences}))
      for(const mealId of plan.cancelIds)await this.mealsTable.update(mealId,{status:'skipped'})
      return plan
    }))
  })}
  batches(){return this.batchesTable.toArray()}
  stock(){return this.stockTable.toArray()}
  operations(){return this.operationsTable.orderBy('occurredAt').reverse().toArray()}
  private async catalog(){const ingredients=await this.ingredientsTable.toArray(),products=await this.productsTable.toArray(),ingredientsById=new Map(ingredients.map(i=>[i.id,i]));return {ingredients,products,forecast:products.map(p=>{const i=ingredientsById.get(p.ingredientId);if(!i)throw new PlanningDetailError(`Ингредиент товара ${p.name} не найден.`,describeMessage('planning.detail.productIngredientMissing',{name:p.name}));return forecastProduct(p,i)})}}
  async scheduleCooking(input:{id:string;recipe:ResolvedRecipe & {updatedAt?:string};date:string;cookServings:number;eatServings:number;slot?:string;repeat?:{end:string;days:Weekday[]}}):Promise<MealPlanRecord[]> {return diagnoseMutation('planning','scheduleCooking',async(_setContext,trace)=>{
    dateCheck(input.date)
    if(!input.id||!validServings(input.cookServings)||!validServings(input.eatServings,true)||input.eatServings>input.cookServings)throw new PlanningFailure('invalid','cookingPortions',"Порции должны быть положительными; съедаемые не больше приготовленных.")
    if(input.repeat&&(!input.repeat.days.length||input.repeat.end<input.date||input.repeat.end>addDays(input.date,30)))throw new PlanningFailure('INVALID_DATE','repeatRange',"Выберите дни повторения и период до 31 дня.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable,this.recipesTable,this.recipeItemsTable,this.cookingSeriesTable],async()=>{
      const stored=await this.recipesTable.get(input.recipe.id)
      if(!stored||!isHomeRecipe(stored)) throw new PlanningFailure('INVALID_RECIPE','homeRecipeMissing',"Выберите сохранённый домашний рецепт.")
      if(input.recipe.updatedAt!==undefined&&input.recipe.updatedAt!==stored.updatedAt)throw new PlanningFailure('CONFLICT','recipeChanged',"Рецепт изменён. Выберите обновлённый рецепт.")
      const itemRows=await this.recipeItemsTable.where('recipeId').equals(stored.id).sortBy('order')
      if(!itemRows.every(isHomeRecipeItem))throw new PlanningFailure('INVALID_RECIPE','recipeNoIngredients',"В домашнем рецепте нет ингредиентов.")
      const current:ResolvedRecipe={...stored,items:itemRows.map(({recipeId,order,...item})=>{void recipeId;void order;return item})}
      const {ingredients,products}=await this.catalog();const snapshot=frozenSnapshot(current,ingredients,products)
      const template={recipeId:input.recipe.id,cookServings:input.cookServings,eatServings:input.eatServings,snapshot}
      const events=input.repeat?expandRepeat({start:input.date,end:input.repeat.end,weekdays:input.repeat.days,template,idPrefix:input.id}):[{...template,id:input.id,date:input.date,status:'planned' as const}]
      if(!events.length)throw new PlanningFailure('INVALID_DATE','repeatNoDates',"Нет подходящих дат повторения.")
      const rows:MealPlanRecord[]=events.map(event=>({...event,snapshot:{...snapshot,items:snapshot.items.map(x=>({...x}))},batchId:event.id,slot:input.slot}))
      for(const row of rows)await this.assertUnreservedOccurrenceId(row.id)
      await this.mealsTable.bulkAdd(rows);return rows
    }))
  })}
  scheduleRestaurantEating(input:{id:string;recipeId:string;expectedUpdatedAt:string;date:string;servings:number;slot?:string;actualDate?:string;actualTime?:string}):Promise<MealPlanRecord>{return diagnoseMutation('planning','scheduleRestaurantEating',(_setContext,trace)=>{
    return this.scheduleRestaurantEvent(input,undefined,trace)
  })}
  async scheduleRestaurantRepeat(input:{id:string;recipeId:string;expectedUpdatedAt:string;date:string;servings:number;slot?:string;end:string;days:readonly Weekday[]}):Promise<MealPlanRecord[]>{return diagnoseMutation('planning','scheduleRestaurantRepeat',async(_setContext,trace)=>{
    dateCheck(input.date);dateCheck(input.end)
    if(!input.id||input.end<input.date||input.end>addDays(input.date,30)||!input.days.length||input.days.some(d=>!ALL.includes(d)))throw new PlanningFailure('INVALID_DATE','repeatRange',"Выберите дни повторения и период до 31 дня.")
    const repeat={id:input.id,start:input.date,end:input.end,days:[...new Set(input.days)].sort((a,b)=>a-b)}
    const dates:string[]=[]
    for(let d=input.date;;d=addDays(d,1)){if(repeat.days.includes(weekday(d)))dates.push(d);if(d===input.end)break}
    if(!dates.length)throw new PlanningFailure('INVALID_DATE','noDates',"Нет подходящих дат.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.recipesTable,this.recipeItemsTable,this.venuesTable,this.cookingSeriesTable],async()=>{
      const old=(await this.meals()).filter(m=>m.restaurant?.creation.repeat?.id===input.id)
      if(old.length&&(old.length!==dates.length||dates.some(d=>!old.some(m=>m.id===input.id+':'+d))))throw new PlanningFailure('CONFLICT','seriesKeyConflict','Ключ уже использован для другой серии.')
      const rows:MealPlanRecord[]=[]
      for(const date of dates)rows.push(await this.scheduleRestaurantEvent({...input,id:input.id+':'+date,date},repeat))
      return rows
    }))
  })}
  private async scheduleRestaurantEvent(input:{id:string;recipeId:string;expectedUpdatedAt:string;date:string;servings:number;slot?:string;actualDate?:string;actualTime?:string},repeat?:{id:string;start:string;end:string;days:Weekday[]},trace?:DiagnosticTrace):Promise<MealPlanRecord>{
    dateCheck(input.date);timestamp(input.expectedUpdatedAt)
    if(!input.id||!validServings(input.servings))throw new PlanningFailure('invalid','positiveServings',"Укажите положительное число порций.")
    if(input.actualDate!==undefined){dateCheck(input.actualDate);if(input.actualDate>this.today())throw new PlanningFailure('INVALID_DATE','futureRecord',"Дата записи не может быть в будущем.")}
    if(input.actualTime!==undefined&&input.actualDate===undefined)throw new PlanningFailure('invalid','mealTimeRequiresActualDate','Время относится только к употреблению.')
    const time=input.actualDate===undefined?{}:this.actualTimeFields(input.actualDate,input.actualTime)
    const creation={date:input.date,servings:input.servings,revision:input.expectedUpdatedAt,...(input.slot===undefined?{}:{slot:input.slot}),...(input.actualDate===undefined?{}:{actualDate:input.actualDate}),...(repeat?{repeat}:{})}
    const key=(c:typeof creation)=>JSON.stringify([c.date,c.servings,c.revision,c.slot??null,c.actualDate??null,c.repeat?[c.repeat.id,c.repeat.start,c.repeat.end,c.repeat.days]:null])
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.recipesTable,this.recipeItemsTable,this.venuesTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const prior=await this.mealsTable.get(input.id)
      if(prior){if(!prior.restaurant||prior.recipeId!==input.recipeId||key(prior.restaurant.creation)!==key(creation)||input.actualDate!==undefined&&prior.actualTime!==input.actualTime)throw new PlanningFailure('CONFLICT','keyAlreadyUsed','Ключ уже использован.');return prior}
      const recipe=await this.recipesTable.get(input.recipeId)
      if(recipe?.sourceKind!=='restaurant'||recipe.archivedAt||recipe.updatedAt!==input.expectedUpdatedAt)throw new PlanningFailure('CONFLICT','restaurantDishChanged','Блюдо изменилось или недоступно.')
      const venue=await this.venuesTable.get(recipe.venueId)
      if(!venue||venue.archivedAt||venue.kind==='grocery')throw new PlanningFailure('INVALID_STATE','venueUnavailable','Заведение недоступно.')
      const rows=await this.recipeItemsTable.where('recipeId').equals(recipe.id).sortBy('order')
      if(!rows.every((r):r is RestaurantRecipeItemRecord=>r.sourceKind==='restaurant'))throw new PlanningFailure('INVALID_RECIPE','restaurantCompositionInvalid','Некорректный состав.')
      const components=rows.map(({recipeId,order,...item})=>{void recipeId;void order;return item})
      const n=calculateRestaurantNutrition({...recipe,items:components})
      const evidence:RestaurantSnapshotEvidence={recipeId:recipe.id,venueId:venue.id,venueName:venue.name,compositionReviewed:recipe.compositionReviewed,components,sources:n.sources,
        ...(recipe.menuCategory===undefined?{}:{menuCategory:recipe.menuCategory}),...(recipe.portion===undefined?{}:{portion:recipe.portion}),...(recipe.menuPrice===undefined?{}:{menuPrice:recipe.menuPrice}),...(recipe.menuNutrition===undefined?{}:{menuNutrition:recipe.menuNutrition}),...(recipe.nutritionOverrides===undefined?{}:{nutritionOverrides:recipe.nutritionOverrides})}
      const row:MealPlanRecord={id:input.id,recipeId:recipe.id,date:input.date,status:input.actualDate===undefined?'planned':'cooked',cookServings:0,eatServings:input.servings,restaurant:{venueId:venue.id,creation},snapshot:{title:recipe.title,servings:1,items:[],restaurant:evidence,perServing:n.perServing,...(recipe.category===undefined?{}:{category:recipe.category})},...(input.slot===undefined?{}:{slot:input.slot}),...(input.actualDate===undefined?{}:{actualDate:input.actualDate}),...time}
      await this.mealsTable.add(row);return row
    }))
  }
  async voidRestaurantConsumption(id:string){return diagnoseMutation('planning','voidRestaurantConsumption',async(_setContext,trace)=>{return diagnoseTransaction(trace,()=>this.db.transaction('rw',this.mealsTable,async()=>{
    const meal=await this.mealsTable.get(id);if(!meal?.restaurant||meal.status!=='cooked'||!meal.actualDate)throw new PlanningFailure('INVALID_STATE','restaurantCannotUndo','Нельзя отменить это событие.')
    if(meal.restaurant.voidedAt)return
    const at=this.clock();timestamp(at);await this.mealsTable.update(id,{restaurant:{...meal.restaurant,voidedAt:at}})
  }))})}
  /** Undo consumption, not preparation. All compensating writes share a single IDB transaction. */
  async voidConsumption(id:string):Promise<void>{return diagnoseMutation('planning','voidConsumption',async(_setContext,trace)=>{
    const shares=this.db.table<ShareTransferRecord,string>('shareTransfers')
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.operationsTable,shares],async()=>{
      const meal=await this.mealsTable.get(id)
      if(meal?.consumptionGroup){
        const group=meal.consumptionGroup.id,rows=(await this.mealsTable.toArray()).filter(m=>m.consumptionGroup?.id===group)
        if(!validGroupMembers(group,rows))throw new PlanningFailure('INVALID_STATE','groupHistoryIncomplete',"История группы неполная. Отмена недоступна.")
        for(const row of rows)await this.voidSingleConsumption(row.id)
      }else await this.voidSingleConsumption(id)
    }))
  })}
  private async voidSingleConsumption(id:string):Promise<void>{return diagnoseMutation('planning','voidConsumption',async(_setContext,trace)=>{
    const shares=this.db.table<ShareTransferRecord,string>('shareTransfers')
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.operationsTable,shares],async()=>{
      const meal=await this.mealsTable.get(id)
      if(meal&&isVoidedConsumption(meal))return
      const fail=()=>{throw new PlanningFailure('INVALID_STATE','undoUnsafe',"Нельзя безопасно восстановить остаток по сохранённой истории.")}
      if(!meal||!isActualConsumption(meal)||!meal.actualDate)return fail()
      const at=this.clock();timestamp(at)
      if(meal.restaurant){await this.mealsTable.update(id,{restaurant:{...meal.restaurant,voidedAt:at}});return}
      if(meal.directProduct){
        const d=meal.directProduct,lot=await this.stockTable.get(d.lotId),key='eat-stock:'+id
        const ops=await this.operationsTable.toArray(),debit=ops.find(o=>o.id===key),line=debit?.lines[0]
        if(!lot||lot.state!=='active'||lot.productId!==d.productId||lot.unit!==d.unit||!debit||debit.kind!=='consume'||debit.referenceId!==id||debit.idempotencyKey!==key||debit.intent!==key||debit.lines.length!==1||!line||line.lotId!==lot.id||line.productId!==lot.productId||line.unit!==lot.unit||line.consumedQty!==d.quantity||line.beforeQty-line.afterQty!==d.quantity||!validQty(d.quantity))return fail()
        const history=ops.filter(o=>o.lines.some(l=>l.lotId===lot.id))
        if(history.some(o=>o.kind==='adjust'||o.kind==='discard'||o.kind==='reversal'&&(!o.id.startsWith('undo-eat:')||o.referenceId===key)))return fail()
        for(const prior of history.filter(o=>o.kind==='reversal')){
          const target=ops.find(o=>o.id===prior.referenceId),m=target?.referenceId?await this.mealsTable.get(target.referenceId):undefined
          const restored=prior.lines[0],original=target?.lines[0]
          if(!target||!isDirectStockConsumption(target)||!m?.directProduct||!m.consumptionVoidedAt||prior.id!=='undo-eat:'+m.id||prior.idempotencyKey!==prior.id||prior.intent!==prior.id||prior.occurredAt!==m.consumptionVoidedAt||target.lines.length!==1||prior.lines.length!==1||!restored||!original||restored.lotId!==original.lotId||restored.afterQty-restored.beforeQty!==original.consumedQty||restored.consumedQty!==0||history.filter(o=>o.kind==='reversal'&&o.referenceId===target.id).length!==1)return fail()
        }
        const opening=history.filter(o=>o.kind==='purchase'||o.kind==='share_in')
        if(opening.length!==1||opening[0]!.lines.filter(l=>l.lotId===lot.id&&l.beforeQty===0&&l.afterQty===lot.initialQty).length!==1)return fail()
        const lines=history.flatMap(o=>o.lines.filter(l=>l.lotId===lot.id))
        if(lines.some(l=>l.productId!==lot.productId||l.unit!==lot.unit||!validQty(l.beforeQty,true)||!validQty(l.afterQty,true)||l.beforeQty>lot.initialQty||l.afterQty>lot.initialQty)||lines.reduce((n,l)=>n+BigInt(l.afterQty)-BigInt(l.beforeQty),0n)!==BigInt(lot.remainingQty))return fail()
        // Directed Euler path proof independent of equal/changed wall-clock timestamps.
        const edges=lines.filter(l=>l!==opening[0]!.lines.find(l=>l.lotId===lot.id))
        const degree=new Map<number,number>(),adj=new Map<number,Set<number>>()
        for(const l of edges){degree.set(l.beforeQty,(degree.get(l.beforeQty)??0)+1);degree.set(l.afterQty,(degree.get(l.afterQty)??0)-1);for(const [a,b] of [[l.beforeQty,l.afterQty],[l.afterQty,l.beforeQty]] as const){const set=adj.get(a)??new Set<number>();set.add(b);adj.set(a,set)}}
        const visited=new Set<number>(),queue=[lot.initialQty]
        while(queue.length){const a=queue.pop()!;if(visited.has(a))continue;visited.add(a);queue.push(...(adj.get(a)??[]))}
        for(const n of new Set([...degree.keys(),lot.initialQty,lot.remainingQty]))if(!visited.has(n)||(degree.get(n)??0)!==Number(n===lot.initialQty)-Number(n===lot.remainingQty))return fail()
        const after=lot.remainingQty+d.quantity,undoKey='undo-eat:'+id
        if(!validQty(after,true)||after>lot.initialQty||ops.some(o=>o.id===undoKey||o.idempotencyKey===undoKey))return fail()
        await this.stockTable.update(lot.id,{remainingQty:after})
        await this.operationsTable.add({id:undoKey,kind:'reversal',referenceId:key,idempotencyKey:undoKey,intent:undoKey,occurredAt:at,lines:[{lotId:lot.id,productId:lot.productId,unit:lot.unit,beforeQty:lot.remainingQty,afterQty:after,consumedQty:0}]})
      }else if(!meal.fromOutsideStock){
        if(!meal.batchId)return fail()
        const batch=await this.batchesTable.get(meal.batchId)
        if(!batch||batch.discarded||meal.recipeId!==batch.recipeId||!validServings(meal.eatServings)||!validServings(batch.remainingServings,true)||!validServings(batch.producedServings))return fail()
        const participants=(await this.mealsTable.where('batchId').equals(batch.id).toArray()).filter(isActualConsumption)
        if(!participants.some(m=>m.id===id)||participants.some(m=>!validServings(m.eatServings)||m.recipeId!==batch.recipeId))return fail()
        const transferred=(await shares.toArray()).flatMap(t=>t.direction==='outgoing'&&t.status==='committed'&&t.selection.kind==='cooked_batch'?t.selection.lots.filter(l=>l.batchId===batch.id):[])
        if(transferred.some(l=>!Number.isSafeInteger(l.portions)||l.portions<=0))return fail()
        const used=participants.reduce((n,m)=>n+BigInt(servingMilli(m.eatServings)),0n)+transferred.reduce((n,l)=>n+BigInt(l.portions)*1000n,0n)+(batch.disposals??[]).reduce((n,d)=>n+BigInt(servingMilli(d.servings)),0n)
        const remain=servingMilli(batch.remainingServings),restore=servingMilli(meal.eatServings)
        if(BigInt(servingMilli(batch.producedServings))-used!==BigInt(remain))return fail()
        await this.batchesTable.update(batch.id,{remainingServings:(remain+restore)/1000})
      }
      await this.mealsTable.update(id,{consumptionVoidedAt:at})
    }))
  })}
  private async checkDirectStock(lotId:string,date:string,quantity:number,unit:BaseUnit,excludeId?:string):Promise<DirectStockOption>{
    const lot=await this.stockTable.get(lotId)
    if(!lot||lot.state!=='active'||lot.purchasedOn>date||(lot.expiresOn&&lot.expiresOn<date))throw new PlanningFailure('INVALID_STATE','batchUnavailable',"Партия недоступна на выбранную дату.")
    const product=await this.productsTable.get(lot.productId),ingredient=product?await this.ingredientsTable.get(product.ingredientId):undefined
    if(!product||!ingredient||ingredient.baseUnit!==unit||lot.unit!==unit)throw new PlanningFailure('INVALID_STATE','stockUnitMismatch','Товар или единица партии не соответствует запасам.')
    const {held}=directReservations([lot],(await this.mealsTable.toArray()).filter(m=>m.id!==excludeId))
    const availableQty=lot.remainingQty-(held.get(lot.id)??0)
    if(quantity>availableQty)throw new PlanningFailure('INSUFFICIENT_STOCK','lotFreeQtyShort',"В этой партии недостаточно свободного количества.")
    return {lot,product,ingredient,availableQty}
  }
  async directStock(date:string):Promise<DirectStockOption[]>{
    dateCheck(date)
    return this.db.transaction('r',[this.stockTable,this.mealsTable,this.productsTable,this.ingredientsTable],async()=>{
      const stock=await this.stock(),{held}=directReservations(stock,await this.meals()),{products,ingredients}=await this.catalog()
      return stock.flatMap(lot=>{
        const product=products.find(p=>p.id===lot.productId),ingredient=ingredients.find(i=>i.id===product?.ingredientId)
        const availableQty=lot.remainingQty-(held.get(lot.id)??0)
        return lot.state==='active'&&lot.purchasedOn<=date&&(!lot.expiresOn||lot.expiresOn>=date)&&availableQty>0&&product&&ingredient&&lot.unit===ingredient.baseUnit
          ?[{lot,product,ingredient,availableQty}]:[]
      }).sort((a,b)=>a.product.name.localeCompare(b.product.name,'ru')||(a.lot.expiresOn??'9999-12-31').localeCompare(b.lot.expiresOn??'9999-12-31')||a.lot.id.localeCompare(b.lot.id))
    })
  }
  async recordProductEating(input:{id:string;productId:string;date:string;quantity:number;unit:BaseUnit;actualTime?:string},diagnosticTrace?:DiagnosticTrace):Promise<MealPlanRecord>{return diagnoseMutation('planning','recordProductEating',async(_setContext,trace)=>{
    dateCheck(input.date)
    if(input.date>this.today())throw new PlanningFailure('INVALID_DATE','futureEating',"Нельзя записать приём пищи будущей датой.")
    if(!input.id||!validQty(input.quantity))throw new PlanningFailure('invalid','positiveQuantity',"Укажите положительное количество.")
    const time=this.actualTimeFields(input.date,input.actualTime)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const existing=await this.mealsTable.get(input.id)
      if(existing){
        const item=existing.snapshot.items[0]
        if(existing.fromOutsideStock&&existing.date===input.date&&item?.productId===input.productId&&
          item.normalizedQty===input.quantity&&item.normalizedUnit===input.unit&&existing.actualTime===input.actualTime)return existing
        throw new PlanningFailure('CONFLICT','operationConflict',"Эта операция уже записана с другими данными.")
      }
      const product=await this.productsTable.get(input.productId)
      const ingredient=product&&await this.ingredientsTable.get(product.ingredientId)
      if(!product||!ingredient||input.unit!==ingredient.baseUnit)throw new PlanningFailure('INVALID_STATE','productUnitCheck','Проверьте товар и единицу количества.')
      const snapshot=this.productEatingSnapshot(product,ingredient,input.quantity,input.unit)
      const row:MealPlanRecord={id:input.id,date:input.date,actualDate:input.date,status:'cooked',
        cookServings:0,eatServings:1,fromOutsideStock:true,snapshot,...time}
      await this.mealsTable.add(row)
      return row
    }))
  },diagnosticTrace)}
  async recordScannedEating(input:{id:string;date:string;consumption:ScannedConsumption;actualTime?:string},diagnosticTrace?:DiagnosticTrace):Promise<MealPlanRecord>{
    return diagnoseMutation('planning','recordScannedEating',async(_setContext,trace)=>{
      dateCheck(input.date)
      if(!input.id||input.date>this.today())throw new PlanningFailure('INVALID_DATE','consumptionDateCheck','Проверьте дату употребления.')
      const time=this.actualTimeFields(input.date,input.actualTime)
      const snapshot=scannedConsumptionSnapshot(input.consumption)
      return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.cookingSeriesTable],async()=>{
        await this.assertUnreservedOccurrenceId(input.id)
        const existing=await this.mealsTable.get(input.id)
        if(existing){
          if(existing.fromOutsideStock&&existing.date===input.date&&JSON.stringify(existing.scannedConsumption)===JSON.stringify(input.consumption)&&existing.actualTime===input.actualTime)return existing
          throw new PlanningFailure('CONFLICT','operationConflict',"Эта операция уже записана с другими данными.")
        }
        const row:MealPlanRecord={id:input.id,date:input.date,actualDate:input.date,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,scannedConsumption:input.consumption,snapshot,...time}
        await this.mealsTable.add(row)
        return row
      }))
    },diagnosticTrace)
  }
  private async readCorrectionPreview(meal:MealPlanRecord):Promise<CorrectionPreview|undefined>{
    const item=meal.snapshot.items[0]
    if(!item?.productId)return
    return previewActualNutritionCorrection(meal,await this.productsTable.get(item.productId),await this.ingredientsTable.get(item.ingredientId))
  }
  async previewNutritionCorrection(id:string):Promise<CorrectionPreview|undefined>{
    return this.db.transaction('r',[this.mealsTable,this.productsTable,this.ingredientsTable],async()=>{
      const meal=await this.mealsTable.get(id)
      return meal?this.readCorrectionPreview(meal):undefined
    })
  }
  async applyNutritionCorrection(id:string,confirmed:CorrectionPreview):Promise<boolean>{return diagnoseMutation('planning','applyNutritionCorrection',async(_setContext,trace)=>{
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable],async()=>{
      const meal=await this.mealsTable.get(id)
      if(!meal)throw new PlanningFailure('NOT_FOUND','diaryEntryMissing','Запись в дневнике не найдена.')
      if(isAppliedCorrection(meal,confirmed))return false
      const current=await this.readCorrectionPreview(meal)
      if(!current||!current.entries.length||current.fingerprint!==confirmed.fingerprint)throw new PlanningFailure('CONFLICT','nutritionCorrectionChanged','Данные изменились. Повторите просмотр уточнения КБЖУ.')
      const correction=mergeActualNutritionCorrection(meal,current,this.clock())
      await this.mealsTable.update(id,{actualNutritionCorrection:correction})
      return true
    }))
  })}
  /** Read-only invitation after saving a catalogue product; no inferred conversions. */
  async previewProductNutritionCorrections(productId:string):Promise<ProductNutritionCorrectionRow[]>{
    return this.db.transaction('r',[this.mealsTable,this.productsTable,this.ingredientsTable],async()=>{
      const product=await this.productsTable.get(productId)
      if(!product)return []
      const ingredient=await this.ingredientsTable.get(product.ingredientId),rows:ProductNutritionCorrectionRow[]=[]
      const meals=await this.mealsTable.filter(meal=>meal.status==='cooked'&&meal.snapshot.items.length===1&&meal.snapshot.items[0]?.productId===productId).toArray()
      for(const meal of meals){
        const preview=previewActualNutritionCorrection(meal,product,ingredient)
        if(preview?.entries.length)rows.push({mealId:meal.id,preview})
      }
      return rows.sort((a,b)=>b.preview.context.actualDate.localeCompare(a.preview.context.actualDate)||a.mealId.localeCompare(b.mealId))
    })
  }
  /** Apply precisely the visible preview in one transaction, or leave every fact intact.
   * Previously applied identical evidence is an idempotent no-op. */
  async applyProductNutritionCorrections(productId:string,confirmed:readonly ProductNutritionCorrectionRow[]):Promise<number>{return diagnoseMutation('planning','applyProductNutritionCorrections',async(_setContext,trace)=>{
    if(!productId||new Set(confirmed.map(row=>row.mealId)).size!==confirmed.length||
      confirmed.some(row=>row.preview.context.productId!==productId||!row.preview.entries.length))
      throw new PlanningFailure('invalid','nutritionCorrectionSelectionInvalid','Некорректный выбор записей для уточнения КБЖУ.')
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable],async()=>{
      const updates:{id:string;correction:ReturnType<typeof mergeActualNutritionCorrection>}[]=[]
      const at=this.clock()
      for(const row of confirmed){
        const meal=await this.mealsTable.get(row.mealId)
        if(!meal)throw new PlanningFailure('CONFLICT','nutritionCorrectionEntriesChanged','Записи изменились. Повторите просмотр уточнения КБЖУ.')
        if(isAppliedCorrection(meal,row.preview))continue
        const current=await this.readCorrectionPreview(meal)
        if(!current||!current.entries.length||current.context.productId!==productId||current.fingerprint!==row.preview.fingerprint)
          throw new PlanningFailure('CONFLICT','nutritionCorrectionChanged','Данные изменились. Повторите просмотр уточнения КБЖУ.')
        updates.push({id:meal.id,correction:mergeActualNutritionCorrection(meal,current,at)})
      }
      for(const {id,correction} of updates)await this.mealsTable.update(id,{actualNutritionCorrection:correction})
      return updates.length
    }))
  })}
  private productEatingSnapshot(product:Product,ingredient:Ingredient,quantity:number,unit:BaseUnit):PlanSnapshot{
    // Actual quantity is already in the ingredient base unit; missing package
    // size must not prevent recording known grams/millilitres/pieces.
    const nutrition=calculateProductConsumption(product,ingredient,quantity,unit)
    if(!nutrition.ok)throw new PlanningDetailFailure('invalid',nutrition.error.message,describeMessage(nutrition.error.code==='INVALID_SERVINGS'?'planning.detail.invalidServings':nutrition.error.code==='OVERFLOW'?'planning.detail.nutritionOverflow':nutrition.error.code==='INVALID_QUANTITY'?'planning.detail.invalidNutritionQuantity':'planning.detail.invalidNutrition'))
    return {title:product.name,servings:1,
      items:[{ingredientId:ingredient.id,productId:product.id,normalizedQty:quantity,normalizedUnit:unit}],
      perServing:nutrition.value.perServing}
  }
  async scheduleDirectEating(input:{id:string;lotId:string;date:string;quantity:number;unit:BaseUnit;slot?:string}):Promise<MealPlanRecord>{return diagnoseMutation('planning','scheduleDirectEating',async(_setContext,trace)=>{
    dateCheck(input.date);if(!input.id||!validQty(input.quantity))throw new PlanningFailure('invalid','positiveQuantity',"Укажите положительное количество.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.stockTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const {lot,product,ingredient}=await this.checkDirectStock(input.lotId,input.date,input.quantity,input.unit)
      const directProduct:DirectProduct={lotId:lot.id,productId:product.id,ingredientId:ingredient.id,quantity:input.quantity,unit:input.unit}
      const snapshot=this.productEatingSnapshot(product,ingredient,input.quantity,input.unit)
      const row:MealPlanRecord={id:input.id,date:input.date,status:'planned',directProduct,cookServings:0,eatServings:1,slot:input.slot,snapshot}
      await this.mealsTable.add(row);return row
    }))
  })}
  /** Explicit diary fact from an exact free stock lot, with no provisional
   * reservation. Uses the same immutable snapshot and stock journal identity
   * as a confirmed historical stock plan. */
  async recordStockEating(input:{id:string;lotId:string;date:string;quantity:number;unit:BaseUnit;slot?:string;actualTime?:string}):Promise<MealPlanRecord>{return diagnoseMutation('planning','recordStockEating',async(_setContext,trace)=>{
    dateCheck(input.date)
    if(input.date>this.today())throw new PlanningFailure('INVALID_DATE','futureEating',"Нельзя записать приём пищи будущей датой.")
    if(!input.id||!validQty(input.quantity))throw new PlanningFailure('invalid','positiveQuantity',"Укажите положительное количество.")
    const time=this.actualTimeFields(input.date,input.actualTime)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.stockTable,this.operationsTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const prior=await this.mealsTable.get(input.id),key=`eat-stock:${input.id}`
      if(prior){
        const d=prior.directProduct,op=await this.operationsTable.get(key)
        if(prior.status!=='cooked'||prior.date!==input.date||prior.actualDate!==input.date||prior.actualTime!==input.actualTime||prior.slot!==input.slot||
          !d||d.lotId!==input.lotId||d.unit!==input.unit||d.quantity!==input.quantity||op?.kind!=='consume'||op.referenceId!==input.id)
          throw new PlanningFailure('CONFLICT','operationConflict',"Эта операция уже записана с другими данными.")
        return prior
      }
      const {lot,product,ingredient}=await this.checkDirectStock(input.lotId,input.date,input.quantity,input.unit)
      if(lot.openedOn&&lot.openedOn>input.date)throw new PlanningFailure('INVALID_DATE','batchUnavailable',"Партия недоступна на выбранную дату.")
      const directProduct:DirectProduct={lotId:lot.id,productId:product.id,ingredientId:ingredient.id,quantity:input.quantity,unit:input.unit}
      const snapshot=this.productEatingSnapshot(product,ingredient,input.quantity,input.unit),afterQty=lot.remainingQty-input.quantity
      const row:MealPlanRecord={id:input.id,date:input.date,actualDate:input.date,status:'cooked',directProduct,cookServings:0,eatServings:1,...(input.slot===undefined?{}:{slot:input.slot}),snapshot,...time}
      await this.stockTable.update(lot.id,{remainingQty:afterQty})
      await this.operationsTable.add({id:key,kind:'consume',occurredAt:this.clock(),referenceId:row.id,idempotencyKey:key,intent:key,
        lines:[{lotId:lot.id,productId:lot.productId,unit:lot.unit,beforeQty:lot.remainingQty,afterQty,consumedQty:input.quantity}]})
      await this.mealsTable.add(row);return row
    }))
  })}
  async scheduleEating(input:{id:string;batchId:string;date:string;servings:number;slot?:string;cookOnly?:boolean}):Promise<MealPlanRecord>{return diagnoseMutation('planning','scheduleEating',async(_setContext,trace)=>{
    dateCheck(input.date);if(!validServings(input.servings))throw new PlanningFailure('invalid','positiveServings',"Укажите положительное число порций.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const batch=await this.batchesTable.get(input.batchId),cook=await this.readOrMaterializeMeal(input.batchId)
      if(!batch&&(!cook||cook.directProduct||cook.status!=='planned'||cook.cookServings<=0))throw new PlanningFailure('INVALID_STATE','cookingBatchUnavailable','Выбранная партия приготовления недоступна.')
      const sourceDate=batch?.cookedDate??cook!.date
      if(input.date<sourceDate||(batch?.expiresOn&&input.date>batch.expiresOn))throw new PlanningFailure('INVALID_DATE','batchDateInvalid',"Дата употребления не подходит партии.")
      const available=servingMilli(batch?.remainingServings??(cook!.cookServings-(input.cookOnly?0:cook!.eatServings)))
      const reserved=(await this.mealsTable.where('batchId').equals(input.batchId).toArray()).filter(m=>m.cookServings===0&&m.status==='planned').reduce((n,m)=>n+servingMilli(m.eatServings),0)
      if(servingMilli(input.servings)>available-reserved)throw new PlanningFailure('INSUFFICIENT_STOCK','lotFreeServingsShort',"В этой партии недостаточно свободных порций.")
      const row:MealPlanRecord={id:input.id,date:input.date,recipeId:batch?.recipeId??cook!.recipeId!,cookServings:0,eatServings:input.servings,snapshot:batch?.snapshot??cook!.snapshot,status:'planned',batchId:input.batchId,slot:input.slot}
      await this.mealsTable.add(row);return row
    }))
  })}
  /** Record a ready portion immediately, without a provisional planned row.
   * The same transaction checks free portions, commits the diary and decrements
   * the chosen batch. Reusing the request ID is safe, never a second debit. */
  async eatCookedBatchNow(input:{id:string;batchId:string;servings:number;date?:string;confirmedExpiredOn?:string;actualTime?:string|null}):Promise<MealPlanRecord>{return diagnoseMutation('planning','eatCookedBatchNow',async(_setContext,trace)=>{
    const date=input.date??this.today();dateCheck(date)
    if(date>this.today())throw new PlanningFailure('INVALID_DATE','futureEating',"Нельзя записать приём пищи будущей датой.")
    if(!input.id||!validServings(input.servings))throw new PlanningFailure('invalid','availablePortionsRequired','Укажите доступное количество порций.')
    const time=input.actualTime===null?{}:this.actualTimeFields(date,input.actualTime,input.actualTime===undefined)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.cookingSeriesTable],async()=>{
      const prior=await this.mealsTable.get(input.id)
      if(prior){if(prior.batchId!==input.batchId||prior.immediateBatchConsumption!==true||prior.status!=='cooked'||prior.cookServings!==0||prior.actualDate!==date||prior.eatServings!==input.servings||prior.expiredAtConsumption!==input.confirmedExpiredOn||input.actualTime!==undefined&&prior.actualTime!==(input.actualTime??undefined))throw new PlanningFailure('CONFLICT','consumptionExistsDifferent','Запись уже существует с другим количеством или сроком.');return prior}
      await this.assertUnreservedOccurrenceId(input.id)
      const batch=await this.batchesTable.get(input.batchId)
      if(!batch||batch.cookedDate>date)throw new PlanningFailure('INVALID_STATE','batchUnavailableOrExpired','Готовая партия закончилась или просрочена.')
      const expired=batch.expiresOn&&batch.expiresOn<date?batch.expiresOn:undefined
      if(expired!==input.confirmedExpiredOn)throw new PlanningFailure('CONFLICT','batchExpiredChanged',"Срок партии изменился или требуется предупреждение о просрочке.")
      const used=servingMilli(input.servings),remaining=servingMilli(batch.remainingServings)
      const reserved=(await this.mealsTable.where('batchId').equals(batch.id).toArray()).filter(m=>m.status==='planned'&&m.cookServings===0).reduce((sum,m)=>sum+BigInt(servingMilli(m.eatServings)),0n)
      if(BigInt(used)>BigInt(remaining)-reserved)throw new PlanningFailure('INSUFFICIENT_STOCK','freeServingsShort',"Свободных порций не хватает. Проверьте остаток.")
      const row:MealPlanRecord={id:input.id,date,actualDate:date,status:'cooked',recipeId:batch.recipeId,batchId:batch.id,cookServings:0,eatServings:input.servings,immediateBatchConsumption:true,snapshot:batch.snapshot,...time,...(expired?{expiredAtConsumption:expired}:{})}
      await this.batchesTable.update(batch.id,{remainingServings:(remaining-used)/1000})
      await this.mealsTable.add(row);return row
    }))
  })}
  /** All selected ready portions debit in one atomic transaction. */
  async eatCookedGroupNow(input:{id:string;date?:string;lots:readonly {batchId:string;servings:number;confirmedExpiredOn?:string}[]}):Promise<MealPlanRecord[]>{return diagnoseMutation('planning','eatCookedGroupNow',async(_setContext,trace)=>{
    const date=input.date??this.today();dateCheck(date)
    const lots=[...input.lots]
    if(!isConsumptionGroupId(input.id)||!lots.length||lots.length>MAX_CONSUMPTION_GROUP||new Set(lots.map(l=>l.batchId)).size!==lots.length||lots.some(l=>!l.batchId||!validServings(l.servings)))throw new PlanningFailure('invalid','groupSelectionInvalid',"Выберите доступные партии и количество.")
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.cookingSeriesTable],async()=>{
      const prior=(await this.mealsTable.toArray()).filter(m=>m.consumptionGroup?.id===input.id)
      if(prior.length){
        if(!validGroupMembers(input.id,prior)||prior.length!==lots.length||prior.some(m=>{const l=lots[m.consumptionGroup!.index];return !l||m.date!==date||m.batchId!==l.batchId||m.eatServings!==l.servings||m.expiredAtConsumption!==l.confirmedExpiredOn}))throw new PlanningFailure('CONFLICT','groupConflict',"Группа уже записана с другими данными.")
        return prior.sort((a,b)=>a.consumptionGroup!.index-b.consumptionGroup!.index)
      }
      const rows:MealPlanRecord[]=[]
      for(const [index,lot] of lots.entries()){
        const id=groupMealId(input.id,index)
        if(await this.mealsTable.get(id))throw new PlanningFailure('CONFLICT','groupKeyUsed','Ключ группы уже используется.')
        const row=await this.eatCookedBatchNow({...lot,id,date})
        const consumptionGroup={id:input.id,index,count:lots.length}
        await this.mealsTable.update(id,{consumptionGroup})
        rows.push({...row,consumptionGroup})
      }
      return rows
    }))
  })}
  /** Atomic cook-only creation, with no provisional event left on failure. */
  async recordCookingNow(input:{id:string;recipe:ResolvedRecipe & {updatedAt?:string};date:string;cookServings:number;expiresOn?:string}):Promise<MealPlanRecord>{return diagnoseMutation('planning','recordCookingNow',async(_setContext,trace)=>{
    dateCheck(input.date)
    if(!input.id||!validServings(input.cookServings)||input.date>this.today())throw new PlanningFailure('INVALID_DATE','cookNowDateAndServings','Укажите дату и количество приготовления.')
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.operationsTable,this.productsTable,this.ingredientsTable,this.recipesTable,this.recipeItemsTable,this.cookingSeriesTable],async()=>{
      const prior=await this.mealsTable.get(input.id)
      if(prior){
        const batch=await this.batchesTable.get(input.id)
        if(prior.status!=='cooked'||prior.cookServings!==input.cookServings||prior.eatServings!==0||prior.actualDate!==input.date||prior.recipeId!==input.recipe.id||!batch||batch.expiresOn!==input.expiresOn)throw new PlanningFailure('CONFLICT','cookNowConflict','Приготовление уже записано с другими данными.')
        return prior
      }
      await this.scheduleCooking({...input,eatServings:0})
      await this.markCooked(input.id,input.date,input.expiresOn,true)
      const saved=await this.mealsTable.get(input.id)
      if(!saved||saved.status!=='cooked')throw new PlanningFailure('INVALID_STATE','cookNowNotConfirmed','Приготовление не подтверждено.')
      return saved
    }))
  })}
  /** Dispose a confirmed quantity of free ready food; never generate intake or debit ingredients. */
  async discardCookedBatch(input:{id:string;batchId:string;servings:number;confirmedExpiredOn?:string}):Promise<void>{return diagnoseMutation('planning','discardCookedBatch',async(_setContext,trace)=>{
    const date=this.today();dateCheck(date)
    if(!input.id||!validServings(input.servings))throw new PlanningFailure('invalid','availablePortionsRequired','Укажите доступное количество порций.')
    if(input.confirmedExpiredOn!==undefined)dateCheck(input.confirmedExpiredOn)
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable],async()=>{
      const batch=await this.batchesTable.get(input.batchId)
      if(!batch)throw new PlanningFailure('NOT_FOUND','readyBatchMissing','Готовая партия не найдена.')
      const prior=(batch.disposals??[]).find(d=>d.id===input.id)
      if(prior){if(prior.servings!==input.servings||prior.expiredOn!==input.confirmedExpiredOn)throw new PlanningFailure('CONFLICT','discardRecordExists','Списание с этим ключом уже существует.');return}
      if((await this.batchesTable.toArray()).some(b=>b.discarded?.id===input.id||b.disposals?.some(d=>d.id===input.id)))throw new PlanningFailure('CONFLICT','discardRecordExists','Ключ списания уже существует.')
      if(batch.discarded||batch.cookedDate>date)throw new PlanningFailure('INVALID_STATE','batchUnavailable','Готовая партия недоступна.')
      const expired=batch.expiresOn&&batch.expiresOn<date?batch.expiresOn:undefined
      if(expired!==input.confirmedExpiredOn)throw new PlanningFailure('CONFLICT','batchExpiredChanged','Срок партии изменился или требуется предупреждение о просрочке.')
      const remaining=servingMilli(batch.remainingServings),used=servingMilli(input.servings)
      const reserved=(await this.mealsTable.where('batchId').equals(batch.id).toArray()).filter(m=>m.status==='planned'&&m.cookServings===0).reduce((n,m)=>n+BigInt(servingMilli(m.eatServings)),0n)
      if(BigInt(used)>BigInt(remaining)-reserved)throw new PlanningFailure('INSUFFICIENT_STOCK','freeServingsShort','Свободных порций не хватает. Проверьте остаток.')
      const occurredAt=this.clock();timestamp(occurredAt)
      await this.batchesTable.update(batch.id,{remainingServings:(remaining-used)/1000,disposals:[...(batch.disposals??[]),{id:input.id,date,occurredAt,servings:input.servings,...(expired?{expiredOn:expired}:{})}]})
    }))
  })}
  /** Explicit disposal of the entire expired remainder; never create an intake event. */
  async discardExpiredBatch(input:{id:string;batchId:string;servings:number;confirmedExpiredOn:string}):Promise<void>{return diagnoseMutation('planning','discardExpiredBatch',async(_setContext,trace)=>{
    const date=this.today();dateCheck(date);dateCheck(input.confirmedExpiredOn)
    if(!input.id||!validServings(input.servings))throw new PlanningFailure('invalid','batchRemainingRequired','Укажите остаток партии.')
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable],async()=>{
      const batch=await this.batchesTable.get(input.batchId)
      if(!batch)throw new PlanningFailure('NOT_FOUND','readyBatchMissing','Готовая партия не найдена.')
      const prior=batch.discarded
      if(prior?.id===input.id){if(prior.servings!==input.servings||prior.expiresOn!==input.confirmedExpiredOn)throw new PlanningFailure('CONFLICT','discardRecordExists','Запись списания уже существует.');return}
      if((await this.batchesTable.toArray()).some(b=>b.disposals?.some(d=>d.id===input.id)))throw new PlanningFailure('CONFLICT','discardRecordExists','Ключ списания уже существует.')
      if(batch.expiresOn!==input.confirmedExpiredOn||batch.expiresOn>=date||batch.remainingServings!==input.servings||prior)throw new PlanningFailure('CONFLICT','batchRemainingOrExpiryChanged','Остаток или срок партии изменился.')
      const uses=await this.mealsTable.where('batchId').equals(batch.id).toArray()
      if(uses.some(m=>m.status==='planned'&&m.cookServings===0&&m.eatServings>0))throw new PlanningFailure('INVALID_STATE','skipPlannedBatchConsumption','Сначала пропустите запланированные употребления этой партии.')
      if(uses.some(m=>m.status==='cooked'&&m.eatServings>0&&(m.actualDate??m.date)>date))throw new PlanningFailure('INVALID_DATE','discardBeforeConsumption','Дата списания не может быть раньше записанного употребления.')
      await this.batchesTable.update(batch.id,{remainingServings:0,discarded:{id:input.id,date,expiresOn:input.confirmedExpiredOn,servings:input.servings}})
    }))
  })}
  async copyMeal(input:{sourceId:string;id:string;date:string;cookOnly?:boolean}):Promise<MealPlanRecord>{return diagnoseMutation('planning','copyMeal',async(_setContext,trace)=>{
    dateCheck(input.date);if(!input.id||input.id===input.sourceId)throw new PlanningFailure('CONFLICT','copyNewId','Для копии нужен новый идентификатор.')
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
      await this.assertUnreservedOccurrenceId(input.id)
      const source=await this.readOrMaterializeMeal(input.sourceId)
      if(!source||source.status!=='planned')throw new PlanningFailure('INVALID_STATE','copyOnlyPlanned','Можно копировать только запланированное событие.')
      if(source.restaurant){const {repeat,...creation}=source.restaurant.creation;void repeat;const row:MealPlanRecord={...structuredClone(source),id:input.id,date:input.date,restaurant:{...source.restaurant,creation:{...creation,date:input.date}}};await this.mealsTable.add(row);return row}
      if(source.directProduct){
        const d=source.directProduct
        await this.checkDirectStock(d.lotId,input.date,d.quantity,d.unit)
        const row:MealPlanRecord={...structuredClone(source),id:input.id,date:input.date}
        await this.mealsTable.add(row);return row
      }
      if(source.cookServings===0){
        if(!source.batchId)throw new PlanningFailure('NOT_FOUND','consumptionBatchMissing','Партия употребления не найдена.')
        // Same transaction scope, rechecks capacity including original reservation and date/expiry.
        return this.scheduleEating({id:input.id,batchId:source.batchId,date:input.date,servings:source.eatServings,slot:source.slot,cookOnly:input.cookOnly})
      }
      const row:MealPlanRecord={id:input.id,date:input.date,recipeId:source.recipeId,cookServings:source.cookServings,eatServings:input.cookOnly?0:source.eatServings,snapshot:structuredClone(source.snapshot),slot:source.slot,status:'planned',batchId:input.id}
      await this.mealsTable.add(row);return row
    }))
  })}
  async setBatchExpiry(input:{batchId:string;expiresOn?:string}):Promise<void>{return diagnoseMutation('planning','setBatchExpiry',async(_setContext,trace)=>{
    if(input.expiresOn)dateCheck(input.expiresOn)
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.batchesTable,this.mealsTable],async()=>{
      const batch=await this.batchesTable.get(input.batchId);if(!batch)throw new PlanningFailure('NOT_FOUND','readyBatchMissing','Готовая партия не найдена.')
      const date=input.expiresOn||undefined
      if(date&&date<batch.cookedDate)throw new PlanningFailure('INVALID_DATE','expiryBeforeCook',"Срок хранения не может быть раньше приготовления.")
      const uses=await this.mealsTable.where('batchId').equals(batch.id).toArray()
      if(date&&uses.some(m=>m.status==='cooked'&&m.eatServings>0&&!m.expiredAtConsumption&&(m.actualDate??m.date)>date))throw new PlanningFailure('INVALID_DATE','expiryBeforeConsumed',"Срок хранения не может быть раньше уже подтверждённого употребления.")
      // A new expiry may conflict with a planned future eating event; retain it and expose warning.
      if(date)await this.batchesTable.update(batch.id,{expiresOn:date})
      else {const {expiresOn,...rest}=batch;void expiresOn;await this.batchesTable.put(rest)}
    }))
  })}
  async skipMeal(id:string):Promise<void>{return diagnoseMutation('planning','skipMeal',async(_setContext,trace)=>{await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.cookingSeriesTable],async()=>{
    const meal=await this.readOrMaterializeMeal(id);if(!meal||meal.status==='skipped')return;if(meal.status==='cooked')throw new PlanningFailure('INVALID_STATE','skipCookedCannotRestore','Нельзя вернуть уже списанные продукты через пропуск.')
    if(meal.cookServings>0&&(await this.mealsTable.where('batchId').equals(meal.id).toArray()).some(x=>x.id!==meal.id&&x.status==='planned'))throw new PlanningFailure('INVALID_STATE','skipPlannedBatchConsumption','Сначала пропустите запланированные употребления этой партии.')
    await this.mealsTable.update(id,{status:'skipped'})
  }))})}
  async moveMeal(id:string,date:string):Promise<void>{return diagnoseMutation('planning','moveMeal',async(_setContext,trace)=>{dateCheck(date);await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
    const meal=await this.readOrMaterializeMeal(id);if(!meal||meal.status!=='planned')throw new PlanningFailure('INVALID_STATE','moveOnlyPlanned','Перенос доступен только для запланированного события.')
    if(meal.directProduct){const d=meal.directProduct;await this.checkDirectStock(d.lotId,date,d.quantity,d.unit,id)}
    else if(meal.cookServings>0){const dependent=await this.mealsTable.where('batchId').equals(meal.id).toArray();if(dependent.some(x=>x.id!==id&&x.status==='planned'&&x.date<date))throw new PlanningFailure('INVALID_DATE','batchCookAfterConsumption','Партия будет приготовлена после запланированного употребления.')}
    else if(meal.batchId){const batch=await this.batchesTable.get(meal.batchId),cook=await this.mealsTable.get(meal.batchId);if(date<(batch?.cookedDate??cook?.date??date)||(batch?.expiresOn&&date>batch.expiresOn))throw new PlanningFailure('INVALID_DATE','dateOutsideBatch','Дата вне срока партии.')}
    await this.mealsTable.update(id,{date})
  }))})}
  /** Allocate every still-generic row for this ingredient in one planned cook.
   *  Nutrition/quantities remain frozen, explicit rows and other meals are untouched. */
  async assignProduct(input:{mealId:string;ingredientId:string;productId:string}):Promise<void>{return diagnoseMutation('planning','assignProduct',async(_setContext,trace)=>{
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.ingredientsTable,this.productsTable,this.cookingSeriesTable],async()=>{
      const meal=await this.readOrMaterializeMeal(input.mealId)
      if(!meal||meal.status!=='planned'||meal.cookServings<=0)throw new PlanningFailure('INVALID_STATE','plannedCookingRequired','Выберите запланированное приготовление.')
      const ingredient=await this.ingredientsTable.get(input.ingredientId),product=await this.productsTable.get(input.productId)
      if(!ingredient||!product||product.ingredientId!==ingredient.id)throw new PlanningFailure('INVALID_STATE','productIngredientMismatch','Выбранный товар не соответствует ингредиенту.')
      const unresolved=meal.snapshot.items.filter(item=>item.ingredientId===ingredient.id&&!item.productId)
      if(!unresolved.length)throw new PlanningFailure('CONFLICT','ingredientAlreadyAllocated','Этот ингредиент уже распределён на товары.')
      if(unresolved.some(item=>item.normalizedUnit!==ingredient.baseUnit||item.normalizedQty===undefined||!validQty(item.normalizedQty)))throw new PlanningFailure('invalid','ingredientUnitQuantityMismatch','Единицы или количество ингредиента не соответствуют товару.')
      const snapshot:PlanSnapshot={...meal.snapshot,items:meal.snapshot.items.map(item=>item.ingredientId===ingredient.id&&!item.productId?{...item,productId:product.id}:item)}
      const dependents=await this.mealsTable.where('batchId').equals(meal.id).toArray()
      if(dependents.some(m=>m.id!==meal.id&&m.cookServings===0&&m.status==='cooked'))throw new PlanningFailure('INVALID_STATE','batchAlreadyConsumed','У партии уже есть подтверждённое употребление.')
      await this.mealsTable.update(meal.id,{snapshot})
      for(const dependent of dependents){
        if(dependent.id!==meal.id&&dependent.cookServings===0&&dependent.status!=='cooked')await this.mealsTable.update(dependent.id,{snapshot})
      }
    }))
  })}
  async markCooked(id:string,actualDate=this.today(),expiresOn?:string,cookOnly=false):Promise<void>{return diagnoseMutation('planning','markCooked',async (setContext,trace)=>{
    setContext({transaction:'notStarted'})
    if(!isLocalDate(actualDate))throw new PlanningFailure('INVALID_DATE','date',"Укажите корректную дату.");if(actualDate>this.today())throw new PlanningFailure('INVALID_DATE','futureRecord',"Дата записи не может быть в будущем.");if(expiresOn){if(!isLocalDate(expiresOn))throw new PlanningFailure('INVALID_DATE','date',"Укажите корректную дату.");if(expiresOn<actualDate)throw new PlanningFailure('INVALID_DATE','expiryBeforeCook',"Срок хранения не может быть раньше приготовления.")}
    let requiredIngredientsCount:number|undefined,missingIngredientsCount:number|undefined,alreadyDone=false,entered=false
    try{await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.operationsTable,this.ingredientsTable,this.productsTable,this.cookingSeriesTable],async()=>{
      entered=true
      const meal=await this.readOrMaterializeMeal(id);if(!meal)throw new PlanningFailure('NOT_FOUND','eventMissing',"Событие не найдено.")
      if(meal.status==='cooked'){alreadyDone=true;return};if(meal.status!=='planned')throw new PlanningFailure('INVALID_STATE','eventSkipped',"Событие пропущено.")
      const time=meal.eatServings>0&&!(cookOnly&&meal.cookServings>0)?this.actualTimeFields(actualDate,undefined,true):{}
      if(meal.restaurant){if(expiresOn)throw new PlanningFailure('INVALID_STATE','expiryCookingOnly','Срок хранения относится к приготовлению.');await this.mealsTable.update(id,{status:'cooked',actualDate,...time});return}
      if(meal.directProduct){
        if(expiresOn)throw new PlanningFailure('INVALID_STATE','expirySettingCookingOnly','Настройка срока хранения относится только к приготовлению.')
        const d=meal.directProduct,lot=await this.stockTable.get(d.lotId)
        if(!lot||lot.state!=='active'||lot.productId!==d.productId||lot.unit!==d.unit||lot.purchasedOn>actualDate||(lot.expiresOn&&lot.expiresOn<actualDate))throw new PlanningFailure('INVALID_STATE','batchUnavailableOrExpired',"Партия недоступна или просрочена.")
        const product=await this.productsTable.get(d.productId),ingredient=await this.ingredientsTable.get(d.ingredientId)
        if(!product||!ingredient||product.ingredientId!==ingredient.id||ingredient.baseUnit!==d.unit||!validQty(d.quantity))throw new PlanningFailure('INVALID_RECIPE','batchProductOrUnitMissing','Товар или единица партии не найдены.')
        const claim=directReservations([lot],await this.mealsTable.toArray()).claims.find(c=>c.meal.id===id)
        requiredIngredientsCount=1;missingIngredientsCount=!claim||claim.covered<d.quantity?1:0
        if(missingIngredientsCount)throw new PlanningFailure('INSUFFICIENT_STOCK','lotQtyShort',"В этой партии недостаточно количества. Проверьте запас.")
        const key=`eat-stock:${id}`,afterQty=lot.remainingQty-d.quantity
        await this.stockTable.update(lot.id,{remainingQty:afterQty})
        await this.operationsTable.add({id:key,kind:'consume',occurredAt:this.clock(),referenceId:id,idempotencyKey:key,intent:key,
          lines:[{lotId:lot.id,productId:lot.productId,unit:lot.unit,beforeQty:lot.remainingQty,afterQty,consumedQty:d.quantity}]})
      } else if(meal.cookServings===0){
        if(expiresOn)throw new PlanningFailure('INVALID_STATE','expirySettingCookingOnly','Настройка срока хранения относится только к приготовлению.')
        const batch=meal.batchId?await this.batchesTable.get(meal.batchId):undefined
        if(!batch||batch.cookedDate>actualDate||(batch.expiresOn&&batch.expiresOn<actualDate)||servingMilli(batch.remainingServings)<servingMilli(meal.eatServings))throw new PlanningFailure('INVALID_STATE','batchNotReady',"Партия ещё не готова, закончилась или просрочена.")
        await this.batchesTable.update(batch.id,{remainingServings:(servingMilli(batch.remainingServings)-servingMilli(meal.eatServings))/1000})
      } else {
        const {forecast,products,ingredients}=await this.catalog()
        requiredIngredientsCount=new Set(meal.snapshot.items.map(item=>item.ingredientId)).size
        if(!requiredIngredientsCount||meal.snapshot.items.some(item=>!ingredients.some(i=>i.id===item.ingredientId&&i.baseUnit===item.normalizedUnit)))throw new PlanningFailure('INVALID_RECIPE','recipeMissingData',"В рецепте не хватает данных, чтобы списать продукты.")
        const stock=await this.stock(),{held}=directReservations(stock,await this.mealsTable.toArray())
        const genericProductIds=new Set(products.filter(p=>{const i=ingredients.find(row=>row.id===p.ingredientId);return i&&isGenericIngredientProduct(p,i)}).map(p=>p.id))
        const allocation=allocateCookingStock({meal,date:actualDate,products:forecast,stock:stock.filter(l=>!l.openedOn||l.openedOn<=actualDate).map(l=>({...l,remainingQty:l.remainingQty-(held.get(l.id)??0)})),genericProductIds})
        missingIngredientsCount=allocation.ok?allocation.generic.filter(row=>row.notTracked>0).length:new Set(allocation.shortages.map(shortage=>products.find(product=>product.id===shortage.productId)?.ingredientId??shortage.productId)).size
        if(!allocation.ok){const items=allocation.shortages.map(x=>`${products.find(p=>p.id===x.productId)?.name??x.productId}: ${x.short/1000} ${x.unit}`).join(', ');throw new PlanningDetailFailure('INSUFFICIENT_STOCK','Не хватает продуктов дома: '+items+'. Сначала отметьте покупку.',describeMessage('planning.detail.stockShortage',{items}))}
        if(allocation.lines.length){
          const lines=allocation.lines.map(line=>{const reserved=held.get(line.lotId)??0;return {...line,beforeQty:line.beforeQty+reserved,afterQty:line.afterQty+reserved}})
          for(const line of lines)await this.stockTable.update(line.lotId,{remainingQty:line.afterQty})
          const key=`cook:${id}`
          await this.operationsTable.add({id:key,kind:'consume',occurredAt:this.clock(),referenceId:id,idempotencyKey:key,lines,intent:key})
        }
        await this.batchesTable.add({id:meal.id,mealPlanId:meal.id,recipeId:meal.recipeId,snapshot:meal.snapshot,producedServings:meal.cookServings,remainingServings:(servingMilli(meal.cookServings)-(cookOnly?0:servingMilli(meal.eatServings)))/1000,cookedDate:actualDate,...(expiresOn?{expiresOn}:{})})
      }
      await this.mealsTable.update(id,{status:'cooked',actualDate,...time,...(cookOnly&&meal.cookServings>0?{eatServings:0}:{})})
    }));setContext({requiredIngredientsCount,missingIngredientsCount,transaction:'committed',outcome:alreadyDone?'alreadyDone':'committed'})
    }catch(error){setContext({requiredIngredientsCount,missingIngredientsCount,transaction:entered?'rolledBack':'notStarted',outcome:entered?'rolledBack':'failed'});throw error}
  })}
  /** Explicitly recorded existing inventory uses the same receipt journal,
   * but distinct canonical intent and a visible provenance note.
   * Both receipt methods return the committed lot ID, including a retry. */
  addExistingStock(input:{key:string;productId:string;quantity:number;unit:BaseUnit;purchasedOn:string;expiresOn?:string},diagnosticTrace?:DiagnosticTrace):Promise<string>{return diagnoseMutation('stock','addExistingStock',(_setContext,trace)=>{
    return this.receiveStock(input,true,trace)
  },diagnosticTrace)}
  purchase(input:{key:string;productId:string;quantity:number;unit:BaseUnit;purchasedOn:string;expiresOn?:string},diagnosticTrace?:DiagnosticTrace):Promise<string>{return diagnoseMutation('stock','purchase',(_setContext,trace)=>{
    return this.receiveStock(input,false,trace)
  },diagnosticTrace)}
  /** Explicit quick receipt for an unassigned ingredient. The forecast
   * row, canonical unbranded catalogue record and journal become one
   * transaction; any stale row or collision rolls back without a purchase. */
  async purchaseIngredientNeed(input:{key:string;ingredientId:string;date:string;quantity:number;unit:BaseUnit;purchasedOn:string;expectedIngredientExpiry?:Readonly<Record<string,string>>}):Promise<string>{return diagnoseMutation('stock','purchaseIngredientNeed',async(_setContext,trace)=>{
    dateCheck(input.date);dateCheck(input.purchasedOn)
    if(!input.key||!input.ingredientId||!validQty(input.quantity)||input.purchasedOn!==this.today()||input.date<input.purchasedOn)throw new PlanningFailure('CONFLICT','needChanged',"Потребность изменилась. Обновите прогноз.")
    const productId=genericIngredientProductId(input.ingredientId)
    const receipt={key:input.key,productId,quantity:input.quantity,unit:input.unit,purchasedOn:input.purchasedOn}
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.settingsTable,this.mealsTable,this.batchesTable,this.productsTable,this.ingredientsTable,this.stockTable,this.operationsTable,this.cookingSeriesTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first()
      if(prior)return this.purchase(receipt)
      const ingredient=await this.ingredientsTable.get(input.ingredientId)
      if(!ingredient||ingredient.baseUnit!==input.unit)throw new PlanningFailure('CONFLICT','ingredientChanged',"Ингредиент или единица изменились.")
      const forecast=await this.forecast(input.purchasedOn,input.expectedIngredientExpiry)
      const row=forecast.ingredientNetDemand.find(row=>row.ingredientId===input.ingredientId&&row.date===input.date&&row.unit===input.unit)
      if(!row||row.additionalShort!==input.quantity)throw new PlanningFailure('CONFLICT','needQuantityChanged',"Потребность изменилась. Проверьте новое количество.")
      await this.ensureGenericIngredientProduct(ingredient)
      return this.purchase(receipt)
    }))
  })}
  /** A confirmed loose ingredient receipt creates the canonical no-brand
   * reference and stock journal in the same transaction. */
  async purchaseIngredient(input:{key:string;ingredientId:string;quantity:number;unit:BaseUnit;purchasedOn:string;expiresOn?:string},diagnosticTrace?:DiagnosticTrace):Promise<string>{return diagnoseMutation('stock','purchaseIngredient',async(_setContext,trace)=>{
    const productId=genericIngredientProductId(input.ingredientId)
    const receipt={key:input.key,productId,quantity:input.quantity,unit:input.unit,purchasedOn:input.purchasedOn,expiresOn:input.expiresOn}
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.productsTable,this.ingredientsTable,this.stockTable,this.operationsTable],async()=>{
      if(await this.operationsTable.where('idempotencyKey').equals(input.key).first())return this.purchase(receipt)
      const ingredient=await this.ingredientsTable.get(input.ingredientId)
      if(!ingredient||ingredient.baseUnit!==input.unit)throw new PlanningFailure('CONFLICT','ingredientChanged',"Ингредиент или единица изменились.")
      await this.ensureGenericIngredientProduct(ingredient)
      return this.purchase(receipt)
    }))
  },diagnosticTrace)}
  /** An explicit outside-stock ingredient consumption preserves the existing
   * immutable product snapshot and never writes a stock operation. */
  async recordIngredientEating(input:{id:string;ingredientId:string;date:string;quantity:number;unit:BaseUnit;actualTime?:string},diagnosticTrace?:DiagnosticTrace):Promise<MealPlanRecord>{return diagnoseMutation('stock','recordIngredientEating',async(_setContext,trace)=>{
    const productId=genericIngredientProductId(input.ingredientId)
    const eating={id:input.id,productId,date:input.date,quantity:input.quantity,unit:input.unit,actualTime:input.actualTime}
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable,this.cookingSeriesTable],async()=>{
      if(await this.mealsTable.get(input.id))return this.recordProductEating(eating)
      const ingredient=await this.ingredientsTable.get(input.ingredientId)
      if(!ingredient||ingredient.baseUnit!==input.unit)throw new PlanningFailure('CONFLICT','ingredientChanged',"Ингредиент или единица изменились.")
      await this.ensureGenericIngredientProduct(ingredient)
      return this.recordProductEating(eating)
    }))
  },diagnosticTrace)}
  private async ensureGenericIngredientProduct(ingredient:Ingredient):Promise<void>{
    const productId=genericIngredientProductId(ingredient.id)
    const canonical=validateProduct({id:productId,ingredientId:ingredient.id,name:ingredient.name+' · Без марки',purchaseMode:'loose',packageUnit:ingredient.baseUnit,source:'manual'},ingredient,this.clock())
    const existing=await this.productsTable.get(productId)
    if(existing){
        // A reserved ID cannot accidentally become another real SKU. If the
        // user subsequently edited its card, use ordinary explicit purchase.
        if(!isGenericIngredientProduct(existing,ingredient))
          throw new PlanningFailure('CONFLICT','genericProductChanged',"Карточка «Без марки» уже изменена. Выберите конкретный товар.")
    }else await this.productsTable.add(canonical)
  }
  private async receiveStock(input:{key:string;productId:string;quantity:number;unit:BaseUnit;purchasedOn:string;expiresOn?:string},existing:boolean,trace?:DiagnosticTrace):Promise<string>{
    dateCheck(input.purchasedOn);if(input.purchasedOn>this.today())throw new PlanningFailure('INVALID_DATE',existing?'receiptFutureHome':'receiptFuturePurchase',existing?"Запас нельзя внести будущей датой.":"Дата покупки не может быть в будущем.");if(input.expiresOn){dateCheck(input.expiresOn);if(input.expiresOn<input.purchasedOn)throw new PlanningFailure('INVALID_DATE',existing?'receiptExpiryHome':'receiptExpiryPurchase',existing?"Срок годности раньше даты добавления запаса.":"Срок годности раньше даты покупки.")}
    if(!input.key||!validQty(input.quantity))throw new PlanningFailure('invalid','positiveQuantity',"Укажите положительное количество.")
    const intent=JSON.stringify([existing?'existing-stock':'purchase',input.productId,input.quantity,input.unit,input.purchasedOn,input.expiresOn??null]);
    return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.stockTable,this.operationsTable,this.productsTable,this.ingredientsTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first();if(prior){if(prior.intent!==intent||prior.kind!=='purchase'||!prior.referenceId)throw new PlanningFailure('CONFLICT',existing?'receiptConflictHome':'receiptConflictPurchase',existing?"Ключ операции уже использован для другой записи запаса.":"Ключ операции уже использован для другой покупки.");return prior.referenceId}
      const product=await this.productsTable.get(input.productId),ingredient=product?await this.ingredientsTable.get(product.ingredientId):undefined
      if(!product||!ingredient||ingredient.baseUnit!==input.unit)throw new PlanningFailure('INVALID_STATE','productOrUnitMissing',"Товар или единица не найдены.")
      const id=`purchase:${input.key}`
      await this.stockTable.add({id,productId:product.id,unit:input.unit,initialQty:input.quantity,remainingQty:input.quantity,purchasedOn:input.purchasedOn,expiresOn:input.expiresOn,state:'active'})
      await this.operationsTable.add({id,kind:'purchase',occurredAt:this.clock(),referenceId:id,idempotencyKey:input.key,lines:[{lotId:id,productId:product.id,unit:input.unit,beforeQty:0,afterQty:input.quantity,consumedQty:0}],intent,...(existing?{note:'Запас дома'}:{})})
      return id
    }))
  }
  async adjust(input:{key:string;lotId:string;remainingQty:number;discard?:boolean;note?:string}):Promise<void>{return diagnoseMutation('stock','adjust',async(_setContext,trace)=>{
    if(!input.key||!validQty(input.remainingQty,true)||input.discard&&input.remainingQty!==0)throw new PlanningFailure('invalid','invalidRemaining',"Укажите корректный остаток.")
    const intent=JSON.stringify(['adjust',input.lotId,input.remainingQty,!!input.discard,input.note??null])
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.stockTable,this.operationsTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first();if(prior){if(prior.intent!==intent)throw new PlanningFailure('CONFLICT','adjustmentConflict',"Ключ уже использован для другой корректировки.");return}
      const lot=await this.stockTable.get(input.lotId);if(!lot||lot.state!=='active'||input.remainingQty>lot.initialQty)throw new PlanningFailure('INVALID_STATE','lotInvalidRemaining',"Партия недоступна или остаток выше исходного количества.")
      await this.stockTable.update(lot.id,{remainingQty:input.remainingQty,state:input.discard?'discarded':'active'})
      await this.operationsTable.add({id:`adjust:${input.key}`,kind:input.discard?'discard':'adjust',occurredAt:this.clock(),referenceId:lot.id,idempotencyKey:input.key,lines:[{lotId:lot.id,productId:lot.productId,unit:lot.unit,beforeQty:lot.remainingQty,afterQty:input.remainingQty,consumedQty:Math.max(0,lot.remainingQty-input.remainingQty)}],note:input.note,intent})
    }))
  })}
  async reverseOperation(input:{key:string;operationId:string;note?:string}):Promise<void>{return diagnoseMutation('stock','reverseOperation',async(_setContext,trace)=>{
    if(!input.key||!input.operationId)throw new PlanningFailure('invalid','reversalInvalidKey',"Некорректный ключ обратной операции.")
    const intent=JSON.stringify(['reverse',input.operationId,input.note??null])
    await diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.stockTable,this.operationsTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first()
      if(prior){if(prior.intent!==intent)throw new PlanningFailure('CONFLICT','operationKeyConflict',"Ключ уже использован для другой операции.");return}
      const operation=await this.operationsTable.get(input.operationId);if(!operation)throw new PlanningFailure('NOT_FOUND','operationMissing',"Операция не найдена.")
      const reason=reversalReasonCode(operation,await this.operationsTable.toArray(),await this.stockTable.toArray())
      if(reason)throw new PlanningDetailFailure('INVALID_STATE',reversalReasonText[reason],describeMessage(`shopping.reversal.${reason}`))
      const line=operation.lines[0]!
      await this.stockTable.update(line.lotId,{remainingQty:line.beforeQty,state:operation.kind==='purchase'?'discarded':'active'})
      await this.operationsTable.add({id:`reverse:${input.key}`,kind:'reversal',occurredAt:this.clock(),referenceId:operation.id,idempotencyKey:input.key,
        lines:[{lotId:line.lotId,productId:line.productId,unit:line.unit,beforeQty:line.afterQty,afterQty:line.beforeQty,consumedQty:Math.max(0,line.afterQty-line.beforeQty)}],note:input.note,intent})
    }))
  })}
  async forecast(start:string,expectedIngredientExpiry?:Readonly<Record<string,string>>):Promise<PlanningResult>{
    dateCheck(start)
    return this.db.transaction('r',[this.settingsTable,this.stockTable,this.mealsTable,this.ingredientsTable,this.productsTable,this.batchesTable,this.cookingSeriesTable],async()=>{
      const settings=await this.settings(),{forecast}=await this.catalog()
      const stock=await this.stock(),existing=await this.meals(),series=await this.cookingSeries(),cookedBatches=await this.batches(),end=addDays(start,settings.horizonDays-1)
      const meals=[...existing,...projectCookingOccurrences(series,existing,start,end,this.today())]
      if(stock.some(l=>l.state==='active'&&l.purchasedOn>start))throw new PlanningFailure('INVALID_DATE','forecastBeforePurchases','План начинается раньше уже записанных покупок. Выберите более позднюю дату.')
      return planPurchases({start,end,products:forecast,stock,meals,cookedBatches,expectedIngredientExpiry,shoppingWeekdays:settings.shoppingWeekdays})
    })
  }
}
export const planning=new PlanningRepository(catalogue.db)
