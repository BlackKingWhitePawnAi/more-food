import type {LocalePreference} from '../../i18n/locale'
import {isConsumptionGroup,validGroupMembers} from '../../domain/forecast/consumptionGroup'
import {diagnoseTransaction} from '../diagnostics/mutation'
import {isActualTime} from '../../domain/nutrition/dayparts'
import {scannedConsumptionSnapshot,type ScannedConsumption} from '../../domain/nutrition/scanned'
import {diagnose} from '../diagnostics/journal'
import {genericIngredientProductId} from '../../domain/catalogue/genericProduct'
import {cookingOccurrenceId,matchesCookingOccurrence,validateCookingSeries,type RetainedCookingOccurrence} from '../../domain/recurrence'
import {validateNutritionGoals,type NutritionGoals} from '../../domain/nutrition/targets'
import {validateVenueRecord,validateRestaurantRecord,validateRestaurantItemRecord,validateRestaurantItem,validateRestaurantDraft,calculateRestaurantNutrition,validateMenuImportRecord,menuIdentity,type VenueRecord,type RestaurantRecipeRecord,type RestaurantRecipeItemRecord,type RestaurantSnapshotEvidence,type MenuImportRecord} from '../../domain/venues'
import type {AnyRecipeRecord,AnyRecipeItemRecord} from '../recipes/types'
import type Dexie from 'dexie'
import {isRecipeOrigin,cloneRecipeOrigin} from '../../domain/recipes/origin'
import type {ShareTransferRecord} from '../sharing/records'
import {readShareTransfers,validateShareEffects} from './shareBackup'
import type { NutritionTotals, NutrientTotal } from '../../domain/nutrition'
import {validateActualNutritionCorrection} from '../../domain/nutrition/actualCorrection'
import { buildDemand, isLocalDate,weekday,addDays, type ForecastProduct, type Weekday } from '../../domain/forecast'
import type {
  PlanSnapshot, MealPlanRecord, CookingSeriesRecord,CookedBatchRecord, StockLotRecord,
  StockOperationRecord, PlanningSettingsRecord, JournalLine,
} from '../planning/types'
import { catalogueBackupCodec } from './catalogueBackup'
import { type RecipeBackupData, RECIPE_TABLES, recipeBackupCodec, readRecipeBackup, readPositive, readRecipeCategory } from './recipeBackup'
import { exportDatabaseBackup, assertDatabaseTables } from './databaseBackup'
import {readNotificationBackup,mergeRestoredNotifications,type NotificationBackupData} from './notificationBackup'
import {backupAfterExport,defaultBackupSchedule,defaultNotificationSettings,type NotificationRecord} from '../../domain/notifications'
import type { ReceiptAliasRecord, ReceiptImportRecord } from '../planning/receiptRecords'
import { readReceiptBackup } from './receiptBackup'
import {
  BackupError, type BackupCodec, asObject, exactKeys, stringField, finiteNumber,
  rowsField, optionalString, requireUnique, isoTimestamp, readBackupEnvelope,
} from './format'

export interface PlanningBackupData extends RecipeBackupData {
  mealPlans: MealPlanRecord[]
  cookedBatches: CookedBatchRecord[]
  stockLots: StockLotRecord[]
  stockOperations: StockOperationRecord[]
  settings: PlanningSettingsRecord[]
  receiptImports: ReceiptImportRecord[]
  receiptAliases: ReceiptAliasRecord[]
  cookingSeries:CookingSeriesRecord[]
}

const PLANNING_TABLES_V3 = [...RECIPE_TABLES, 'mealPlans', 'cookedBatches', 'stockLots', 'stockOperations', 'settings'] as const
const PLANNING_TABLES_V4 = [...PLANNING_TABLES_V3, 'receiptImports', 'receiptAliases'] as const

function localDate(value: unknown, path: string): string {
  const date = stringField(value, path, true)
  if (!isLocalDate(date)) throw new BackupError(path + ': некорректная календарная дата.',{kind:'calendarDate',path})
  return date
}

function milli(value: unknown, path: string, allowZero = false): number {
  const number = finiteNumber(value, path)
  if (!Number.isSafeInteger(number) || number < 0 || (!allowZero && number === 0)) {
    throw new BackupError(path + ': некорректное количество в тысячных долях.',{kind:'quantityMilli',path})
  }
  return number
}

function servings(value: unknown, path: string, allowZero = false): number {
  const number = finiteNumber(value, path)
  if (!Number.isSafeInteger(Math.round(number * 1000)) || Math.round(number * 1000) / 1000 !== number ||
      number < 0 || (!allowZero && number === 0)) {
    throw new BackupError(path + ': некорректное число порций.',{kind:'servings',path})
  }
  return number
}

function unit(value: unknown, path: string): 'g' | 'ml' | 'pcs' {
  if (value !== 'g' && value !== 'ml' && value !== 'pcs') throw new BackupError(path + ': неизвестная единица.',{kind:'unit',path})
  return value
}

function assertProduct(data: RecipeBackupData, productId: string, base: string, path: string, ingredientId?: string): void {
  const product = data.products.find(x => x.id === productId)
  const ingredient = product && data.ingredients.find(x => x.id === product.ingredientId)
  if (!product || !ingredient || ingredient.baseUnit !== base || (ingredientId !== undefined && ingredient.id !== ingredientId)) {
    throw new BackupError(path + ': ссылка на товар, ингредиент или единица не соответствует каталогу.',{kind:'catalogLink',path:path})
  }
}

function nutrient(input: unknown, path: string, itemCount: number): NutrientTotal {
  const row = asObject(input, path)
  exactKeys(row, ['known', 'status', 'estimated', 'knownItems', 'missingItems'], path)
  const known = finiteNumber(row.known, path + '.known')
  const knownItems = milli(row.knownItems, path + '.knownItems', true)
  const missingItems = milli(row.missingItems, path + '.missingItems', true)
  const status = knownItems === 0 ? 'unknown' : missingItems === 0 ? 'complete' : 'partial'
  if (row.status !== status || known < 0 || typeof row.estimated !== 'boolean' ||
      knownItems + missingItems !== itemCount || (knownItems === 0 && (known !== 0 || row.estimated))) {
    throw new BackupError(path + ': некорректные данные КБЖУ.',{kind:'nutritionInvalid',path:path})
  }
  return { known, status, estimated: row.estimated, knownItems, missingItems }
}

function nutritionTotals(input: unknown, path: string, count: number): NutritionTotals {
  const row = asObject(input, path)
  exactKeys(row, ['kcal', 'proteinG', 'fatG', 'carbsG'], path)
  return {
    kcal: nutrient(row.kcal, path + '.kcal', count),
    proteinG: nutrient(row.proteinG, path + '.proteinG', count),
    fatG: nutrient(row.fatG, path + '.fatG', count),
    carbsG: nutrient(row.carbsG, path + '.carbsG', count),
  }
}

function snapshot(input: unknown, data: RecipeBackupData, path: string,sharing=false): PlanSnapshot {
  const row = asObject(input, path)
  exactKeys(row, ['title', 'servings', 'items', 'perServing', 'category',...(sharing?['recipeOrigin']:[])], path)
  const origin=row.recipeOrigin
  if(origin!==undefined&&!isRecipeOrigin(origin))throw new BackupError(path+': неверный источник рецепта.',{kind:'snapshotRecipeOrigin',path:path})
  const items = rowsField(row.items, path + '.items').map((input, i) => {
    const itemPath = path + '.items[' + i + ']'
    const item = asObject(input, itemPath)
    exactKeys(item, ['ingredientId', 'productId', 'normalizedQty', 'normalizedUnit'], itemPath)
    const ingredientId = stringField(item.ingredientId, itemPath + '.ingredientId', true)
    const productId = item.productId === undefined ? undefined : stringField(item.productId, itemPath + '.productId', true)
    const normalizedUnit = unit(item.normalizedUnit, itemPath + '.normalizedUnit')
    const ingredient = data.ingredients.find(x => x.id === ingredientId)
    if (!ingredient || ingredient.baseUnit !== normalizedUnit) {
      throw new BackupError(itemPath + ': ингредиент или единица не соответствует каталогу.',{kind:'itemCatalogLink',path:itemPath})
    }
    if (productId !== undefined) assertProduct(data, productId, normalizedUnit, itemPath, ingredientId)
    return { ingredientId, ...(productId === undefined ? {} : { productId }), normalizedUnit, normalizedQty: milli(item.normalizedQty, itemPath + '.normalizedQty') }
  })
  if (!items.length) throw new BackupError(path + ': пустой снимок рецепта.',{kind:'emptySnapshot',path:path})
  // Original recipe servings need not be rounded to thousandths; preserve the exact saved value.
  return {
    title: stringField(row.title, path + '.title', true), servings: readPositive(row.servings, path + '.servings'), items,
    perServing: nutritionTotals(row.perServing, path + '.perServing', items.length),
    ...readRecipeCategory(row.category, path + '.category'),...(origin===undefined?{}:{recipeOrigin:cloneRecipeOrigin(origin)}),
  }
}

