import {cookingOccurrenceId,matchesCookingOccurrence,validateCookingSeries,type RetainedCookingOccurrence} from '../../domain/recurrence'
import {validateNutritionGoals,type NutritionGoals} from '../../domain/nutrition/targets'
import type Dexie from 'dexie'
import type { NutritionTotals, NutrientTotal } from '../../domain/nutrition'
import { buildDemand, isLocalDate, type ForecastProduct, type Weekday } from '../../domain/forecast'
import type {
  PlanSnapshot, MealPlanRecord, CookingSeriesRecord,CookedBatchRecord, StockLotRecord,
  StockOperationRecord, PlanningSettingsRecord, JournalLine,
} from '../planning/types'
import { catalogueBackupCodec } from './catalogueBackup'
import { type RecipeBackupData, RECIPE_TABLES, recipeBackupCodec, readPositive, readRecipeCategory } from './recipeBackup'
import { exportDatabaseBackup, restoreDatabaseBackup } from './databaseBackup'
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
export const ALL_BACKUP_TABLES=[...PLANNING_TABLES_V4,'cookingSeries'] as const

function localDate(value: unknown, path: string): string {
  const date = stringField(value, path, true)
  if (!isLocalDate(date)) throw new BackupError(path + ': некорректная календарная дата.')
  return date
}

function milli(value: unknown, path: string, allowZero = false): number {
  const number = finiteNumber(value, path)
  if (!Number.isSafeInteger(number) || number < 0 || (!allowZero && number === 0)) {
    throw new BackupError(path + ': некорректное количество в тысячных долях.')
  }
  return number
}

function servings(value: unknown, path: string, allowZero = false): number {
  const number = finiteNumber(value, path)
  if (!Number.isSafeInteger(Math.round(number * 1000)) || Math.round(number * 1000) / 1000 !== number ||
      number < 0 || (!allowZero && number === 0)) {
    throw new BackupError(path + ': некорректное число порций.')
  }
  return number
}

function unit(value: unknown, path: string): 'g' | 'ml' | 'pcs' {
  if (value !== 'g' && value !== 'ml' && value !== 'pcs') throw new BackupError(path + ': неизвестная единица.')
  return value
}

