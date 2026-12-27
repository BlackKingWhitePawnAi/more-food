import type Dexie from 'dexie'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { addDays, allocateActualStock, buildDemand, expandRepeat, isLocalDate, planPurchases, type BaseUnit, type ForecastProduct, type PlanningResult, type Weekday } from '../../domain/forecast'
import { calculateNutrition } from '../../domain/nutrition'
import { convertQuantity } from '../../domain/quantities'
import type { ResolvedRecipe } from '../../domain/recipes'
import { recipeItemContext } from '../../domain/recipes/catalogue-adapter'
import { catalogue } from '../catalogue/repository'
import type { RecipeRecord, RecipeItemRecord } from '../recipes/types'
import type { CookedBatchRecord, MealPlanRecord, PlanningSettingsRecord, PlanSnapshot, StockLotRecord, StockOperationRecord } from './types'

export function localToday(date=new Date()): string {return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`}
const ALL:Weekday[]=[1,2,3,4,5,6,7]
const defaultSettings=():PlanningSettingsRecord=>({id:'planning',shoppingWeekdays:[...ALL],horizonDays:7})
function dateCheck(value:string):void {if(!isLocalDate(value)) throw new Error('Укажите корректную дату.')}
function validServings(value:number,zero=false):boolean {return Number.isFinite(value)&&Math.round(value*1000)/1000===value&&Number.isSafeInteger(Math.round(value*1000))&&(zero?value>=0:value>0)}
function validQty(value:number,zero=false):boolean {return Number.isSafeInteger(value)&&(zero?value>=0:value>0)}
function servingMilli(value:number):number {return Math.round(value*1000)}
export function forecastProduct(product:Product, ingredient:Ingredient): ForecastProduct {
  const factors={densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG}
  const convert=(qty?:number)=>{if(qty===undefined) return undefined;const result=convertQuantity({milli:qty,unit:product.packageUnit},ingredient.baseUnit,factors);return result.ok?result.value.milli:0}
  return {id:product.id,ingredientId:ingredient.id,unit:ingredient.baseUnit,purchaseMode:product.purchaseMode,
    packageQty:convert(product.packageQty),purchaseStep:convert(product.purchaseStep),shelfLifeDays:product.shelfLifeDays}
}
export function frozenSnapshot(recipe:ResolvedRecipe, ingredients:readonly Ingredient[],products:readonly Product[]):PlanSnapshot {
  const enriched=recipe.items.map(item=>{
    const ingredient=ingredients.find(x=>x.id===item.ingredientId)
    if(!ingredient) throw new Error('Ингредиент рецепта не найден.')
    const productId=item.productId??ingredient.preferredProductId,product=products.find(p=>p.id===productId&&p.ingredientId===ingredient.id)
    if(!product) throw new Error(`Для ингредиента «${ingredient.name}» выберите товар в рецепте или назначьте любимый товар в каталоге.`)
    if(item.normalizedQty.unit!==ingredient.baseUnit) throw new Error('Единицы рецепта не совпадают с каталогом.')
    if(item.productId) return item
    const context=recipeItemContext(ingredient,product)
    if(!context.ok)throw new Error(context.error.message)
    return {...item,productId:product.id,nutritionSources:context.value.nutritionSources}
  })
  const nutrition=calculateNutrition({...recipe,items:enriched});if(!nutrition.ok) throw new Error(nutrition.error.message)
  const items=enriched.map(item=>({ingredientId:item.ingredientId,productId:item.productId,normalizedQty:item.normalizedQty.milli,normalizedUnit:item.normalizedQty.unit}))

  return {title:recipe.title,servings:recipe.servings,items,perServing:nutrition.value.perServing}
}
export class PlanningRepository {
  constructor(public readonly db:Dexie,private readonly clock=()=>new Date().toISOString(),private readonly today=()=>localToday()){}
  get mealsTable(){return this.db.table<MealPlanRecord,string>('mealPlans')}
  get batchesTable(){return this.db.table<CookedBatchRecord,string>('cookedBatches')}
  get stockTable(){return this.db.table<StockLotRecord,string>('stockLots')}
  get operationsTable(){return this.db.table<StockOperationRecord,string>('stockOperations')}
  get settingsTable(){return this.db.table<PlanningSettingsRecord,string>('settings')}
  get recipesTable(){return this.db.table<RecipeRecord,string>('recipes')}
  get recipeItemsTable(){return this.db.table<RecipeItemRecord,string>('recipeItems')}
  get productsTable(){return this.db.table<Product,string>('products')}
  get ingredientsTable(){return this.db.table<Ingredient,string>('ingredients')}
  async settings():Promise<PlanningSettingsRecord>{return (await this.settingsTable.get('planning'))??defaultSettings()}
  async saveSettings(days:readonly Weekday[],horizonDays:number):Promise<void>{
    if(days.some(d=>!ALL.includes(d))||!Number.isInteger(horizonDays)||horizonDays<1||horizonDays>31)throw new Error('Проверьте дни покупок и период до 31 дня.')
    await this.settingsTable.put({id:'planning',shoppingWeekdays:[...new Set(days)].sort((a,b)=>a-b),horizonDays})
  }
  meals(){return this.mealsTable.orderBy('date').toArray()}
  batches(){return this.batchesTable.toArray()}
  stock(){return this.stockTable.toArray()}
  operations(){return this.operationsTable.orderBy('occurredAt').reverse().toArray()}
  private async catalog(){const ingredients=await this.ingredientsTable.toArray(),products=await this.productsTable.toArray();return {ingredients,products,forecast:products.map(p=>{const i=ingredients.find(x=>x.id===p.ingredientId);if(!i)throw new Error(`Ингредиент товара ${p.name} не найден.`);return forecastProduct(p,i)})}}
  async scheduleCooking(input:{id:string;recipe:ResolvedRecipe & {updatedAt?:string};date:string;cookServings:number;eatServings:number;slot?:string;repeat?:{end:string;days:Weekday[]}}):Promise<MealPlanRecord[]> {
    dateCheck(input.date)
    if(!input.id||!validServings(input.cookServings)||!validServings(input.eatServings,true)||input.eatServings>input.cookServings)throw new Error('Порции должны быть положительными; съедаемые не больше приготовленных.')
    if(input.repeat&&(!input.repeat.days.length||input.repeat.end<input.date||input.repeat.end>addDays(input.date,30)))throw new Error('Выберите дни повторения и период до 31 дня.')
    return this.db.transaction('rw',[this.mealsTable,this.productsTable,this.ingredientsTable,this.recipesTable,this.recipeItemsTable],async()=>{
      const stored=await this.recipesTable.get(input.recipe.id)
      if(!stored) throw new Error('Рецепт удалён. Выберите сохранённый рецепт.')
      if(input.recipe.updatedAt!==undefined&&input.recipe.updatedAt!==stored.updatedAt)throw new Error('Рецепт изменён. Выберите обновлённый рецепт.')
      const itemRows=await this.recipeItemsTable.where('recipeId').equals(stored.id).sortBy('order')
      if(!itemRows.length)throw new Error('В рецепте нет ингредиентов.')
      const current:ResolvedRecipe={...stored,items:itemRows.map(({recipeId,order,...item})=>{void recipeId;void order;return item})}
      const {ingredients,products}=await this.catalog();const snapshot=frozenSnapshot(current,ingredients,products)
      const template={recipeId:input.recipe.id,cookServings:input.cookServings,eatServings:input.eatServings,snapshot}
      const events=input.repeat?expandRepeat({start:input.date,end:input.repeat.end,weekdays:input.repeat.days,template,idPrefix:input.id}):[{...template,id:input.id,date:input.date,status:'planned' as const}]
      if(!events.length)throw new Error('Нет подходящих дат повторения.')
      const rows:MealPlanRecord[]=events.map(event=>({...event,snapshot:{...snapshot,items:snapshot.items.map(x=>({...x}))},batchId:event.id,slot:input.slot}))
      await this.mealsTable.bulkAdd(rows);return rows
    })
  }
  async scheduleEating(input:{id:string;batchId:string;date:string;servings:number;slot?:string}):Promise<MealPlanRecord>{
    dateCheck(input.date);if(!validServings(input.servings))throw new Error('Укажите положительное число порций.')
    return this.db.transaction('rw',[this.mealsTable,this.batchesTable],async()=>{
      const batch=await this.batchesTable.get(input.batchId),cook=await this.mealsTable.get(input.batchId)
      if(!batch&&(!cook||cook.status!=='planned'||cook.cookServings<=0))throw new Error('Выбранная партия приготовления недоступна.')
      const sourceDate=batch?.cookedDate??cook!.date
      if(input.date<sourceDate||(batch?.expiresOn&&input.date>batch.expiresOn))throw new Error('Дата употребления не подходит партии.')
      const available=servingMilli(batch?.remainingServings??(cook!.cookServings-cook!.eatServings))
      const reserved=(await this.mealsTable.where('batchId').equals(input.batchId).toArray()).filter(m=>m.cookServings===0&&m.status==='planned').reduce((n,m)=>n+servingMilli(m.eatServings),0)
      if(servingMilli(input.servings)>available-reserved)throw new Error('В этой партии недостаточно свободных порций.')
      const row:MealPlanRecord={id:input.id,date:input.date,recipeId:batch?.recipeId??cook!.recipeId,cookServings:0,eatServings:input.servings,snapshot:batch?.snapshot??cook!.snapshot,status:'planned',batchId:input.batchId,slot:input.slot}
      await this.mealsTable.add(row);return row
    })
  }
  async skipMeal(id:string):Promise<void>{await this.db.transaction('rw',[this.mealsTable],async()=>{
    const meal=await this.mealsTable.get(id);if(!meal||meal.status==='skipped')return;if(meal.status==='cooked')throw new Error('Нельзя отменить фактическое списание через пропуск.')
    if(meal.cookServings>0&&(await this.mealsTable.where('batchId').equals(meal.id).toArray()).some(x=>x.id!==meal.id&&x.status==='planned'))throw new Error('Сначала пропустите запланированные употребления этой партии.')
    await this.mealsTable.update(id,{status:'skipped'})
  })}
  async moveMeal(id:string,date:string):Promise<void>{dateCheck(date);await this.db.transaction('rw',[this.mealsTable,this.batchesTable],async()=>{
    const meal=await this.mealsTable.get(id);if(!meal||meal.status!=='planned')throw new Error('Перенос доступен только для запланированного события.')
    if(meal.cookServings>0){const dependent=await this.mealsTable.where('batchId').equals(meal.id).toArray();if(dependent.some(x=>x.id!==id&&x.status==='planned'&&x.date<date))throw new Error('Партия будет приготовлена после запланированного употребления.')}
    else if(meal.batchId){const batch=await this.batchesTable.get(meal.batchId),cook=await this.mealsTable.get(meal.batchId);if(date<(batch?.cookedDate??cook?.date??date)||(batch?.expiresOn&&date>batch.expiresOn))throw new Error('Дата вне срока партии.')}
    await this.mealsTable.update(id,{date})
  })}
  async markCooked(id:string,actualDate=localToday()):Promise<void>{
    dateCheck(actualDate);if(actualDate>this.today())throw new Error('Фактическое событие не может быть в будущем.')
    await this.db.transaction('rw',[this.mealsTable,this.batchesTable,this.stockTable,this.operationsTable,this.ingredientsTable,this.productsTable],async()=>{
      const meal=await this.mealsTable.get(id);if(!meal)throw new Error('Событие не найдено.')
      if(meal.status==='cooked')return;if(meal.status!=='planned')throw new Error('Событие пропущено.')
      if(meal.cookServings===0){
        const batch=meal.batchId?await this.batchesTable.get(meal.batchId):undefined
        if(!batch||batch.cookedDate>actualDate||(batch.expiresOn&&batch.expiresOn<actualDate)||servingMilli(batch.remainingServings)<servingMilli(meal.eatServings))throw new Error('Партия ещё не готова, закончилась или просрочена.')
        await this.batchesTable.update(batch.id,{remainingServings:(servingMilli(batch.remainingServings)-servingMilli(meal.eatServings))/1000})
      } else {
        const {forecast,products}=await this.catalog();const built=buildDemand({start:meal.date,end:meal.date,meals:[meal],products:forecast,stock:[]})
        if(built.warnings.length||!built.demand.length)throw new Error('Снимок рецепта неполон; фактическое списание недоступно.')
        const allocation=allocateActualStock({date:actualDate,products:forecast,stock:await this.stock(),requirements:built.demand.map(x=>({productId:x.productId,unit:x.unit,quantity:x.quantity}))})
        if(!allocation.ok)throw new Error('Не хватает фактических продуктов: '+allocation.shortages.map(x=>`${products.find(p=>p.id===x.productId)?.name??x.productId}: ${x.short/1000} ${x.unit}`).join(', ')+'. Сначала отметьте покупку.')
        for(const line of allocation.lines)await this.stockTable.update(line.lotId,{remainingQty:line.afterQty})
        const key=`cook:${id}`
        await this.operationsTable.add({id:key,kind:'consume',occurredAt:this.clock(),referenceId:id,idempotencyKey:key,lines:[...allocation.lines],intent:key})
        await this.batchesTable.add({id:meal.id,mealPlanId:meal.id,recipeId:meal.recipeId,snapshot:meal.snapshot,producedServings:meal.cookServings,remainingServings:(servingMilli(meal.cookServings)-servingMilli(meal.eatServings))/1000,cookedDate:actualDate})
      }
      await this.mealsTable.update(id,{status:'cooked',actualDate})
    })
  }
  async purchase(input:{key:string;productId:string;quantity:number;unit:BaseUnit;purchasedOn:string;expiresOn?:string}):Promise<void>{
    dateCheck(input.purchasedOn);if(input.purchasedOn>this.today())throw new Error('Фактическая покупка не может быть в будущем.');if(input.expiresOn){dateCheck(input.expiresOn);if(input.expiresOn<input.purchasedOn)throw new Error('Срок годности раньше даты покупки.')}
    if(!input.key||!validQty(input.quantity))throw new Error('Укажите положительное количество.')
    const intent=JSON.stringify(['purchase',input.productId,input.quantity,input.unit,input.purchasedOn,input.expiresOn??null]);
    await this.db.transaction('rw',[this.stockTable,this.operationsTable,this.productsTable,this.ingredientsTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first();if(prior){if(prior.intent!==intent)throw new Error('Ключ операции уже использован для другой покупки.');return}
      const product=await this.productsTable.get(input.productId),ingredient=product?await this.ingredientsTable.get(product.ingredientId):undefined
      if(!product||!ingredient||ingredient.baseUnit!==input.unit)throw new Error('Товар или единица не найдены.')
      const id=`purchase:${input.key}`
      await this.stockTable.add({id,productId:product.id,unit:input.unit,initialQty:input.quantity,remainingQty:input.quantity,purchasedOn:input.purchasedOn,expiresOn:input.expiresOn,state:'active'})
      await this.operationsTable.add({id,kind:'purchase',occurredAt:this.clock(),referenceId:id,idempotencyKey:input.key,lines:[{lotId:id,productId:product.id,unit:input.unit,beforeQty:0,afterQty:input.quantity,consumedQty:0}],intent})
    })
  }
  async adjust(input:{key:string;lotId:string;remainingQty:number;discard?:boolean;note?:string}):Promise<void>{
    if(!input.key||!validQty(input.remainingQty,true)||input.discard&&input.remainingQty!==0)throw new Error('Укажите корректный остаток.')
    const intent=JSON.stringify(['adjust',input.lotId,input.remainingQty,!!input.discard,input.note??null])
    await this.db.transaction('rw',[this.stockTable,this.operationsTable],async()=>{
      const prior=await this.operationsTable.where('idempotencyKey').equals(input.key).first();if(prior){if(prior.intent!==intent)throw new Error('Ключ уже использован для другой корректировки.');return}
      const lot=await this.stockTable.get(input.lotId);if(!lot||lot.state!=='active'||input.remainingQty>lot.initialQty)throw new Error('Партия недоступна или остаток выше исходного количества.')
      await this.stockTable.update(lot.id,{remainingQty:input.remainingQty,state:input.discard?'discarded':'active'})
      await this.operationsTable.add({id:`adjust:${input.key}`,kind:input.discard?'discard':'adjust',occurredAt:this.clock(),referenceId:lot.id,idempotencyKey:input.key,lines:[{lotId:lot.id,productId:lot.productId,unit:lot.unit,beforeQty:lot.remainingQty,afterQty:input.remainingQty,consumedQty:Math.max(0,lot.remainingQty-input.remainingQty)}],note:input.note,intent})
    })
  }
  async forecast(start:string):Promise<PlanningResult>{
    dateCheck(start)
    return this.db.transaction('r',[this.settingsTable,this.stockTable,this.mealsTable,this.ingredientsTable,this.productsTable],async()=>{
      const settings=await this.settings(),{forecast}=await this.catalog()
      const stock=await this.stock(),meals=await this.meals()
      if(stock.some(l=>l.state==='active'&&l.purchasedOn>start))throw new Error('Начало прогноза раньше фактических покупок. Выберите более позднюю дату.')
      return planPurchases({start,end:addDays(start,settings.horizonDays-1),products:forecast,stock,meals,shoppingWeekdays:settings.shoppingWeekdays})
    })
  }
}
export const planning=new PlanningRepository(catalogue.db)