function correctedMeal(meal:MealPlanRecord,raw:unknown,path:string):MealPlanRecord{
  if(raw===undefined)return meal
  try{return {...meal,actualNutritionCorrection:validateActualNutritionCorrection(meal,raw)}}
  catch{throw new BackupError(path+': некорректное уточнение КБЖУ факта.',{kind:'nutritionCorrectionInvalid',path:path})}
}
function readActualTime(value:unknown,status:unknown,eatServings:number,path:string):{actualTime?:string}{
  if(value===undefined)return {}
  if(status!=='cooked'||eatServings<=0||!isActualTime(value))throw new BackupError(path+': неверное время употребления.',{kind:'consumptionTimeInvalid',path:path})
  return {actualTime:value}
}
function mealRow(input: unknown, index: number, data: RecipeBackupData,sharing=false,includesSeries=false,includesCorrection=false,includesImmediate=false,includesExpiryHistory=false,includesScannedConsumption=false,includesActualTime=false,includesUndo=false,includesGroup=false): MealPlanRecord {
  const path = 'mealPlans[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'date', 'slot', 'recipeId', 'cookServings', 'eatServings', 'snapshot', 'status', 'batchId', 'actualDate', 'directProduct', 'fromOutsideStock',...(includesSeries?['recurrence']:[]),...(includesCorrection?['actualNutritionCorrection']:[]),...(includesImmediate?['immediateBatchConsumption']:[]),...(includesExpiryHistory?['expiredAtConsumption']:[]),...(includesScannedConsumption?['scannedConsumption']:[]),...(includesActualTime?['actualTime']:[]),...(includesUndo?['consumptionVoidedAt']:[]),...(includesGroup?['consumptionGroup']:[])], path)
  const id = stringField(row.id, path + '.id', true)
  const group=row.consumptionGroup
  if(group!==undefined&&(!isConsumptionGroup(group)||row.immediateBatchConsumption!==true||row.fromOutsideStock!==undefined||row.directProduct!==undefined||row.scannedConsumption!==undefined))throw new BackupError(path+': неверная группа употребления.',{kind:'groupInvalid',path})
  if(includesGroup&&id.startsWith('group-eat:')&&group===undefined)throw new BackupError(path+': отсутствует группа употребления.',{kind:'groupMissing',path})
  const cookServings = servings(row.cookServings, path + '.cookServings', true)
  const eatServings = servings(row.eatServings, path + '.eatServings', cookServings > 0)
  const status = row.status
  if (status !== 'planned' && status !== 'cooked' && status !== 'skipped') throw new BackupError(path + ': неизвестный статус.',{kind:'mealStatusUnknown',path:path})
  const actualDate = row.actualDate === undefined ? undefined : localDate(row.actualDate, path + '.actualDate')
  if ((status === 'cooked') !== (actualDate !== undefined)) throw new BackupError(path + ': дата выполнения не соответствует статусу.',{kind:'mealStatusDateMismatch',path:path})
  const actualTime=readActualTime(row.actualTime,status,eatServings,path)
  const consumptionVoidedAt=row.consumptionVoidedAt===undefined?undefined:isoTimestamp(row.consumptionVoidedAt,path+'.consumptionVoidedAt')
  if(consumptionVoidedAt!==undefined&&(status!=='cooked'||eatServings<=0))throw new BackupError(path+': некорректная отмена употребления.',{kind:'undoInvalid',path})
  const voided=consumptionVoidedAt===undefined?{}:{consumptionVoidedAt}
  if(row.immediateBatchConsumption!==undefined&&(row.immediateBatchConsumption!==true||status!=='cooked'||cookServings!==0||actualDate!==row.date||row.fromOutsideStock!==undefined||row.directProduct!==undefined||row.recurrence!==undefined))throw new BackupError(path+': неверная запись быстрого употребления готовой порции.',{kind:'quickConsumptionInvalid',path:path})
  const expiredAtConsumption=row.expiredAtConsumption===undefined?undefined:localDate(row.expiredAtConsumption,path+'.expiredAtConsumption')
  if(expiredAtConsumption!==undefined&&(row.immediateBatchConsumption!==true||!actualDate||expiredAtConsumption>=actualDate))throw new BackupError(path+': неверное подтверждение просрочки.',{kind:'expiryConfirmationInvalid',path:path})
  if(row.scannedConsumption!==undefined){
    const c=asObject(row.scannedConsumption,path+'.scannedConsumption')
    exactKeys(c,['gtin14','name','quantity','unit','nutrition','source'],path)
    const n=asObject(c.nutrition,path+'.nutrition')
    exactKeys(n,['basis','kcal','proteinG','fatG','carbsG'],path)
    const consumption={gtin14:stringField(c.gtin14,path+'.gtin14',true),name:stringField(c.name,path+'.name',true),
      quantity:milli(c.quantity,path+'.quantity'),unit:c.unit,source:c.source,nutrition:{basis:n.basis,...Object.fromEntries(['kcal','proteinG','fatG','carbsG'].map(k=>[k,n[k]===null?null:finiteNumber(n[k],path+'.'+k)]))}} as ScannedConsumption
    const date=localDate(row.date,path+'.date')
    if(row.fromOutsideStock!==true||row.recipeId!==undefined||row.batchId!==undefined||row.directProduct!==undefined||row.recurrence!==undefined||row.actualNutritionCorrection!==undefined||row.immediateBatchConsumption!==undefined||row.expiredAtConsumption!==undefined||status!=='cooked'||date!==actualDate||cookServings!==0||eatServings!==1)throw new BackupError(path+': неверная запись сканирования.',{kind:'scanEntryInvalid',path:path})
    try{
      const snap=scannedConsumptionSnapshot(consumption)
      const raw=asObject(row.snapshot,path+'.snapshot')
      exactKeys(raw,['title','servings','items','perServing'],path)
      if(raw.title!==snap.title||raw.servings!==1||rowsField(raw.items,path+'.items').length!==0||JSON.stringify(nutritionTotals(raw.perServing,path+'.perServing',1))!==JSON.stringify(snap.perServing))throw new Error()
      return {id,date,actualDate,status,cookServings:0,eatServings:1,fromOutsideStock:true,scannedConsumption:consumption,snapshot:snap,...optionalString(row,'slot',path),...actualTime,...voided}
    }catch{throw new BackupError(path+': неверный снимок съеденного товара.',{kind:'scanSnapshotInvalid',path:path})}
  }
  const shared = {id,date:localDate(row.date,path+'.date'),cookServings,eatServings,status,snapshot:snapshot(row.snapshot,data,path+'.snapshot',sharing),...optionalString(row,'slot',path),...(actualDate===undefined?{}:{actualDate}),...actualTime,...voided}
  if(row.fromOutsideStock!==undefined){
    const snap=shared.snapshot,item=snap.items[0]
    if(row.recurrence!==undefined||row.fromOutsideStock!==true||row.recipeId!==undefined||row.batchId!==undefined||row.directProduct!==undefined||
      status!=='cooked'||actualDate!==shared.date||cookServings!==0||eatServings!==1||snap.servings!==1||
      snap.category!==undefined||snap.recipeOrigin!==undefined||snap.items.length!==1||!item?.productId)
      throw new BackupError(path+': неверные данные записи о съеденном или выпитом товаре.',{kind:'directConsumptionInvalid',path:path})
    return correctedMeal({...shared,status,fromOutsideStock:true,cookServings:0,eatServings:1},row.actualNutritionCorrection,path)
  }
  if(row.directProduct!==undefined){
    const d=asObject(row.directProduct,path+'.directProduct')
    exactKeys(d,['lotId','productId','ingredientId','quantity','unit'],path+'.directProduct')
    const directProduct={lotId:stringField(d.lotId,path+'.directProduct.lotId',true),productId:stringField(d.productId,path+'.directProduct.productId',true),ingredientId:stringField(d.ingredientId,path+'.directProduct.ingredientId',true),quantity:milli(d.quantity,path+'.directProduct.quantity'),unit:unit(d.unit,path+'.directProduct.unit')}
    assertProduct(data,directProduct.productId,directProduct.unit,path,directProduct.ingredientId)
    const snap=shared.snapshot,item=snap.items[0]
    if(row.recurrence!==undefined||row.recipeId!==undefined||row.batchId!==undefined||cookServings!==0||eatServings!==1||snap.servings!==1||snap.category!==undefined||snap.recipeOrigin!==undefined||snap.items.length!==1||
        item?.productId!==directProduct.productId||item.ingredientId!==directProduct.ingredientId||item.normalizedQty!==directProduct.quantity||item.normalizedUnit!==directProduct.unit)
      throw new BackupError(path+': снимок употребления товара не соответствует партии.',{kind:'directSnapshotMismatch',path:path})
    return correctedMeal({...shared,status,directProduct},row.actualNutritionCorrection,path)
  }
  if(row.actualNutritionCorrection!==undefined)throw new BackupError(path+': уточнение относится только к уже съеденному или выпитому товару.',{kind:'correctionNotConsumption',path:path})
  const recipeId=stringField(row.recipeId,path+'.recipeId',true)
  if((!sharing||cookServings>0)&&!data.recipes.some(x=>x.id===recipeId))throw new BackupError(path+': рецепт не найден.',{kind:'recipeMissing',path})
  const batchId = stringField(row.batchId, path + '.batchId', true)
  if ((cookServings > 0 && (batchId !== id || eatServings > cookServings)) || (cookServings === 0 && batchId === id)) {
    throw new BackupError(path + ': некорректная связь с партией или число порций.',{kind:'batchLinkOrServings',path:path})
  }
  let recurrence:MealPlanRecord['recurrence']
  if(row.recurrence!==undefined){
    if(cookServings<=0)throw new BackupError(path+': серия относится только к приготовлению.',{kind:'seriesCookingOnly',path:path})
    const ref=asObject(row.recurrence,path+'.recurrence');exactKeys(ref,['seriesId','originalDate'],path+'.recurrence')
    const seriesId=stringField(ref.seriesId,path+'.recurrence.seriesId',true),originalDate=localDate(ref.originalDate,path+'.recurrence.originalDate')
    try{if(cookingOccurrenceId(seriesId,originalDate)!==id)throw new Error('ID не совпадает.')}catch{throw new BackupError(path+': неверный идентификатор повторения.',{kind:'recurrenceIdInvalid',path:path})}
    recurrence={seriesId,originalDate}
  }
  return {...shared,status,recipeId,batchId,...(recurrence?{recurrence}:{}),...(row.immediateBatchConsumption===true?{immediateBatchConsumption:true as const}:{}),...(expiredAtConsumption?{expiredAtConsumption}:{}),...(isConsumptionGroup(group)?{consumptionGroup:group}:{})}
}