function assertProduct(data: RecipeBackupData, productId: string, base: string, path: string, ingredientId?: string): void {
  const product = data.products.find(x => x.id === productId)
  const ingredient = product && data.ingredients.find(x => x.id === product.ingredientId)
  if (!product || !ingredient || ingredient.baseUnit !== base || (ingredientId !== undefined && ingredient.id !== ingredientId)) {
    throw new BackupError(path + ': ссылка на товар, ингредиент или единица не соответствует каталогу.')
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
    throw new BackupError(path + ': некорректные данные КБЖУ.')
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

function snapshot(input: unknown, data: RecipeBackupData, path: string, requireProduct: boolean): PlanSnapshot {
  const row = asObject(input, path)
  exactKeys(row, ['title', 'servings', 'items', 'perServing', 'category'], path)
  const items = rowsField(row.items, path + '.items').map((input, i) => {
    const itemPath = path + '.items[' + i + ']'
    const item = asObject(input, itemPath)
    exactKeys(item, ['ingredientId', 'productId', 'normalizedQty', 'normalizedUnit'], itemPath)
    const ingredientId = stringField(item.ingredientId, itemPath + '.ingredientId', true)
    const productId = item.productId === undefined ? undefined : stringField(item.productId, itemPath + '.productId', true)
    const normalizedUnit = unit(item.normalizedUnit, itemPath + '.normalizedUnit')
    const ingredient = data.ingredients.find(x => x.id === ingredientId)
    if (!ingredient || ingredient.baseUnit !== normalizedUnit) {
      throw new BackupError(itemPath + ': ингредиент или единица не соответствует каталогу.')
    }
    if (productId !== undefined) assertProduct(data, productId, normalizedUnit, itemPath, ingredientId)
    else if (requireProduct) throw new BackupError(itemPath + ': фактическое приготовление требует выбранного товара.')
    return { ingredientId, ...(productId === undefined ? {} : { productId }), normalizedUnit, normalizedQty: milli(item.normalizedQty, itemPath + '.normalizedQty') }
  })
  if (!items.length) throw new BackupError(path + ': пустой снимок рецепта.')
  // Original recipe servings need not be rounded to thousandths; preserve the exact saved value.
  return {
    title: stringField(row.title, path + '.title', true), servings: readPositive(row.servings, path + '.servings'), items,
    perServing: nutritionTotals(row.perServing, path + '.perServing', items.length),
    ...readRecipeCategory(row.category, path + '.category'),
  }
}

function mealRow(input: unknown, index: number, data: RecipeBackupData,includesSeries:boolean): MealPlanRecord {
  const path = 'mealPlans[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'date', 'slot', 'recipeId', 'cookServings', 'eatServings', 'snapshot', 'status', 'batchId', 'actualDate', 'directProduct', 'fromOutsideStock',...(includesSeries?['recurrence']:[])], path)
  const id = stringField(row.id, path + '.id', true)
  const cookServings = servings(row.cookServings, path + '.cookServings', true)
  const eatServings = servings(row.eatServings, path + '.eatServings', cookServings > 0)
  const status = row.status
  if (status !== 'planned' && status !== 'cooked' && status !== 'skipped') throw new BackupError(path + ': неизвестный статус.')
  const actualDate = row.actualDate === undefined ? undefined : localDate(row.actualDate, path + '.actualDate')
  if ((status === 'cooked') !== (actualDate !== undefined)) throw new BackupError(path + ': фактическая дата не соответствует статусу.')
  const shared = {id,date:localDate(row.date,path+'.date'),cookServings,eatServings,status,snapshot:snapshot(row.snapshot,data,path+'.snapshot',status==='cooked'),...optionalString(row,'slot',path),...(actualDate===undefined?{}:{actualDate})}
  if(row.fromOutsideStock!==undefined){
    const snap=shared.snapshot,item=snap.items[0]
    if(row.recurrence!==undefined||row.fromOutsideStock!==true||row.recipeId!==undefined||row.batchId!==undefined||row.directProduct!==undefined||
      status!=='cooked'||actualDate!==shared.date||cookServings!==0||eatServings!==1||snap.servings!==1||
      snap.category!==undefined||snap.items.length!==1||!item?.productId)
      throw new BackupError(path+': неверный снимок фактического употребления товара.')
    return {...shared,status,fromOutsideStock:true,cookServings:0,eatServings:1}
  }
  if(row.directProduct!==undefined){
    const d=asObject(row.directProduct,path+'.directProduct')
    exactKeys(d,['lotId','productId','ingredientId','quantity','unit'],path+'.directProduct')
    const directProduct={lotId:stringField(d.lotId,path+'.directProduct.lotId',true),productId:stringField(d.productId,path+'.directProduct.productId',true),ingredientId:stringField(d.ingredientId,path+'.directProduct.ingredientId',true),quantity:milli(d.quantity,path+'.directProduct.quantity'),unit:unit(d.unit,path+'.directProduct.unit')}
    assertProduct(data,directProduct.productId,directProduct.unit,path,directProduct.ingredientId)
    const snap=shared.snapshot,item=snap.items[0]
    if(row.recurrence!==undefined||row.recipeId!==undefined||row.batchId!==undefined||cookServings!==0||eatServings!==1||snap.servings!==1||snap.category!==undefined||snap.items.length!==1||
        item?.productId!==directProduct.productId||item.ingredientId!==directProduct.ingredientId||item.normalizedQty!==directProduct.quantity||item.normalizedUnit!==directProduct.unit)
      throw new BackupError(path+': снимок употребления товара не соответствует партии.')
    return {...shared,status,directProduct}
  }
  const recipeId=stringField(row.recipeId,path+'.recipeId',true)
  if(!data.recipes.some(x=>x.id===recipeId))throw new BackupError(path+': рецепт не найден.')
  const batchId = stringField(row.batchId, path + '.batchId', true)
  if ((cookServings > 0 && (batchId !== id || eatServings > cookServings)) || (cookServings === 0 && batchId === id)) {
    throw new BackupError(path + ': некорректная связь с партией или число порций.')
  }
  let recurrence:MealPlanRecord['recurrence']
  if(row.recurrence!==undefined){
    if(cookServings<=0)throw new BackupError(path+': серия относится только к приготовлению.')
    const ref=asObject(row.recurrence,path+'.recurrence');exactKeys(ref,['seriesId','originalDate'],path+'.recurrence')
    const seriesId=stringField(ref.seriesId,path+'.recurrence.seriesId',true),originalDate=localDate(ref.originalDate,path+'.recurrence.originalDate')
    try{if(cookingOccurrenceId(seriesId,originalDate)!==id)throw new Error('ID не совпадает.')}catch{throw new BackupError(path+': неверный идентификатор повторения.')}
    recurrence={seriesId,originalDate}
  }
  return {...shared,status,recipeId,batchId,...(recurrence?{recurrence}:{})}
}

function batchRow(input: unknown, index: number, data: RecipeBackupData): CookedBatchRecord {
  const path = 'cookedBatches[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'mealPlanId', 'recipeId', 'snapshot', 'producedServings', 'remainingServings', 'cookedDate', 'expiresOn'], path)
  const id = stringField(row.id, path + '.id', true)
  const mealPlanId = stringField(row.mealPlanId, path + '.mealPlanId', true)
  const recipeId = stringField(row.recipeId, path + '.recipeId', true)
  const producedServings = servings(row.producedServings, path + '.producedServings')
  const remainingServings = servings(row.remainingServings, path + '.remainingServings', true)
  const cookedDate = localDate(row.cookedDate, path + '.cookedDate')
  const expiresOn = row.expiresOn === undefined ? undefined : localDate(row.expiresOn, path + '.expiresOn')
  if (id !== mealPlanId || !data.recipes.some(x => x.id === recipeId) || remainingServings > producedServings ||
      (expiresOn !== undefined && expiresOn < cookedDate)) throw new BackupError(path + ': некорректная партия готовой еды.')
  return {
    id, mealPlanId, recipeId, producedServings, remainingServings, cookedDate,
    snapshot: snapshot(row.snapshot, data, path + '.snapshot', true),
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
      (openedOn !== undefined && openedOn < purchasedOn)) throw new BackupError(path + ': некорректный остаток или дата партии.')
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
    throw new BackupError(linePath + ': неверная ссылка на партию или движение остатка.')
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

function operationRow(input: unknown, index: number, lots: Map<string, StockLotRecord>, meals: Map<string, MealPlanRecord>): StockOperationRecord {
  const path = 'stockOperations[' + index + ']'
  const row = asObject(input, path)
  exactKeys(row, ['id', 'kind', 'occurredAt', 'referenceId', 'idempotencyKey', 'lines', 'note', 'intent'], path)
  const kind = row.kind
  if (kind !== 'purchase' && kind !== 'consume' && kind !== 'adjust' && kind !== 'discard' && kind !== 'reversal') {
    throw new BackupError(path + ': неизвестный тип операции.')
  }
  const referenceId = row.referenceId === undefined ? undefined : stringField(row.referenceId, path + '.referenceId', true)
  const lines = rowsField(row.lines, path + '.lines').map((x, i) => journalLine(x, i, lots, path))
  requireUnique(lines, x => x.lotId, path + '.lines')
  if (!lines.length) throw new BackupError(path + ': пустая операция.')
  if (kind === 'consume') {
    const meal = referenceId ? meals.get(referenceId) : undefined
    if (!meal || (!meal.directProduct&&meal.cookServings <= 0) || meal.status !== 'cooked' || lines.some(line => line.consumedQty <= 0)) {
      throw new BackupError(path + ': неверное фактическое списание на приготовление.')
    }
  } else if (kind !== 'reversal') {
    const line = lines[0]
    if (lines.length !== 1 || !line || line.lotId !== referenceId ||
        (kind === 'purchase' && (line.beforeQty !== 0 || line.afterQty !== lots.get(line.lotId)?.initialQty)) ||
        (kind === 'discard' && line.afterQty !== 0)) {
      throw new BackupError(path + ': некорректная операция прихода или корректировки.')
    }
  }
  const meal=referenceId?meals.get(referenceId):undefined
  if(kind==='consume'&&meal?.directProduct){
    const d=meal.directProduct,line=lines[0],key=`eat-stock:${meal.id}`
    if(lines.length!==1||line?.lotId!==d.lotId||line.productId!==d.productId||line.unit!==d.unit||line.consumedQty!==d.quantity||row.id!==key||row.idempotencyKey!==key||row.intent!==key)
      throw new BackupError(path+': списание товара не соответствует выбранной партии.')
  } else if (kind === 'consume' && meal) {
    const directKey = `eat-stock:${meal.id}`
    if (row.id === directKey && row.idempotencyKey === directKey && row.intent === directKey)
      throw new BackupError(path + ': списание приготовления не может быть отмечено как употребление товара.')
  }
  if(kind==='purchase'&&hasExistingStockIntent(row.intent)){
    const line=lines[0]!,lot=lots.get(line.lotId)!
    const expected=JSON.stringify(['existing-stock',lot.productId,lot.initialQty,lot.unit,lot.purchasedOn,lot.expiresOn??null])
    if(row.intent!==expected||row.note!=='Запас дома'||row.id!==`purchase:${row.idempotencyKey}`||row.id!==lot.id)throw new BackupError(path+': некорректная запись запаса дома.')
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
  if (row.id !== 'planning') throw new BackupError(path + ': неизвестный тип настроек.')
  const days = rowsField(row.shoppingWeekdays, path + '.shoppingWeekdays')
  const shoppingWeekdays = days.map((x, i) => {
    const n = milli(x, path + '.shoppingWeekdays[' + i + ']')
    if (n > 7 || (i > 0 && n <= (days[i - 1] as number))) throw new BackupError(path + ': неверный день недели.')
    return n as Weekday
  })
  const horizonDays = milli(row.horizonDays, path + '.horizonDays')
  if (horizonDays > 31) throw new BackupError(path + ': период больше 31 дня.')
  let nutritionGoals:NutritionGoals|undefined
  if(row.nutritionGoals!==undefined){try{nutritionGoals=validateNutritionGoals(row.nutritionGoals as NutritionGoals)}catch(error){throw new BackupError(path+': '+(error instanceof Error?error.message:'Некорректные нормы КБЖУ.'))}}
  return { id: 'planning', shoppingWeekdays, horizonDays,...(nutritionGoals===undefined?{}:{nutritionGoals}) }
}

function sameSnapshot(a: PlanSnapshot, b: PlanSnapshot): boolean {
  // Both objects have been parsed into canonical property order; preserve historical values.
  return JSON.stringify(a) === JSON.stringify(b)
}

function validateMealRelations(mealPlans: MealPlanRecord[], cookedBatches: CookedBatchRecord[]): void {
  const mealMap = new Map(mealPlans.map(x => [x.id, x]))
  const batchMap = new Map(cookedBatches.map(x => [x.id, x]))
  for (const batch of cookedBatches) {
    const cook = mealMap.get(batch.mealPlanId)
    if (!cook || cook.status !== 'cooked' || cook.cookServings <= 0 ||
        cook.recipeId !== batch.recipeId || cook.cookServings !== batch.producedServings ||
        cook.actualDate !== batch.cookedDate || !sameSnapshot(cook.snapshot, batch.snapshot)) {
      throw new BackupError('Партия ' + batch.id + ': связь с приготовлением нарушена.')
    }
    const consumed = Math.round(cook.eatServings * 1000) + mealPlans.filter(
      x => x.batchId === batch.id && x.cookServings === 0 && x.status === 'cooked',
    ).reduce((sum, meal) => sum + Math.round(meal.eatServings * 1000), 0)
    if (Math.round(batch.producedServings * 1000) - consumed !== Math.round(batch.remainingServings * 1000)) {
      throw new BackupError('Партия ' + batch.id + ': фактический остаток порций не соответствует употреблению.')
    }
  }
  for (const meal of mealPlans) {
    if(meal.directProduct||meal.fromOutsideStock){if(batchMap.has(meal.id))throw new BackupError('Событие '+meal.id+': товар не является готовой партией.');continue}
    if (meal.cookServings > 0) {
      if ((meal.status === 'cooked') !== batchMap.has(meal.id)) throw new BackupError('Событие ' + meal.id + ': неверная связь с готовой партией.')
    } else {
      const cook = meal.batchId ? mealMap.get(meal.batchId) : undefined
      if (!cook || cook.cookServings <= 0 || cook.recipeId !== meal.recipeId || !sameSnapshot(cook.snapshot, meal.snapshot) ||
          (cook.status === 'skipped' && meal.status !== 'skipped') || (meal.status === 'cooked' &&
            (!batchMap.has(cook.id) || !meal.actualDate || !cook.actualDate || meal.actualDate < cook.actualDate ||
              (batchMap.get(cook.id)?.expiresOn !== undefined && meal.actualDate > batchMap.get(cook.id)!.expiresOn!)))) {
        throw new BackupError('Событие ' + meal.id + ': неверная связь употребления с партией.')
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
      throw new BackupError('Партия ' + lot.id + ': нарушена последовательность движений остатка.')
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
    throw new BackupError('Партия ' + lot.id + ': движения не связаны с исходным остатком.')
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
    if (op.kind === 'purchase' && op.referenceId) {
      purchaseCounts.set(op.referenceId, (purchaseCounts.get(op.referenceId) ?? 0) + 1)
    } else if (op.kind === 'consume' && op.referenceId) {
      consumeCounts.set(op.referenceId, (consumeCounts.get(op.referenceId) ?? 0) + 1)
      const meal = mealMap.get(op.referenceId)!
      if(meal.fromOutsideStock)throw new BackupError('Употребление '+meal.id+' не может списывать запас.')
      if(!meal.directProduct){
        let demand: ReturnType<typeof buildDemand>
        try {
          demand = buildDemand({ start: meal.date, end: meal.date, meals: [{ ...meal, status: 'planned' }],
            products: forecastProducts, stock: [] })
        } catch {
          throw new BackupError('Событие ' + meal.id + ': некорректный расчёт расхода.')
        }
        const consumed = new Map<string, bigint>()
        for (const line of op.lines) {
          consumed.set(line.productId, (consumed.get(line.productId) ?? 0n) + BigInt(line.consumedQty))
        }
        if (demand.warnings.length || demand.demand.length !== consumed.size ||
            demand.demand.some(x => consumed.get(x.productId) !== BigInt(x.quantity))) {
          throw new BackupError('Событие ' + meal.id + ': списание не соответствует сохранённому рецепту.')
        }
      }
    } else if (op.kind === 'reversal') {
      const target = op.referenceId ? opIndex.get(op.referenceId) : undefined
      const before = target?.lines[0], after = op.lines[0]
      if (!target || !op.referenceId || reversedTargets.has(op.referenceId) ||
          (target.kind !== 'purchase' && target.kind !== 'adjust' && target.kind !== 'discard') ||
          target.lines.length !== 1 || op.lines.length !== 1 || !before || !after ||
          before.lotId !== after.lotId || before.productId !== after.productId || before.unit !== after.unit ||
          before.beforeQty !== after.afterQty || before.afterQty !== after.beforeQty ||
          after.consumedQty !== Math.max(0, after.beforeQty - after.afterQty)) {
        throw new BackupError('Операция ' + op.id + ': неверная или повторная отмена движения.')
      }
      reversedTargets.add(op.referenceId)
      if (target.kind === 'purchase') {
        const lot = stockLots.find(x => x.id === before.lotId)
        const history = operations.filter(x => x.lines.some(line => line.lotId === before.lotId))
        if (history.length !== 2 || lot?.state !== 'discarded' || lot.remainingQty !== 0) {
          throw new BackupError('Операция ' + op.id + ': отмена покупки требует отсутствия других движений партии.')
        }
      }
    }
    for (const line of op.lines) {
      net.set(line.lotId, (net.get(line.lotId) ?? 0n) + BigInt(line.afterQty) - BigInt(line.beforeQty))
      if (op.kind !== 'purchase') {
        const previous = movements.get(line.lotId) ?? []
        previous.push(line)
        movements.set(line.lotId, previous)
      }
    }
  }
  for (const lot of stockLots) {
    if (purchaseCounts.get(lot.id) !== 1 || net.get(lot.id) !== BigInt(lot.remainingQty)) {
      throw new BackupError('Партия ' + lot.id + ': журнал операций не соответствует остатку или отсутствует приход.')
    }
    assertMovementPath(lot, movements.get(lot.id) ?? [])
  }
  for (const meal of mealPlans) {
    if (meal.status === 'cooked' && (meal.cookServings > 0||meal.directProduct) && consumeCounts.get(meal.id) !== 1) {
      throw new BackupError('Событие ' + meal.id + ': отсутствует единственное фактическое списание.')
    }
  }
}

function cookingSeriesRow(input:unknown,index:number,data:RecipeBackupData):CookingSeriesRecord{
  const path='cookingSeries['+index+']',row=asObject(input,path)
  exactKeys(row,['id','recipeId','recipeRevision','start','weekdays','cookServings','eatServings','snapshot','slot','createdAt','updatedAt','disabledFrom','retainedOccurrences'],path)
  const id=stringField(row.id,path+'.id',true),recipeId=stringField(row.recipeId,path+'.recipeId',true)
  if(!data.recipes.some(recipe=>recipe.id===recipeId))throw new BackupError(path+': рецепт не найден.')
  const days=rowsField(row.weekdays,path+'.weekdays').map((day,i)=>milli(day,path+'.weekdays['+i+']') as Weekday)
  let retainedOccurrences:RetainedCookingOccurrence[]|undefined
  if(row.retainedOccurrences!==undefined)retainedOccurrences=rowsField(row.retainedOccurrences,path+'.retainedOccurrences').map((input,index)=>{
    const ep=path+'.retainedOccurrences['+index+']',e=asObject(input,ep);exactKeys(e,['id','dateAtStop','reason','dependencyIds'],ep)
    if(e.reason!=='past'&&e.reason!=='moved'&&e.reason!=='dependency')throw new BackupError(ep+': неизвестная причина.')
    return {id:stringField(e.id,ep+'.id',true),dateAtStop:localDate(e.dateAtStop,ep+'.dateAtStop'),reason:e.reason,
      ...(e.dependencyIds===undefined?{}:{dependencyIds:rowsField(e.dependencyIds,ep+'.dependencyIds').map((v,i)=>stringField(v,ep+'.dependencyIds['+i+']',true))})}
  })
  const series:CookingSeriesRecord={id,recipeId,start:localDate(row.start,path+'.start'),weekdays:days,
    cookServings:servings(row.cookServings,path+'.cookServings'),eatServings:servings(row.eatServings,path+'.eatServings',true),
    snapshot:snapshot(row.snapshot,data,path+'.snapshot',false),createdAt:isoTimestamp(row.createdAt,path+'.createdAt'),
    updatedAt:isoTimestamp(row.updatedAt,path+'.updatedAt'),...optionalString(row,'slot',path),
    ...(row.recipeRevision===undefined?{}:{recipeRevision:isoTimestamp(row.recipeRevision,path+'.recipeRevision')}),
    ...(row.disabledFrom===undefined?{}:{disabledFrom:localDate(row.disabledFrom,path+'.disabledFrom')}),...(retainedOccurrences===undefined?{}:{retainedOccurrences})}
  try{return validateCookingSeries(series)}catch(e){throw new BackupError(path+': '+(e instanceof Error?e.message:'некорректное повторение.'))}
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
    if(!row||row.recurrence?.seriesId!==rule.id)throw new BackupError('Серия '+rule.id+': сохранённое событие не найдено.')
    if(retained.reason==='dependency'&&retained.dependencyIds!.some(id=>{const child=mealById.get(id);return !child||child.batchId!==row.id||child.cookServings!==0}))
      throw new BackupError('Серия '+rule.id+': доказательство зависимого употребления отсутствует.')
  }
  for(const meal of meals){
    const ref=meal.recurrence
    if(!ref){
      const match=/^([A-Za-z0-9_-]{1,128}):(\d{4}-\d{2}-\d{2})(?![\s\S])/.exec(meal.id)
      if(byId.has(meal.id)||match&&byId.has(match[1]!))throw new BackupError('Событие занимает зарезервированный идентификатор серии.')
      continue
    }
    const rule=byId.get(ref.seriesId)
    if(!rule||meal.recipeId!==rule.recipeId||meal.batchId!==meal.id||meal.cookServings!==rule.cookServings||meal.eatServings!==rule.eatServings||meal.slot!==rule.slot
      ||!matchesCookingOccurrence({...rule,disabledFrom:undefined},ref.originalDate)||!sameSeriesSnapshot(rule.snapshot,meal.snapshot))
      throw new BackupError('Событие '+meal.id+': снимок или связь с серией нарушены.')
    if(rule.disabledFrom!==undefined&&meal.status==='planned'&&!rule.retainedOccurrences!.some(row=>row.id===meal.id))
      throw new BackupError('Событие '+meal.id+': активное событие отсутствует в сохранённых исключениях остановленной серии.')
  }
}

export const planningBackupCodec: BackupCodec<PlanningBackupData> = {
  version: 7,
  async encode(data) {
    const { mealPlans, cookedBatches, stockLots, stockOperations, settings, receiptImports, receiptAliases,cookingSeries, ...base } = data
    return { ...asObject(await recipeBackupCodec.encode(base), 'tables'), mealPlans, cookedBatches, stockLots, stockOperations, settings,
      receiptImports, receiptAliases,cookingSeries }
  },
  decode: input => readPlanningTables(input,7),
}

function readPlanningTables(input: unknown, version:3|4|7): PlanningBackupData {
  const row = asObject(input, 'tables')
  const includesReceipts=version>=4,includesSeries=version===7
  exactKeys(row,includesSeries?ALL_BACKUP_TABLES:includesReceipts?PLANNING_TABLES_V4:PLANNING_TABLES_V3,'tables')
  const { mealPlans: rawMeals, cookedBatches: rawBatches, stockLots: rawStock,
    stockOperations: rawOperations, settings: rawSettings, receiptImports: rawReceiptImports,
    receiptAliases: rawReceiptAliases,cookingSeries:rawSeries, ...base } = row
  const data = recipeBackupCodec.decode(base)
  const mealPlans = rowsField(rawMeals, 'mealPlans').map((x, i) => mealRow(x, i, data,includesSeries))
  requireUnique(mealPlans, x => x.id, 'mealPlans')
  const cookedBatches = rowsField(rawBatches, 'cookedBatches').map((x, i) => batchRow(x, i, data))
  requireUnique(cookedBatches, x => x.id, 'cookedBatches')
  validateMealRelations(mealPlans, cookedBatches)
  const stockLots = rowsField(rawStock, 'stockLots').map((x, i) => stockLot(x, i, data))
  requireUnique(stockLots, x => x.id, 'stockLots')
  const lots = new Map(stockLots.map(x => [x.id, x]))
  for(const meal of mealPlans){
    const d=meal.directProduct;if(!d)continue
    const lot=lots.get(d.lotId)
    if(!lot||lot.productId!==d.productId||lot.unit!==d.unit||d.quantity>lot.initialQty||lot.purchasedOn>meal.date||
      (lot.expiresOn&&lot.expiresOn<meal.date)||(meal.actualDate&&(meal.actualDate<lot.purchasedOn||(lot.expiresOn&&meal.actualDate>lot.expiresOn))))
      throw new BackupError('Событие '+meal.id+': неверная партия или дата употребления.')
  }
  const meals = new Map(mealPlans.map(x => [x.id, x]))
  const stockOperations = rowsField(rawOperations, 'stockOperations').map((x, i) => operationRow(x, i, lots, meals))
  requireUnique(stockOperations, x => x.id, 'stockOperations')
  requireUnique(stockOperations, x => x.idempotencyKey, 'stockOperations.idempotencyKey')
  validateJournal(data, stockLots, mealPlans, stockOperations)
  const settings = rowsField(rawSettings, 'settings').map(settingsRow)
  requireUnique(settings, x => x.id, 'settings')
  const receipts = readReceiptBackup(includesReceipts ? rawReceiptImports : [], includesReceipts ? rawReceiptAliases : [], data.products, lots, stockOperations)
  const cookingSeries=includesSeries?rowsField(rawSeries,'cookingSeries').map((row,index)=>cookingSeriesRow(row,index,data)):[]
  requireUnique(cookingSeries,x=>x.id,'cookingSeries')
  validateCookingSeriesRelations(cookingSeries,mealPlans)
  return { ...data, mealPlans, cookedBatches, stockLots, stockOperations, settings, ...receipts,cookingSeries }
}

export const exportPlanningBackup = (db: Dexie, exportedAt?: string) =>
  exportDatabaseBackup(db, ALL_BACKUP_TABLES, planningBackupCodec, exportedAt)
export interface PlanningBackupPreview {
  sourceVersion: number
  exportedAt: string
  data: PlanningBackupData
}

/** Explicit migrations from historical schemas: old files carry no records for newly introduced tables. */
export function inspectPlanningBackup(text: string): PlanningBackupPreview {
  const { schemaVersion, exportedAt, tables } = readBackupEnvelope(text)
  let data: PlanningBackupData
  if (schemaVersion === 1 || schemaVersion === 2) {
    const base: RecipeBackupData = schemaVersion === 1
      ? { ...catalogueBackupCodec.decode(tables), recipes: [], recipeItems: [] }
      : recipeBackupCodec.decode(tables)
    data = { ...base, mealPlans: [], cookedBatches: [], stockLots: [], stockOperations: [], settings: [], receiptImports: [], receiptAliases: [],cookingSeries:[] }
  } else if (schemaVersion === 3) {
    data = readPlanningTables(tables,3)
  } else if(schemaVersion===4){
    data=readPlanningTables(tables,4)
  } else if (schemaVersion === planningBackupCodec.version) {
    data = planningBackupCodec.decode(tables)
  } else throw new BackupError('Версия резервной копии не поддерживается.')
  return { sourceVersion: schemaVersion, exportedAt, data }
}

export const restorePlanningBackup = (db: Dexie, text: string) =>
  restoreDatabaseBackup(db, ALL_BACKUP_TABLES, planningBackupCodec, text, value => inspectPlanningBackup(value).data)