function batchRow(input: unknown, index: number, data: RecipeBackupData,sharing=false,includesExpiryHistory=false,includesDisposals=false): CookedBatchRecord {
  const path = 'cookedBatches[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'mealPlanId', 'recipeId', 'snapshot', 'producedServings', 'remainingServings', 'cookedDate', 'expiresOn',...(sharing?['sharedFrom']:[]),...(includesExpiryHistory?['discarded']:[]),...(includesDisposals?['disposals']:[])], path)
  const id = stringField(row.id, path + '.id', true)
  const mealPlanId = row.mealPlanId===undefined?undefined:stringField(row.mealPlanId, path + '.mealPlanId', true)
  const sharedFrom=row.sharedFrom===undefined?undefined:stringField(row.sharedFrom,path+'.sharedFrom',true)
  const recipeId = stringField(row.recipeId, path + '.recipeId', true)
  const producedServings = servings(row.producedServings, path + '.producedServings')
  const remainingServings = servings(row.remainingServings, path + '.remainingServings', true)
  const cookedDate = localDate(row.cookedDate, path + '.cookedDate')
  const expiresOn = row.expiresOn === undefined ? undefined : localDate(row.expiresOn, path + '.expiresOn')
  if ((sharedFrom===undefined?(id !== mealPlanId || !data.recipes.some(x => x.id === recipeId)):(mealPlanId!==undefined||recipeId!==id||data.recipes.some(recipe=>recipe.id===id))) || remainingServings > producedServings ||
      (expiresOn !== undefined && expiresOn < cookedDate)) throw new BackupError(path + ': некорректная партия готовой еды.',{kind:'cookedBatchInvalid',path:path})
  let discarded:CookedBatchRecord['discarded']
  if(row.discarded!==undefined){
    const d=asObject(row.discarded,path+'.discarded');exactKeys(d,['id','date','expiresOn','servings'],path+'.discarded')
    discarded={id:stringField(d.id,path+'.discarded.id',true),date:localDate(d.date,path+'.discarded.date'),expiresOn:localDate(d.expiresOn,path+'.discarded.expiresOn'),servings:servings(d.servings,path+'.discarded.servings')}
    if(discarded.expiresOn<cookedDate||discarded.expiresOn>=discarded.date||remainingServings!==0)throw new BackupError(path+': неверное списание готовой партии.',{kind:'cookedDiscardInvalid',path:path})
  }
  const disposals=row.disposals===undefined?undefined:rowsField(row.disposals,path+'.disposals').map((raw,i)=>{
    const p=path+'.disposals['+i+']',d=asObject(raw,p);exactKeys(d,['id','date','occurredAt','servings','expiredOn'],p)
    const date=localDate(d.date,p+'.date'),expiredOn=d.expiredOn===undefined?undefined:localDate(d.expiredOn,p+'.expiredOn')
    if(date<cookedDate||expiredOn!==undefined&&(expiredOn<cookedDate||expiredOn>=date))throw new BackupError(p+': неверная дата списания.',{kind:'cookedDiscardInvalid',path:p})
    return {id:stringField(d.id,p+'.id',true),date,occurredAt:isoTimestamp(d.occurredAt,p+'.occurredAt'),servings:servings(d.servings,p+'.servings'),...(expiredOn===undefined?{}:{expiredOn})}
  })
  if(disposals?.length===0||discarded&&disposals?.some(d=>d.id===discarded!.id))throw new BackupError(path+': неверная история списания.',{kind:'cookedDiscardInvalid',path})
  if(disposals)requireUnique(disposals,d=>d.id,path+'.disposals')
  return {
    id,...(disposals?{disposals}:{}),...(discarded?{discarded}:{}),...(mealPlanId===undefined?{}:{mealPlanId}),...(sharedFrom===undefined?{}:{sharedFrom}),recipeId, producedServings, remainingServings, cookedDate,
    snapshot: snapshot(row.snapshot, data, path + '.snapshot',sharing),
    ...(expiresOn === undefined ? {} : { expiresOn }),
  }
}

function stockLot(input: unknown, index: number, data: RecipeBackupData): StockLotRecord {
  const path = 'stockLots[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'productId', 'initialQty', 'remainingQty', 'unit', 'purchasedOn', 'expiresOn', 'openedOn', 'state'], path)
  const productId = stringField(row.productId, path + '.productId', true)
  const base = unit(row.unit, path + '.unit')
  assertProduct(data, productId, base, path)
  const initialQty = milli(row.initialQty, path + '.initialQty')
  const remainingQty = milli(row.remainingQty, path + '.remainingQty', true)
  const purchasedOn = localDate(row.purchasedOn, path + '.purchasedOn')
  const expiresOn = row.expiresOn === undefined ? undefined : localDate(row.expiresOn, path + '.expiresOn')
  const openedOn = row.openedOn === undefined ? undefined : localDate(row.openedOn, path + '.openedOn')
  const state = row.state
  if ((state !== 'active' && state !== 'discarded') || remainingQty > initialQty ||
      (state === 'discarded' && remainingQty !== 0) || (expiresOn !== undefined && expiresOn < purchasedOn) ||
      (openedOn !== undefined && openedOn < purchasedOn)) throw new BackupError(path + ': некорректный остаток или дата партии.',{kind:'stockBalanceOrDate',path:path})
  return {
    id: stringField(row.id, path + '.id', true), productId, unit: base, initialQty, remainingQty, purchasedOn, state,
    ...(expiresOn === undefined ? {} : { expiresOn }), ...(openedOn === undefined ? {} : { openedOn }),
  }
}

function journalLine(input: unknown, index: number, lots: Map<string, StockLotRecord>, path: string): JournalLine {
  const linePath = path + '.lines[' + index + ']'
  const row = asObject(input, linePath)
  exactKeys(row, ['lotId', 'productId', 'unit', 'beforeQty', 'afterQty', 'consumedQty'], linePath)
  const lotId = stringField(row.lotId, linePath + '.lotId', true)
  const productId = stringField(row.productId, linePath + '.productId', true)
  const base = unit(row.unit, linePath + '.unit')
  const lot = lots.get(lotId)
  const beforeQty = milli(row.beforeQty, linePath + '.beforeQty', true)
  const afterQty = milli(row.afterQty, linePath + '.afterQty', true)
  const consumedQty = milli(row.consumedQty, linePath + '.consumedQty', true)
  if (!lot || lot.productId !== productId || lot.unit !== base || beforeQty > lot.initialQty ||
      afterQty > lot.initialQty || consumedQty !== Math.max(0, beforeQty - afterQty)) {
    throw new BackupError(linePath + ': неверная ссылка на партию или движение остатка.',{kind:'stockMovementLink',path:linePath})
  }
  return { lotId, productId, unit: base, beforeQty, afterQty, consumedQty }
}

/** Recognize the same receipt tag as the ledger, even if its encoding is
 * noncanonical. A damaged tagged array must not become a legacy purchase. */
function hasExistingStockIntent(intent: unknown): boolean {
  if (typeof intent !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(intent)
    return Array.isArray(parsed) && parsed[0] === 'existing-stock'
  } catch {
    const firstToken = /^\s*\[\s*("(?:[^"\\]|\\.)*")/.exec(intent)?.[1]
    if (!firstToken) return false
    try { return JSON.parse(firstToken) === 'existing-stock' }
    catch { return false }
  }
}

function operationRow(input: unknown, index: number, lots: Map<string, StockLotRecord>, meals: Map<string, MealPlanRecord>,sharing=false): StockOperationRecord {
  const path = 'stockOperations[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'kind', 'occurredAt', 'referenceId', 'idempotencyKey', 'lines', 'note', 'intent'], path)
  const kind = row.kind
  if (kind !== 'purchase' && kind !== 'consume' && kind !== 'adjust' && kind !== 'discard' && kind !== 'reversal' && (!sharing||(kind!=='share_in'&&kind!=='share_out'))) {
    throw new BackupError(path + ': неизвестный тип операции.',{kind:'operationUnknown',path:path})
  }
  const referenceId = row.referenceId === undefined ? undefined : stringField(row.referenceId, path + '.referenceId', true)
  const lines = rowsField(row.lines, path + '.lines').map((x, i) => journalLine(x, i, lots, path))
  requireUnique(lines, x => x.lotId, path + '.lines')
  if (!lines.length) throw new BackupError(path + ': пустая операция.',{kind:'operationEmpty',path:path})
  if (kind === 'consume') {
    const meal = referenceId ? meals.get(referenceId) : undefined
    if (!meal || (!meal.directProduct&&meal.cookServings <= 0) || meal.status !== 'cooked' || lines.some(line => line.consumedQty <= 0)) {
      throw new BackupError(path + ': неверное списание продуктов при приготовлении.',{kind:'cookDebitInvalid',path:path})
    }
  } else if (kind==='share_in'||kind==='share_out') {
    const key=kind+':'+referenceId
    if(!referenceId||row.id!==key||row.idempotencyKey!==key||row.intent!==key||lines.some(line=>kind==='share_in'?(line.beforeQty!==0||line.afterQty!==lots.get(line.lotId)?.initialQty):(line.beforeQty<=line.afterQty)))throw new BackupError(path+': неверное движение передачи.',{kind:'shareMovement',path})
  } else if (kind !== 'reversal') {
    const line = lines[0]
    if (lines.length !== 1 || !line || line.lotId !== referenceId ||
        (kind === 'purchase' && (line.beforeQty !== 0 || line.afterQty !== lots.get(line.lotId)?.initialQty)) ||
        (kind === 'discard' && line.afterQty !== 0)) {
      throw new BackupError(path + ': некорректная операция прихода или корректировки.',{kind:'stockReceiptAdjustmentInvalid',path:path})
    }
  }
  const meal=referenceId?meals.get(referenceId):undefined
  if(kind==='consume'&&meal?.directProduct){
    const d=meal.directProduct,line=lines[0],key=`eat-stock:${meal.id}`
    if(lines.length!==1||line?.lotId!==d.lotId||line.productId!==d.productId||line.unit!==d.unit||line.consumedQty!==d.quantity||row.id!==key||row.idempotencyKey!==key||row.intent!==key)
      throw new BackupError(path+': списание товара не соответствует выбранной партии.',{kind:'stockDebitMismatch',path:path})
  } else if (kind === 'consume' && meal) {
    const directKey = `eat-stock:${meal.id}`
    if (row.id === directKey && row.idempotencyKey === directKey && row.intent === directKey)
      throw new BackupError(path + ': списание приготовления не может быть отмечено как употребление товара.',{kind:'cookDebitMarkedConsumption',path:path})
  }
  if(kind==='purchase'&&hasExistingStockIntent(row.intent)){
    const line=lines[0]!,lot=lots.get(line.lotId)!
    const expected=JSON.stringify(['existing-stock',lot.productId,lot.initialQty,lot.unit,lot.purchasedOn,lot.expiresOn??null])
    if(row.intent!==expected||row.note!=='Запас дома'||row.id!==`purchase:${row.idempotencyKey}`||row.id!==lot.id)throw new BackupError(path+': некорректная запись запаса дома.',{kind:'homeStockInvalid',path:path})
  }
  return {
    id: stringField(row.id, path + '.id', true), kind,
    occurredAt: isoTimestamp(row.occurredAt, path + '.occurredAt'),
    idempotencyKey: stringField(row.idempotencyKey, path + '.idempotencyKey', true),
    lines, intent: stringField(row.intent, path + '.intent', true),
    ...(referenceId === undefined ? {} : { referenceId }), ...optionalString(row, 'note', path),
  }
}

function settingsRow(input: unknown, index: number): PlanningSettingsRecord {
  const path = 'settings[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'shoppingWeekdays', 'horizonDays','nutritionGoals'], path)
  if (row.id !== 'planning') throw new BackupError(path + ': неизвестный тип настроек.',{kind:'settingsTypeUnknown',path:path})
  const days = rowsField(row.shoppingWeekdays, path + '.shoppingWeekdays')
  const shoppingWeekdays = days.map((x, i) => {
    const n = milli(x, path + '.shoppingWeekdays[' + i + ']')
    if (n > 7 || (i > 0 && n <= (days[i - 1] as number))) throw new BackupError(path + ': неверный день недели.',{kind:'weekdayInvalid',path:path})
    return n as Weekday
  })
  const horizonDays = milli(row.horizonDays, path + '.horizonDays')
  if (horizonDays > 31) throw new BackupError(path + ': период больше 31 дня.',{kind:'horizonTooLong',path:path})
  let nutritionGoals:NutritionGoals|undefined
  if(row.nutritionGoals!==undefined){try{nutritionGoals=validateNutritionGoals(row.nutritionGoals as NutritionGoals)}catch(error){throw new BackupError(path+': '+(error instanceof Error?error.message:'Некорректные нормы КБЖУ.'),{kind:'nutritionGoalsInvalid',path:path})}}
  return { id: 'planning', shoppingWeekdays, horizonDays,...(nutritionGoals===undefined?{}:{nutritionGoals}) }
}

function sameSnapshot(a: PlanSnapshot, b: PlanSnapshot): boolean {
  // Both objects have been parsed into canonical property order; preserve historical values.
  return JSON.stringify(a) === JSON.stringify(b)
}

function validateMealRelations(mealPlans: MealPlanRecord[], cookedBatches: CookedBatchRecord[], transferred:ReadonlyMap<string,number>): void {
  const mealMap = new Map(mealPlans.map(x => [x.id, x]))
  const batchMap = new Map(cookedBatches.map(x => [x.id, x]))
  for (const batch of cookedBatches) {
    if(batch.sharedFrom!==undefined&&mealMap.has(batch.id))throw new BackupError('Партия '+batch.id+': полученное блюдо не является приготовлением.',{kind:'receivedBatchNotCooking',path:batch.id})
    const cook = batch.mealPlanId===undefined?undefined:mealMap.get(batch.mealPlanId)
    if (batch.sharedFrom===undefined&&(!cook || cook.status !== 'cooked' || cook.cookServings <= 0 ||
        cook.recipeId !== batch.recipeId || cook.cookServings !== batch.producedServings ||
        cook.actualDate !== batch.cookedDate || !sameSnapshot(cook.snapshot, batch.snapshot))) {
      throw new BackupError('Партия ' + batch.id + ': связь с приготовлением нарушена.',{kind:'cookingLinkBroken',path:batch.id})
    }
    if(batch.discarded){
      const date=batch.discarded.date
      if(mealPlans.some(m=>m.batchId===batch.id&&(m.status==='planned'&&m.cookServings===0||m.status==='cooked'&&m.eatServings>0&&(m.actualDate??m.date)>date)))throw new BackupError('Списание партии противоречит истории употребления или резервам.',{kind:'discardHistoryConflict'})
    }
    const consumed = BigInt(Math.round((cook?.consumptionVoidedAt===undefined?cook?.eatServings??0:0)*1000))+BigInt(transferred.get(batch.id)??0)+BigInt(Math.round((batch.discarded?.servings??0)*1000))+(batch.disposals??[]).reduce((sum,d)=>sum+BigInt(Math.round(d.servings*1000)),0n) + mealPlans.filter(
      x => x.batchId === batch.id && x.cookServings === 0 && x.status === 'cooked' && x.consumptionVoidedAt===undefined,
    ).reduce((sum,meal)=>sum+BigInt(Math.round(meal.eatServings*1000)),0n)
    if (BigInt(Math.round(batch.producedServings*1000))-consumed!==BigInt(Math.round(batch.remainingServings*1000))) {
      throw new BackupError('Партия ' + batch.id + ': остаток порций не соответствует дневнику.',{kind:'batchJournalMismatch',path:batch.id})
    }
  }
  for (const meal of mealPlans) {
    if(meal.expiredAtConsumption&&(!meal.batchId||!batchMap.has(meal.batchId)||meal.expiredAtConsumption<batchMap.get(meal.batchId)!.cookedDate))throw new BackupError('Некорректный срок просроченной партии.',{kind:'expiredBatchDateInvalid'})
    if(meal.directProduct||meal.fromOutsideStock){if(batchMap.has(meal.id))throw new BackupError('Событие '+meal.id+': товар не является готовой партией.',{kind:'productNotCookedBatch',path:meal.id});continue}
    if (meal.cookServings > 0) {
      if ((meal.status === 'cooked') !== batchMap.has(meal.id)) throw new BackupError('Событие ' + meal.id + ': неверная связь с готовой партией.',{kind:'cookedBatchLinkInvalid',path:meal.id})
    } else {
      const shared = meal.batchId?batchMap.get(meal.batchId):undefined
      if(shared?.sharedFrom!==undefined){
        if(meal.recipeId!==shared.recipeId||!sameSnapshot(meal.snapshot,shared.snapshot)||meal.date<shared.cookedDate||meal.status==='cooked'&&(!meal.actualDate||meal.actualDate<shared.cookedDate||shared.expiresOn!==undefined&&meal.actualDate>shared.expiresOn&&!meal.expiredAtConsumption))throw new BackupError('Событие '+meal.id+': связь с полученной партией нарушена.',{kind:'receivedBatchLinkBroken',path:meal.id})
        continue
      }
      const cook = meal.batchId ? mealMap.get(meal.batchId) : undefined
      if (!cook || cook.cookServings <= 0 || cook.recipeId !== meal.recipeId || !sameSnapshot(cook.snapshot, meal.snapshot) ||
          (cook.status === 'skipped' && meal.status !== 'skipped') || (meal.status === 'cooked' &&
            (!batchMap.has(cook.id) || !meal.actualDate || !cook.actualDate || meal.actualDate < cook.actualDate ||
              (batchMap.get(cook.id)?.expiresOn !== undefined && meal.actualDate > batchMap.get(cook.id)!.expiresOn!&&!meal.expiredAtConsumption)))) {
        throw new BackupError('Событие ' + meal.id + ': неверная связь употребления с партией.',{kind:'consumptionBatchLink',path:meal.id})
      }
    }
  }
}

function assertMovementPath(lot: StockLotRecord, movements: JournalLine[]): void {
  // Multiple writes may share a timestamp (or the user can change their clock).
  // Instead of guessing timestamp order, check whether a contiguous path exists
  // from the purchased quantity to the remaining quantity through every movement.
  const degrees = new Map<number, number>()
  const neighbours = new Map<number, Set<number>>()
  const touch = (a: number, b: number) => {
    const set = neighbours.get(a) ?? new Set<number>()
    set.add(b)
    neighbours.set(a, set)
  }
  for (const line of movements) {
    degrees.set(line.beforeQty, (degrees.get(line.beforeQty) ?? 0) + 1)
    degrees.set(line.afterQty, (degrees.get(line.afterQty) ?? 0) - 1)
    touch(line.beforeQty, line.afterQty)
    touch(line.afterQty, line.beforeQty)
  }
  const start = lot.initialQty, end = lot.remainingQty
  const quantities = new Set([...degrees.keys(), start, end])
  for (const qty of quantities) {
    const expected = (qty === start ? 1 : 0) - (qty === end ? 1 : 0)
    if ((degrees.get(qty) ?? 0) !== expected) {
      throw new BackupError('Партия ' + lot.id + ': нарушена последовательность движений остатка.',{kind:'movementOrderInvalid',path:lot.id})
    }
  }
  const visited = new Set<number>()
  const queue = [start]
  while (queue.length) {
    const qty = queue.pop()!
    if (visited.has(qty)) continue
    visited.add(qty)
    for (const next of neighbours.get(qty) ?? []) if (!visited.has(next)) queue.push(next)
  }
  for (const qty of quantities) if (!visited.has(qty)) {
    throw new BackupError('Партия ' + lot.id + ': движения не связаны с исходным остатком.',{kind:'movementInitialBalance',path:lot.id})
  }
}

function validateJournal(
  data: RecipeBackupData, stockLots: StockLotRecord[], mealPlans: MealPlanRecord[], operations: StockOperationRecord[],
): void {
  const purchaseCounts = new Map<string, number>()
  const consumeCounts = new Map<string, number>()
  const net = new Map<string, bigint>()
  const movements = new Map<string, JournalLine[]>()
  const mealMap = new Map(mealPlans.map(x => [x.id, x]))
  // Demand uses historical canonical unit and frozen snapshot, not mutable package sizes.
  const forecastProducts: ForecastProduct[] = data.products.map(product => ({
    id: product.id, ingredientId: product.ingredientId,
    unit: data.ingredients.find(x => x.id === product.ingredientId)!.baseUnit,
    purchaseMode: product.purchaseMode,
  }))
  const opIndex = new Map(operations.map(x => [x.id, x]))
  const reversedTargets = new Set<string>()
  for (const op of operations) {
    if (op.kind === 'purchase' || op.kind==='share_in') {
      for(const line of op.lines)purchaseCounts.set(line.lotId, (purchaseCounts.get(line.lotId) ?? 0) + 1)
    } else if (op.kind === 'consume' && op.referenceId) {
      consumeCounts.set(op.referenceId, (consumeCounts.get(op.referenceId) ?? 0) + 1)
      const meal = mealMap.get(op.referenceId)!
      if(meal.fromOutsideStock)throw new BackupError('Употребление '+meal.id+' не может списывать запас.',{kind:'outsideStockDebit',path:meal.id})
      if(!meal.directProduct){
        let demand: ReturnType<typeof buildDemand>
        try {
          demand = buildDemand({ start: meal.date, end: meal.date, meals: [{ ...meal, status: 'planned' }],
            products: forecastProducts, stock: [] })
        } catch {
          throw new BackupError('Событие ' + meal.id + ': некорректный расчёт расхода.',{kind:'debitCalculationInvalid',path:meal.id})
        }
        const consumed = new Map<string, bigint>()
        for (const line of op.lines) {
          consumed.set(line.productId, (consumed.get(line.productId) ?? 0n) + BigInt(line.consumedQty))
        }
        const explicit=new Map(demand.demand.map(row=>[row.productId,BigInt(row.quantity)]))
        const generic=new Map<string,bigint>()
        for(const row of demand.ingredientDemand){
          const id=genericIngredientProductId(row.ingredientId)
          if(forecastProducts.some(p=>p.id===id&&p.ingredientId===row.ingredientId&&p.unit===row.unit))generic.set(id,BigInt(row.quantity))
        }
        // Legacy rows without a chosen SKU may have no movement; new ones may
        // have a bounded partial movement of their canonical no-brand item.
        // Explicit SKU amounts remain mandatory. A canonical ID explicitly
        // selected in another row must cover that amount before generic use.
        if (demand.warnings.some(w=>w.code!=='select-product') ||
            [...explicit].some(([id,qty])=>(consumed.get(id)??0n)<qty) ||
            [...consumed].some(([id,qty])=>qty>(explicit.get(id)??0n)+(generic.get(id)??0n))) {
          throw new BackupError('Событие ' + meal.id + ': списание не соответствует сохранённому рецепту.',{kind:'debitRecipeMismatch',path:meal.id})
        }
        const actual=meal.actualDate??meal.date
        if(op.lines.some(line=>{
          if(!generic.has(line.productId))return false
          const lot=stockLots.find(l=>l.id===line.lotId)
          return !lot||lot.purchasedOn>actual||Boolean(lot.expiresOn&&lot.expiresOn<actual)||Boolean(lot.openedOn&&lot.openedOn>actual)
        }))throw new BackupError('Событие '+meal.id+': партия ингредиента недоступна на дату приготовления.',{kind:'ingredientBatchUnavailable',path:meal.id})
      }
    } else if (op.kind === 'reversal') {
      const target = op.referenceId ? opIndex.get(op.referenceId) : undefined
      const before = target?.lines[0], after = op.lines[0]
      const meal=target?.referenceId?mealMap.get(target.referenceId):undefined
      const consumptionUndo=target?.kind==='consume'&&meal?.directProduct!==undefined&&meal.consumptionVoidedAt!==undefined&&op.id==='undo-eat:'+meal.id&&op.idempotencyKey===op.id&&op.intent===op.id&&op.occurredAt===meal.consumptionVoidedAt
      if (!target || !op.referenceId || reversedTargets.has(op.referenceId) ||
          (!consumptionUndo && target.kind !== 'purchase' && target.kind !== 'adjust' && target.kind !== 'discard') ||
          target.lines.length !== 1 || op.lines.length !== 1 || !before || !after ||
          before.lotId !== after.lotId || before.productId !== after.productId || before.unit !== after.unit ||
          (consumptionUndo?after.afterQty-after.beforeQty!==before.consumedQty:before.beforeQty !== after.afterQty || before.afterQty !== after.beforeQty) ||
          after.consumedQty !== Math.max(0, after.beforeQty - after.afterQty)) {
        throw new BackupError('Операция ' + op.id + ': неверная или повторная отмена движения.',{kind:'reversalInvalid',path:op.id})
      }
      reversedTargets.add(op.referenceId)
      if (target.kind === 'purchase') {
        const lot = stockLots.find(x => x.id === before.lotId)
        const history = operations.filter(x => x.lines.some(line => line.lotId === before.lotId))
        if (history.length !== 2 || lot?.state !== 'discarded' || lot.remainingQty !== 0) {
          throw new BackupError('Операция ' + op.id + ': отмена покупки требует отсутствия других движений партии.',{kind:'purchaseReversalConflict',path:op.id})
        }
      }
    }
    for (const line of op.lines) {
      net.set(line.lotId, (net.get(line.lotId) ?? 0n) + BigInt(line.afterQty) - BigInt(line.beforeQty))
      if (op.kind !== 'purchase'&&op.kind!=='share_in') {
        const previous = movements.get(line.lotId) ?? []
        previous.push(line)
        movements.set(line.lotId, previous)
      }
    }
  }
  for (const lot of stockLots) {
    if (purchaseCounts.get(lot.id) !== 1 || net.get(lot.id) !== BigInt(lot.remainingQty)) {
      throw new BackupError('Партия ' + lot.id + ': журнал операций не соответствует остатку или отсутствует приход.',{kind:'stockJournalMismatch',path:lot.id})
    }
    assertMovementPath(lot, movements.get(lot.id) ?? [])
  }
  for (const meal of mealPlans) {
    const expectsConsume=meal.status==='cooked'&&(Boolean(meal.directProduct)||meal.cookServings>0&&meal.snapshot.items.some(item=>item.productId!==undefined))
    const count=consumeCounts.get(meal.id)??0
    if(meal.directProduct&&meal.consumptionVoidedAt!==undefined&&!reversedTargets.has('eat-stock:'+meal.id))throw new BackupError('Отмена употребления без обратного движения.',{kind:'consumptionReversalMissing'})
    const mayConsumeGeneric=meal.status==='cooked'&&!meal.fromOutsideStock&&!meal.directProduct&&meal.cookServings>0&&meal.snapshot.items.some(item=>!item.productId)
    if(expectsConsume?count!==1:mayConsumeGeneric?count>1:count!==0){
      throw new BackupError('Событие ' + meal.id + ': нет одной подтверждённой записи списания.',{kind:'confirmedDebitMissing',path:meal.id})
    }
    // Generic-only actuals have no journal to cross-check, but their frozen
    // scaled quantities must still be valid just as in markCooked.
    if(meal.status==='cooked'&&!meal.fromOutsideStock&&!meal.directProduct&&meal.cookServings>0&&!expectsConsume){
      try{
        const demand=buildDemand({start:meal.date,end:meal.date,meals:[{...meal,status:'planned'}],products:forecastProducts,stock:[]})
        if(demand.warnings.some(w=>w.code!=='select-product')||demand.demand.length)throw new Error()
      }catch{throw new BackupError('Событие '+meal.id+': некорректный расчёт расхода.',{kind:'debitCalculationInvalid',path:meal.id})}
    }
  }
}

function cookingSeriesRow(input:unknown,index:number,data:RecipeBackupData):CookingSeriesRecord{
  const path='cookingSeries['+index+']',row=asObject(input,path)
  exactKeys(row,['id','recipeId','recipeRevision','start','weekdays','cookServings','eatServings','snapshot','slot','createdAt','updatedAt','disabledFrom','retainedOccurrences'],path)
  const id=stringField(row.id,path+'.id',true),recipeId=stringField(row.recipeId,path+'.recipeId',true)
  if(!data.recipes.some(recipe=>recipe.id===recipeId))throw new BackupError(path+': рецепт не найден.',{kind:'recipeMissing',path})
  const days=rowsField(row.weekdays,path+'.weekdays').map((day,i)=>milli(day,path+'.weekdays['+i+']') as Weekday)
  let retainedOccurrences:RetainedCookingOccurrence[]|undefined
  if(row.retainedOccurrences!==undefined)retainedOccurrences=rowsField(row.retainedOccurrences,path+'.retainedOccurrences').map((input,index)=>{
    const ep=path+'.retainedOccurrences['+index+']',e=asObject(input,ep);exactKeys(e,['id','dateAtStop','reason','dependencyIds'],ep)
    if(e.reason!=='past'&&e.reason!=='moved'&&e.reason!=='dependency')throw new BackupError(ep+': неизвестная причина.',{kind:'retentionReasonUnknown',path:ep})
    return {id:stringField(e.id,ep+'.id',true),dateAtStop:localDate(e.dateAtStop,ep+'.dateAtStop'),reason:e.reason,
      ...(e.dependencyIds===undefined?{}:{dependencyIds:rowsField(e.dependencyIds,ep+'.dependencyIds').map((v,i)=>stringField(v,ep+'.dependencyIds['+i+']',true))})}
  })
  const series:CookingSeriesRecord={id,recipeId,start:localDate(row.start,path+'.start'),weekdays:days,
    cookServings:servings(row.cookServings,path+'.cookServings'),eatServings:servings(row.eatServings,path+'.eatServings',true),
    snapshot:snapshot(row.snapshot,data,path+'.snapshot',true),createdAt:isoTimestamp(row.createdAt,path+'.createdAt'),
    updatedAt:isoTimestamp(row.updatedAt,path+'.updatedAt'),...optionalString(row,'slot',path),
    ...(row.recipeRevision===undefined?{}:{recipeRevision:isoTimestamp(row.recipeRevision,path+'.recipeRevision')}),
    ...(row.disabledFrom===undefined?{}:{disabledFrom:localDate(row.disabledFrom,path+'.disabledFrom')}),...(retainedOccurrences===undefined?{}:{retainedOccurrences})}
  try{return validateCookingSeries(series)}catch(e){throw new BackupError(path+': '+(e instanceof Error?e.message:'некорректное повторение.'),{kind:'recurrenceInvalid',path:path})}
}
/** A late binding may fill a previously generic SKU in just this
 * occurrence; all original ingredients, quantities and nutrition stay frozen. */
function sameSeriesSnapshot(rule:PlanSnapshot,occurrence:PlanSnapshot):boolean{
  if(rule.items.length!==occurrence.items.length)return false
  const bindings=new Map<string,string|undefined>()
  for(const [index,source] of rule.items.entries()){
    if(source.productId!==undefined)continue
    const selected=occurrence.items[index]!.productId
    if(bindings.has(source.ingredientId)&&bindings.get(source.ingredientId)!==selected)return false
    bindings.set(source.ingredientId,selected)
  }
  const items=occurrence.items.map((item,index)=>{
    if(rule.items[index]!.productId!==undefined)return item
    const {productId,...base}=item;void productId;return base
  })
  return sameSnapshot(rule,{...occurrence,items})
}
function validateCookingSeriesRelations(series:CookingSeriesRecord[],meals:MealPlanRecord[]){
  const byId=new Map(series.map(row=>[row.id,row])),mealById=new Map(meals.map(row=>[row.id,row]))
  for(const rule of series)for(const retained of rule.retainedOccurrences??[]){
    const row=mealById.get(retained.id)
    if(!row||row.recurrence?.seriesId!==rule.id)throw new BackupError('Серия '+rule.id+': сохранённое событие не найдено.',{kind:'seriesEventMissing',path:rule.id})
    if(retained.reason==='dependency'&&retained.dependencyIds!.some(id=>{const child=mealById.get(id);return !child||child.batchId!==row.id||child.cookServings!==0}))
      throw new BackupError('Серия '+rule.id+': доказательство зависимого употребления отсутствует.',{kind:'seriesDependencyProofMissing',path:rule.id})
  }
  for(const meal of meals){
    const ref=meal.recurrence
    if(!ref){
      const match=/^([A-Za-z0-9_-]{1,128}):(\d{4}-\d{2}-\d{2})(?![\s\S])/.exec(meal.id)
      if(byId.has(meal.id)||match&&byId.has(match[1]!))throw new BackupError('Событие занимает зарезервированный идентификатор серии.',{kind:'reservedSeriesId'})
      continue
    }
    const rule=byId.get(ref.seriesId)
    if(!rule||meal.recipeId!==rule.recipeId||meal.batchId!==meal.id||meal.cookServings!==rule.cookServings||(meal.eatServings!==rule.eatServings&&!(meal.status==='cooked'&&meal.eatServings===0))||meal.slot!==rule.slot
      ||!matchesCookingOccurrence({...rule,disabledFrom:undefined},ref.originalDate)||!sameSeriesSnapshot(rule.snapshot,meal.snapshot))
      throw new BackupError('Событие '+meal.id+': снимок или связь с серией нарушены.',{kind:'seriesSnapshotBroken',path:meal.id})
    if(rule.disabledFrom!==undefined&&meal.status==='planned'&&!rule.retainedOccurrences!.some(row=>row.id===meal.id))
      throw new BackupError('Событие '+meal.id+': активное событие отсутствует в сохранённых исключениях остановленной серии.',{kind:'seriesRetainedEventMissing',path:meal.id})
  }
}

export const legacyPlanningBackupCodec: BackupCodec<PlanningBackupData> = {
  version: 4,
  async encode(data) {
    const { mealPlans, cookedBatches, stockLots, stockOperations, settings, receiptImports, receiptAliases,cookingSeries:_series, ...base } = data
    void _series; return { ...asObject(await recipeBackupCodec.encode(base), 'tables'), mealPlans, cookedBatches, stockLots, stockOperations, settings,
      receiptImports, receiptAliases }
  },
  decode: input => readPlanningTables(input,true),
}

function readPlanningTables(input: unknown, includesReceipts: boolean,shares?:ShareTransferRecord[],includesSeries=false,includesCorrection=false,includesImmediate=false,includesExpiryHistory=false,includesScannedConsumption=false,includesActualTime=false,includesUndo=false,includesGroup=false,includesIntents=false,includesDisposals=false): PlanningBackupData {
  const row = asObject(input, 'tables')
  exactKeys(row, includesSeries ? [...PLANNING_TABLES_V4,'cookingSeries'] : includesReceipts ? PLANNING_TABLES_V4 : PLANNING_TABLES_V3, 'tables')
  const { mealPlans: rawMeals, cookedBatches: rawBatches, stockLots: rawStock,
    stockOperations: rawOperations, settings: rawSettings, receiptImports: rawReceiptImports,
    receiptAliases: rawReceiptAliases,cookingSeries:rawSeries, ...base } = row
  const data = readRecipeBackup(base,includesIntents)
  const mealPlans = rowsField(rawMeals, 'mealPlans').map((x, i) => mealRow(x, i, data,shares!==undefined,includesSeries,includesCorrection,includesImmediate,includesExpiryHistory,includesScannedConsumption,includesActualTime,includesUndo,includesGroup))
  requireUnique(mealPlans, x => x.id, 'mealPlans')
  const groups=new Map<string,MealPlanRecord[]>()
  for(const meal of mealPlans)if(meal.consumptionGroup){const id=meal.consumptionGroup.id,rows=groups.get(id)??[];rows.push(meal);groups.set(id,rows)}
  for(const [id,rows] of groups)if(!validGroupMembers(id,rows))throw new BackupError('Некорректная или неполная группа употребления.',{kind:'groupConsumptionInvalid'})
  const cookedBatches = rowsField(rawBatches, 'cookedBatches').map((x, i) => batchRow(x, i, data,shares!==undefined,includesExpiryHistory,includesDisposals))
  requireUnique(cookedBatches, x => x.id, 'cookedBatches')
  if(includesDisposals){const newDisposals=cookedBatches.flatMap(b=>b.disposals??[]),legacyIds=new Set(cookedBatches.flatMap(b=>b.discarded?[b.discarded.id]:[]));requireUnique(newDisposals,d=>d.id,'disposals');if(newDisposals.some(d=>legacyIds.has(d.id)))throw new BackupError('Повторный ключ списания.',{kind:'discardHistoryConflict'})}
  const stockLots = rowsField(rawStock, 'stockLots').map((x, i) => stockLot(x, i, data))
  requireUnique(stockLots, x => x.id, 'stockLots')
  const lots = new Map(stockLots.map(x => [x.id, x]))
  for(const meal of mealPlans){
    const d=meal.directProduct;if(!d)continue
    const lot=lots.get(d.lotId)
    if(!lot||lot.productId!==d.productId||lot.unit!==d.unit||d.quantity>lot.initialQty||lot.purchasedOn>meal.date||
      (lot.expiresOn&&lot.expiresOn<meal.date)||(meal.actualDate&&(meal.actualDate<lot.purchasedOn||(lot.expiresOn&&meal.actualDate>lot.expiresOn))))
      throw new BackupError('Событие '+meal.id+': неверная партия или дата употребления.',{kind:'consumptionBatchDateInvalid',path:meal.id})
  }
  const meals = new Map(mealPlans.map(x => [x.id, x]))
  const stockOperations = rowsField(rawOperations, 'stockOperations').map((x, i) => operationRow(x, i, lots, meals,shares!==undefined))
  requireUnique(stockOperations, x => x.id, 'stockOperations')
  requireUnique(stockOperations, x => x.idempotencyKey, 'stockOperations.idempotencyKey')
  const transferred=validateShareEffects(shares??[],cookedBatches,stockLots,stockOperations,data.products,data.ingredients)
  validateMealRelations(mealPlans,cookedBatches,transferred)
  validateJournal(data, stockLots, mealPlans, stockOperations)
  const settings = rowsField(rawSettings, 'settings').map(settingsRow)
  requireUnique(settings, x => x.id, 'settings')
  const receipts = readReceiptBackup(includesReceipts ? rawReceiptImports : [], includesReceipts ? rawReceiptAliases : [], data.products, lots, stockOperations)
  const cookingSeries=includesSeries?rowsField(rawSeries,'cookingSeries').map((row,index)=>cookingSeriesRow(row,index,data)):[]
  requireUnique(cookingSeries,x=>x.id,'cookingSeries')
  validateCookingSeriesRelations(cookingSeries,mealPlans)
  return { ...data, mealPlans, cookedBatches, stockLots, stockOperations, settings, ...receipts,cookingSeries }
}

export interface MapBackupData extends Omit<PlanningBackupData,'recipes'|'recipeItems'>{recipes:AnyRecipeRecord[];recipeItems:AnyRecipeItemRecord[];venues:VenueRecord[];menuImports:MenuImportRecord[]}
const MAP_TABLES_V5=[...PLANNING_TABLES_V4,'venues','menuImports'] as const
export interface ShareBackupData extends MapBackupData{shareTransfers:ShareTransferRecord[]}
const SHARE_TABLES_V6=[...MAP_TABLES_V5,'shareTransfers'] as const
const SHARE_TABLES_V8=[...SHARE_TABLES_V6,'cookingSeries'] as const
export const ALL_BACKUP_TABLES=[...SHARE_TABLES_V8,'notifications','notificationSettings'] as const
export interface NotificationPlanningBackupData extends ShareBackupData,NotificationBackupData{}
function checked<T>(fn:()=>T):T{try{return fn()}catch(e){if(e instanceof BackupError)throw e;throw new BackupError(e instanceof Error?e.message:'Некорректные данные карты.',{kind:'mapDataInvalid'})}}
const canonical=(v:unknown)=>JSON.stringify(v,(_k,x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a<b?-1:a>b?1:0)):x)
function restaurantMeal(raw:unknown,recipes:Map<string,RestaurantRecipeRecord>,data:RecipeBackupData,includesActualTime=false):MealPlanRecord{
 const r=asObject(raw,'restaurant meal');exactKeys(r,['id','recipeId','date','status','cookServings','eatServings','actualDate','slot','restaurant','snapshot',...(includesActualTime?['actualTime']:[])],'restaurant meal')
 const id=stringField(r.id,'id',true),recipeId=stringField(r.recipeId,'recipeId',true),recipe=recipes.get(recipeId),date=localDate(r.date,'date'),eatServings=servings(r.eatServings,'eatServings')
 const status=r.status,actualDate=r.actualDate===undefined?undefined:localDate(r.actualDate,'actualDate'),slot=r.slot===undefined?undefined:stringField(r.slot,'slot')
 if(!recipe||r.cookServings!==0||(status!=='planned'&&status!=='cooked'&&status!=='skipped')||(status==='cooked')!==(actualDate!==undefined))throw new BackupError('Некорректное ресторанное событие.',{kind:'restaurantEventInvalid'})
 const actualTime=readActualTime(r.actualTime,status,eatServings,'restaurant meal')
 const f=asObject(r.restaurant,'restaurant');exactKeys(f,['venueId','creation','voidedAt'],'restaurant')
 if(f.venueId!==recipe.venueId)throw new BackupError('Некорректное заведение.',{kind:'venueInvalid'})
 const c=asObject(f.creation,'creation');exactKeys(c,['date','servings','revision','slot','actualDate','repeat'],'creation')
 const creationDate=localDate(c.date,'creation.date'),revision=isoTimestamp(c.revision,'creation.revision'),initialActual=c.actualDate===undefined?undefined:localDate(c.actualDate,'creation.actualDate')
 if(c.servings!==eatServings||c.slot!==slot||initialActual!==undefined&&(initialActual!==actualDate||creationDate!==date))throw new BackupError('Исходное событие не соответствует снимку.',{kind:'restaurantSnapshotMismatch'})
 let repeat:{id:string;start:string;end:string;days:Weekday[]}|undefined
 if(c.repeat!==undefined){
  const q=asObject(c.repeat,'repeat');exactKeys(q,['id','start','end','days'],'repeat')
  const seriesId=stringField(q.id,'repeat.id',true),start=localDate(q.start,'repeat.start'),end=localDate(q.end,'repeat.end'),days=rowsField(q.days,'repeat.days')
  if(end<start||(Date.parse(end)-Date.parse(start))/86400000>30||!days.length||days.some((d,i)=>typeof d!=='number'||!Number.isInteger(d)||d<1||d>7||i>0&&Number(days[i-1])>=d)||creationDate<start||creationDate>end||!days.includes(weekday(creationDate))||id!==seriesId+':'+creationDate||initialActual!==undefined)throw new BackupError('Некорректная серия ресторана.',{kind:'restaurantSeriesInvalid'})
  repeat={id:seriesId,start,end,days:days as Weekday[]}
 }
 const voidedAt=f.voidedAt===undefined?undefined:isoTimestamp(f.voidedAt,'voidedAt');if(voidedAt!==undefined&&status!=='cooked')throw new BackupError('Некорректная отмена.',{kind:'voidInvalid'})
 const s=asObject(r.snapshot,'snapshot');exactKeys(s,['title','servings','items','perServing','category','restaurant'],'snapshot')
 if(s.servings!==1||rowsField(s.items,'items').length)throw new BackupError('Ресторанный снимок не содержит закупок.',{kind:'restaurantSnapshotPurchases'})
 const title=stringField(s.title,'title',true),e=asObject(s.restaurant,'evidence')
 exactKeys(e,['recipeId','venueId','venueName','menuCategory','portion','menuPrice','compositionReviewed','components','menuNutrition','nutritionOverrides','sources'],'evidence')
 if(e.recipeId!==recipeId||e.venueId!==recipe.venueId)throw new BackupError('Некорректная связь снимка.',{kind:'snapshotLinkInvalid'})
 const components=rowsField(e.components,'components').map(x=>checked(()=>validateRestaurantItem(x as never)))
 for(const item of components)if(item.ingredientId!==undefined&&!data.ingredients.some(i=>i.id===item.ingredientId&&i.baseUnit===item.ingredientBaseUnit))throw new BackupError('Ингредиент снимка не найден.',{kind:'snapshotIngredientMissing'})
 const draft=checked(()=>validateRestaurantDraft({id:recipeId,sourceKind:'restaurant',venueId:recipe.venueId,title,servings:1,compositionReviewed:e.compositionReviewed as boolean,
  ...(e.menuCategory===undefined?{}:{menuCategory:e.menuCategory as string}),...(e.portion===undefined?{}:{portion:e.portion as never}),...(e.menuPrice===undefined?{}:{menuPrice:e.menuPrice as never}),...(e.menuNutrition===undefined?{}:{menuNutrition:e.menuNutrition as never}),...(e.nutritionOverrides===undefined?{}:{nutritionOverrides:e.nutritionOverrides as never}),
  items:components.map(({sourceKind,matchStatus,normalizedQty,ingredientBaseUnit,conversionFactors,ingredientNutrition,...item})=>{void sourceKind;void matchStatus;void normalizedQty;void ingredientBaseUnit;void conversionFactors;void ingredientNutrition;return item})}))
 const n=checked(()=>calculateRestaurantNutrition({...draft,items:components}))
 if(canonical(n.perServing)!==canonical(s.perServing)||canonical(n.sources)!==canonical(e.sources))throw new BackupError('КБЖУ не соответствуют снимку.',{kind:'snapshotNutritionMismatch'})
 const evidence:RestaurantSnapshotEvidence={recipeId,venueId:recipe.venueId,venueName:stringField(e.venueName,'venueName',true),compositionReviewed:draft.compositionReviewed,components,sources:n.sources,
  ...(draft.menuCategory===undefined?{}:{menuCategory:draft.menuCategory}),...(draft.portion===undefined?{}:{portion:draft.portion}),...(draft.menuPrice===undefined?{}:{menuPrice:draft.menuPrice}),...(draft.menuNutrition===undefined?{}:{menuNutrition:draft.menuNutrition}),...(draft.nutritionOverrides===undefined?{}:{nutritionOverrides:draft.nutritionOverrides})}
 return {id,recipeId,date,status:status as MealPlanRecord['status'],cookServings:0,eatServings,restaurant:{venueId:recipe.venueId,creation:{date:creationDate,servings:eatServings,revision,...(slot===undefined?{}:{slot}),...(initialActual===undefined?{}:{actualDate:initialActual}),...(repeat?{repeat}:{})},...(voidedAt===undefined?{}:{voidedAt})},snapshot:{title,servings:1,items:[],perServing:n.perServing,restaurant:evidence,...readRecipeCategory(s.category,'category')},...(slot===undefined?{}:{slot}),...(actualDate===undefined?{}:{actualDate}),...actualTime}
}
export const legacyPlanningBackupV5Codec:BackupCodec<MapBackupData>={
 version:5,
 async encode(data){const {ingredients,products,photos,catalogueMeta,cookingSeries:_series,...rest}=data;void _series;return {...asObject(await catalogueBackupCodec.encode({ingredients,products,photos,catalogueMeta}),'tables'),...rest}},
 decode:input=>readMapTables(input)
}
function readMapTables(input:unknown,shares?:ShareTransferRecord[],includesSeries=false,includesCorrection=false,includesImmediate=false,includesExpiryHistory=false,includesScannedConsumption=false,includesActualTime=false,includesUndo=false,includesGroup=false,includesIntents=false,includesDisposals=false):MapBackupData{
  const r=asObject(input,'tables');exactKeys(r,includesSeries?[...MAP_TABLES_V5,'cookingSeries']:MAP_TABLES_V5,'tables')
  const {venues:vr,menuImports:ir,recipes:rr,recipeItems:ri,mealPlans:mr,...legacy}=r
  const venues=rowsField(vr,'venues').map(v=>checked(()=>validateVenueRecord(v as VenueRecord)))
  requireUnique(venues,v=>v.id,'venues');requireUnique(venues,v=>v.sourceId?JSON.stringify([v.source,v.sourceId]):undefined,'venue source')
  const restaurants:RestaurantRecipeRecord[]=[],items:RestaurantRecipeItemRecord[]=[],restaurantMeals:unknown[]=[],homeRecipes:unknown[]=[],homeItems:unknown[]=[],homeMeals:unknown[]=[]
  for(const x of rowsField(rr,'recipes')){const row=asObject(x,'recipes');if(row.sourceKind==='restaurant')restaurants.push(checked(()=>validateRestaurantRecord(x as RestaurantRecipeRecord)));else homeRecipes.push(row)}
  for(const x of rowsField(ri,'recipeItems')){const row=asObject(x,'recipeItems');if(row.sourceKind==='restaurant')items.push(checked(()=>validateRestaurantItemRecord(x as RestaurantRecipeItemRecord)));else homeItems.push(row)}
  for(const x of rowsField(mr,'mealPlans')){const row=asObject(x,'mealPlans');if(row.restaurant!==undefined)restaurantMeals.push(row);else homeMeals.push(row)}
  const base=readPlanningTables({...legacy,recipes:homeRecipes,recipeItems:homeItems,mealPlans:homeMeals},true,shares,includesSeries,includesCorrection,includesImmediate,includesExpiryHistory,includesScannedConsumption,includesActualTime,includesUndo,includesGroup,includesIntents,includesDisposals)
  const recipes=[...base.recipes,...restaurants],recipeItems=[...base.recipeItems,...items]
  requireUnique(recipes,x=>x.id,'recipes');requireUnique(recipeItems,x=>x.id,'recipeItems');requireUnique(restaurants,x=>JSON.stringify([x.venueId,menuIdentity(x)]),'menu identity')
  const byId=new Map(restaurants.map(x=>[x.id,x]))
  if(shares?.some(record=>record.envelope.kind==='recipe'&&(record.direction==='incoming'?record.resultIds.some(id=>byId.has(id)):record.selection.kind==='recipe'&&byId.has(record.selection.recipeId))))throw new BackupError('Ресторанное блюдо не является домашней QR-передачей.',{kind:'restaurantNotHomeShare'})
  for(const recipe of restaurants){if(!venues.some(v=>v.id===recipe.venueId&&v.kind!=='grocery'))throw new BackupError('Заведение не найдено.',{kind:'venueMissing'});const rows=items.filter(i=>i.recipeId===recipe.id).sort((a,b)=>a.order-b.order);if(rows.some((i,n)=>i.order!==n)||recipe.compositionReviewed&&!rows.length)throw new BackupError('Некорректный состав.',{kind:'compositionInvalid'})}
  for(const i of items)if(!byId.has(i.recipeId)||i.ingredientId!==undefined&&!base.ingredients.some(x=>x.id===i.ingredientId&&x.baseUnit===i.ingredientBaseUnit))throw new BackupError('Некорректная строка меню.',{kind:'menuRowInvalid'})
  const menuImports=rowsField(ir,'menuImports').map(x=>checked(()=>validateMenuImportRecord(x as MenuImportRecord)))
  requireUnique(menuImports,x=>x.id,'menuImports');requireUnique(menuImports,x=>JSON.stringify([x.venueId,x.requestKey]),'requestKey')
  for(const i of menuImports)if(!venues.some(v=>v.id===i.venueId)||i.recipeIds.some(id=>byId.get(id)?.venueId!==i.venueId))throw new BackupError('Некорректный импорт.',{kind:'importInvalid'})
  for(const x of restaurants)if(x.menuImportId&&!menuImports.some(i=>i.id===x.menuImportId&&i.venueId===x.venueId&&i.recipeIds.includes(x.id)))throw new BackupError('Некорректный источник блюда.',{kind:'dishOriginInvalid'})
  const mealPlans=[...base.mealPlans,...restaurantMeals.map(x=>restaurantMeal(x,byId,base,includesActualTime))]
  requireUnique(mealPlans,x=>x.id,'mealPlans')
  validateCookingSeriesRelations(base.cookingSeries,mealPlans)
  if(base.cookedBatches.some(batch=>batch.sharedFrom!==undefined&&mealPlans.some(meal=>meal.id===batch.id)))throw new BackupError('Полученная партия не является событием ресторана.',{kind:'receivedBatchNotRestaurant'})
  const series=new Map<string,MealPlanRecord[]>()
  for(const m of mealPlans){const r=m.restaurant?.creation.repeat;if(r){const group=series.get(r.id)??[];group.push(m);series.set(r.id,group)}}
  for(const group of series.values()){
   const first=group[0]!,rule=first.restaurant!.creation.repeat!,dates:string[]=[]
   for(let day=rule.start;;day=addDays(day,1)){if(rule.days.includes(weekday(day)))dates.push(rule.id+':'+day);if(day===rule.end)break}
   if(group.length!==dates.length||dates.some(id=>!group.some(m=>m.id===id))||group.some(m=>canonical(m.restaurant?.creation.repeat)!==canonical(rule)||m.recipeId!==first.recipeId||m.eatServings!==first.eatServings||m.slot!==first.slot||canonical(m.snapshot)!==canonical(first.snapshot)||m.restaurant?.creation.revision!==first.restaurant?.creation.revision))throw new BackupError('Неполная серия ресторанных событий.',{kind:'restaurantSeriesIncomplete'})
  }
  return {...base,recipes,recipeItems,mealPlans,venues,menuImports}
}
function readShareTables(input:unknown,includesSeries:boolean,includesCorrection=false,includesImmediate=false,includesExpiryHistory=false,includesScannedConsumption=false,includesActualTime=false,includesUndo=false,includesGroup=false,includesIntents=false,includesDisposals=false):ShareBackupData{const row=asObject(input,'tables');exactKeys(row,includesSeries?SHARE_TABLES_V8:SHARE_TABLES_V6,'tables');const {shareTransfers:raw,...base}=row;const shareTransfers=readShareTransfers(raw,includesIntents);if(!includesIntents&&shareTransfers.some(entry=>entry.envelope.kind==='recipe'&&entry.envelope.payload.recipe.ingredientIntents!==undefined))throw new BackupError('Исходные сведения QR требуют резервную копию v16.',{kind:'qrEvidenceRequiresV16'});return {...readMapTables(base,shareTransfers,includesSeries,includesCorrection,includesImmediate,includesExpiryHistory,includesScannedConsumption,includesActualTime,includesUndo,includesGroup,includesIntents,includesDisposals),shareTransfers}}
const legacyPlanningBackupV8Codec:BackupCodec<ShareBackupData>={
 version:8,
 async encode(data){const {shareTransfers,cookingSeries,...base}=data;return {...asObject(await legacyPlanningBackupV5Codec.encode({...base,cookingSeries:[]}), 'tables'),shareTransfers,cookingSeries}},
 decode:input=>readShareTables(input,true,true)
}
export const planningBackupCodec:BackupCodec<NotificationPlanningBackupData>={
 version:18,
 async encode(data){const {notifications,notificationSettings,...base}=data;return {...asObject(await legacyPlanningBackupV8Codec.encode(base),'tables'),notifications,notificationSettings}},
 decode(input){const row=asObject(input,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {...readShareTables(base,true,true,true,true,true,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings},true)}}
}
export const exportPlanningBackup=(db:Dexie,exportedAt?:string,includeExportReminder=false,localePreference?:LocalePreference)=>diagnose('settings','exportBackup',()=>{
 // A delivered file contains its own creation date. This is a pure
 // snapshot projection: the database is updated only after offering it.
 const at=exportedAt??new Date().toISOString()
 // V18 combines locale metadata and disposal history; V17 remains locale-only.
 const envelopeCodec=planningBackupCodec
 const codec=includeExportReminder?{...envelopeCodec,encode(data:NotificationPlanningBackupData){
  const settings=data.notificationSettings[0]??defaultNotificationSettings()
  return planningBackupCodec.encode({...data,notificationSettings:[{...settings,backupSchedule:backupAfterExport(settings.backupSchedule??defaultBackupSchedule(),at)}]})
 }}:envelopeCodec
 return exportDatabaseBackup(db,ALL_BACKUP_TABLES,codec,at,localePreference??{version:1,mode:'system'})
})
export interface PlanningBackupPreview{sourceVersion:number;exportedAt:string;data:NotificationPlanningBackupData;localePreference?:LocalePreference}
export function inspectPlanningBackup(text:string):PlanningBackupPreview{
 const {schemaVersion,exportedAt,tables,localePreference}=readBackupEnvelope(text)
 let data:ShareBackupData
 if(schemaVersion===1||schemaVersion===2){
  const base:RecipeBackupData=schemaVersion===1?{...catalogueBackupCodec.decode(tables),recipes:[],recipeItems:[]}:recipeBackupCodec.decode(tables)
  data={...base,mealPlans:[],cookedBatches:[],stockLots:[],stockOperations:[],settings:[],receiptImports:[],receiptAliases:[],cookingSeries:[],venues:[],menuImports:[],shareTransfers:[]}
 }else if(schemaVersion===3||schemaVersion===4)data={...readPlanningTables(tables,schemaVersion===4),venues:[],menuImports:[],shareTransfers:[]}
 else if(schemaVersion===5)data={...legacyPlanningBackupV5Codec.decode(tables),shareTransfers:[]}
 else if(schemaVersion===6||schemaVersion===7||schemaVersion===8)data=readShareTables(tables,schemaVersion>=7,schemaVersion===8)
 else if(schemaVersion===9){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true),...readNotificationBackup({notifications,notificationSettings})}}}
 else if(schemaVersion===10){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true),...readNotificationBackup({notifications,notificationSettings})}}}
 else if(schemaVersion===11){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings})}}}
 else if(schemaVersion===12){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings})}}}
 else if(schemaVersion===13){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true,true,true,false),...readNotificationBackup({notifications,notificationSettings},true)}}}
 else if(schemaVersion===14){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings},true)}}}
 else if(schemaVersion===15){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,data:{...readShareTables(base,true,true,true,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings},true)}}}
 else if(schemaVersion===16||schemaVersion===17){const row=asObject(tables,'tables');exactKeys(row,ALL_BACKUP_TABLES,'tables');const {notifications,notificationSettings,...base}=row;return {sourceVersion:schemaVersion,exportedAt,...(localePreference?{localePreference}:{}),data:{...readShareTables(base,true,true,true,true,true,true,true,true,true),...readNotificationBackup({notifications,notificationSettings},true)}}}
 else if(schemaVersion===18)return {sourceVersion:schemaVersion,exportedAt,...(localePreference?{localePreference}:{}),data:planningBackupCodec.decode(tables)}
 else throw new BackupError('Версия резервной копии не поддерживается.',{kind:'unsupportedVersion'})
 return {sourceVersion:schemaVersion,exportedAt,data:{...data,notifications:[],notificationSettings:[]}}
}
export async function restorePlanningBackup(db:Dexie,text:string):Promise<LocalePreference|undefined>{return diagnose('settings','restoreBackup',async(_setContext,trace)=>{
 assertDatabaseTables(db,ALL_BACKUP_TABLES)
 const {data,localePreference}=inspectPlanningBackup(text),tables=ALL_BACKUP_TABLES.map(name=>db.table(name))
 await diagnoseTransaction(trace,()=>db.transaction('rw',tables,async()=>{
  const local=await db.table<NotificationRecord,string>('notifications').toArray()
  data.notifications=mergeRestoredNotifications(local,data.notifications)
  data.notificationSettings=data.notificationSettings.map(row=>({...row,systemEnabled:false}))
  for(const table of tables)await table.clear()
  for(const name of ALL_BACKUP_TABLES)await db.table(name).bulkAdd(data[name])
 }))
 return localePreference
})}
