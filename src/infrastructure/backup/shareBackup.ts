import type { ShareTransferRecord, OutgoingSelection } from '../sharing/records'
import { validateShareEnvelope } from '../../domain/sharing/schema'
import type { ShareEnvelopeV1 } from '../../domain/sharing/schema'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import type { CookedBatchRecord, StockLotRecord, StockOperationRecord } from '../planning/types'
import { canonicalJson } from '../sharing/snapshots'
import {type BackupFailureDetails, BackupError, asObject, exactKeys, isoTimestamp, rowsField, stringField, requireUnique } from './format'

const fail = (path: string,details:BackupFailureDetails): never => { throw new BackupError('Передача QR: ' + path,details) }
function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return fail('некорректное количество.',{kind:'shareQuantity'})
  return value
}
function selection(input: unknown, envelope: ShareEnvelopeV1,includesIntents:boolean): OutgoingSelection {
  const row = asObject(input, 'selection')
  if (row.kind !== envelope.kind) return fail('вид снимка не совпадает.',{kind:'shareKind'})
  if (envelope.kind === 'recipe') {
    exactKeys(row, ['kind', 'recipeId',...(includesIntents?['compatibleWithoutEvidence']:[])], 'selection')
    if(row.compatibleWithoutEvidence!==undefined&&(row.compatibleWithoutEvidence!==true||envelope.payload.recipe.ingredientIntents!==undefined))return fail('неверный режим совместимости рецепта.',{kind:'shareCompatibility'})
    return { kind: 'recipe', recipeId: stringField(row.recipeId, 'recipeId', true),...(row.compatibleWithoutEvidence===true?{compatibleWithoutEvidence:true as const}:{}) }
  }
  if (envelope.kind === 'product_stock') {
    exactKeys(row, ['kind', 'productId', 'lots'], 'selection')
    const lots = rowsField(row.lots, 'lots').map(value => {
      const lot = asObject(value, 'lot'); exactKeys(lot, ['lotId', 'units','quantity'], 'lot')
      const lotId=stringField(lot.lotId,'lotId',true)
      if((lot.units===undefined)===(lot.quantity===undefined))return fail('единица передачи неоднозначна.',{kind:'shareUnit'})
      return lot.units===undefined?{lotId,quantity:count(lot.quantity)}:{lotId,units:count(lot.units)}
    })
    requireUnique(lots, row => row.lotId, 'selected lots')
    if (lots.length !== envelope.payload.lots.length || lots.some((lot, i) => {const wire=envelope.payload.lots[i]!;return lot.units!==wire.units||(lot.units===undefined&&lot.quantity!==wire.quantity)})) return fail('количество товара не совпадает.',{kind:'shareProductQuantity'})
    return { kind: 'product_stock', productId: stringField(row.productId, 'productId', true), lots }
  }
  exactKeys(row, ['kind', 'lots'], 'selection')
  const lots = rowsField(row.lots, 'lots').map(value => {
    const lot = asObject(value, 'lot'); exactKeys(lot, ['batchId', 'portions'], 'lot')
    return { batchId: stringField(lot.batchId, 'batchId', true), portions: count(lot.portions) }
  })
  requireUnique(lots, row => row.batchId, 'selected batches')
  if (lots.length !== envelope.payload.lots.length || lots.some((lot, i) => lot.portions !== envelope.payload.lots[i]!.portions)) return fail('количество порций не совпадает.',{kind:'sharePortions'})
  return { kind: 'cooked_batch', lots }
}
function refs(input: unknown, expected: readonly { ref: string }[]): [string, string][] {
  const list: [string, string][] = rowsField(input, 'refs').map(value => {
    if (!Array.isArray(value) || value.length !== 2) return fail('неверная ссылка каталога.',{kind:'shareReference'})
    return [stringField(value[0], 'ref', true), stringField(value[1], 'localId', true)]
  })
  requireUnique(list, row => row[0], 'refs')
  if (list.length !== expected.length || expected.some(row => !list.some(([ref]) => ref === row.ref))) return fail('неполное сопоставление каталога.',{kind:'shareReferenceIncomplete'})
  return list
}
export function readShareTransfers(input: unknown,includesIntents=false): ShareTransferRecord[] {
  const records: ShareTransferRecord[] = rowsField(input, 'shareTransfers').map(value => {
    const row = asObject(value, 'shareTransfer'), id = stringField(row.id, 'transferId', true)
    let envelope: ShareEnvelopeV1
    try { envelope = validateShareEnvelope(row.envelope) } catch { return fail('некорректный снимок.',{kind:'shareSnapshot'}) }
    if (envelope.transferId !== id) return fail('идентификатор не соответствует снимку.',{kind:'shareId'})
    if (row.direction === 'outgoing') {
      exactKeys(row, ['id', 'direction', 'envelope', 'selection', 'status', 'committedAt'], 'outgoing')
      const intent = selection(row.selection, envelope,includesIntents)
      if (row.status !== 'prepared' && row.status !== 'committed') return fail('неизвестный статус.',{kind:'shareStatusUnknown'})
      const committedAt = row.committedAt === undefined ? undefined : isoTimestamp(row.committedAt, 'committedAt')
      if ((row.status === 'committed') !== (committedAt !== undefined) || (envelope.kind === 'recipe' && row.status !== 'committed')) return fail('неверный статус передачи.',{kind:'shareStatusInvalid'})
      return { id, envelope, direction: 'outgoing', selection: intent, status: row.status, ...(committedAt === undefined ? {} : { committedAt }) }
    }
    if (row.direction !== 'incoming') return fail('неизвестное направление.',{kind:'shareDirection'})
    exactKeys(row, ['id', 'direction', 'envelope', 'committedAt', 'resultIds', 'ingredientRefs', 'productRefs'], 'incoming')
    const resultIds = rowsField(row.resultIds, 'resultIds').map(value => stringField(value, 'resultId', true))
    requireUnique(resultIds, id => id, 'resultIds')
    if (resultIds.length !== (envelope.kind === 'recipe' ? 1 : envelope.payload.lots.length)) return fail('неверный результат импорта.',{kind:'shareResult'})
    return { id, envelope, direction: 'incoming', committedAt: isoTimestamp(row.committedAt, 'committedAt'), resultIds,
      ingredientRefs: refs(row.ingredientRefs, envelope.payload.ingredients), productRefs: refs(row.productRefs, envelope.payload.products) }
  })
  requireUnique(records, row => row.id, 'shareTransfers')
  return records
}
/** Validate durable physical effects against their exact wire receipt. The
 * catalogue and editable recipes may legitimately be edited after import;
 * frozen cooked snapshots and lot quantities must retain their provenance. */
export function validateShareEffects(records: readonly ShareTransferRecord[], batches: readonly CookedBatchRecord[], stock: readonly StockLotRecord[], operations: readonly StockOperationRecord[],products:readonly Product[],ingredients:readonly Ingredient[]): Map<string, number> {
  const cookedOut = new Map<string, number>(), expectedStock = new Set<string>(), expectedBatches = new Set<string>(), expectedRecipes = new Set<string>()
  for (const record of records) {
    const envelope = record.envelope
    if (envelope.kind === 'recipe') {
      if(record.direction==='incoming'){const id=record.resultIds[0]!;if(expectedRecipes.has(id))return fail('рецепт повторно связан с передачей.',{kind:'shareRecipeRepeated'});expectedRecipes.add(id)}
      continue
    }
    if (record.direction === 'outgoing' && record.status !== 'committed') continue
    if (envelope.kind === 'product_stock') {
      const key = (record.direction === 'incoming' ? 'share_in:' : 'share_out:') + record.id
      expectedStock.add(key)
      const op = operations.find(row => row.id === key)
      if (!op || op.referenceId !== record.id || op.intent !== key || op.idempotencyKey !== key || op.kind !== key.split(':')[0] || op.occurredAt !== record.committedAt || op.lines.length !== envelope.payload.lots.length) return fail('журнал товара не соответствует передаче.',{kind:'shareJournal'})
      const ids = record.direction === 'incoming' ? record.resultIds : record.selection.kind === 'product_stock' ? record.selection.lots.map(row => row.lotId) : []
      const productId = record.direction === 'incoming' ? new Map(record.productRefs).get(envelope.payload.productRef) : record.selection.kind === 'product_stock' ? record.selection.productId : undefined
      const wireProduct=envelope.payload.products.find(row=>row.ref===envelope.payload.productRef)!,wireIngredient=envelope.payload.ingredients.find(row=>row.ref===wireProduct.ingredientRef)!
      const localProduct=products.find(row=>row.id===productId),localIngredient=ingredients.find(row=>row.id===localProduct?.ingredientId)
      if(!localProduct||!localIngredient||localIngredient.baseUnit!==wireIngredient.baseUnit||record.direction==='incoming'&&new Map(record.ingredientRefs).get(wireIngredient.ref)!==localIngredient.id)return fail('локальная связь товара и ингредиента нарушена.',{kind:'shareLocalLink'})
      for (const [index, wire] of envelope.payload.lots.entries()) {
        const line = op.lines[index]!, lot = stock.find(row => row.id === ids[index])
        if (!lot || line.lotId !== lot.id || lot.productId !== productId || line.productId !== productId || lot.purchasedOn !== wire.purchasedOn||lot.unit!==wireIngredient.baseUnit||lot.expiresOn!==wire.expiresOn||lot.openedOn!==wire.openedOn) return fail('ссылка товарной партии не совпадает.',{kind:'shareLotRef'})
        if (record.direction === 'incoming') {
          if (lot.initialQty !== wire.quantity || line.beforeQty !== 0 || line.afterQty !== wire.quantity || lot.expiresOn !== wire.expiresOn || lot.openedOn !== wire.openedOn) return fail('приход товара не совпадает.',{kind:'shareStockIn'})
        } else if (line.beforeQty - line.afterQty !== wire.quantity) return fail('расход товара не совпадает.',{kind:'shareStockOut'})
      }
    } else if (record.direction === 'outgoing') {
      if (record.selection.kind !== 'cooked_batch') return fail('партии не совпадают.',{kind:'shareBatches'})
      const localIngredients=new Map<string,string>(),localProducts=new Map<string,string>()
      const alias=(map:Map<string,string>,id:string,prefix:string)=>{const existing=map.get(id);if(existing)return existing;const ref=prefix+(map.size+1);map.set(id,ref);return ref}
      for (const [index,row] of record.selection.lots.entries()) {
        const batch=batches.find(batch=>batch.id===row.batchId),wire=envelope.payload.lots[index]!
        if (!batch) return fail('переданная партия отсутствует.',{kind:'shareBatchMissing'})
        const shape=(snap:typeof batch.snapshot|typeof wire.snapshot)=>({title:snap.title,servings:snap.servings,category:snap.category,recipeOrigin:snap.recipeOrigin,perServing:snap.perServing,items:snap.items.map(item=>({normalizedQty:item.normalizedQty,normalizedUnit:item.normalizedUnit,product:'productId' in item?Boolean(item.productId):'productRef' in item&&Boolean(item.productRef)}))})
        if(batch.cookedDate!==wire.cookedDate||canonicalJson(shape(batch.snapshot))!==canonicalJson(shape(wire.snapshot)))return fail('исходный снимок готовой партии не совпадает.',{kind:'shareOriginalSnapshot'})
        for(const [position,item] of batch.snapshot.items.entries()){
          const wireItem=wire.snapshot.items[position]!
          if(wireItem.ingredientRef!==alias(localIngredients,item.ingredientId,'i')||wireItem.productRef!==(item.productId===undefined?undefined:alias(localProducts,item.productId,'p')))return fail('исходные ссылки состава не совпадают.',{kind:'shareOriginalRefs'})
        }
        const next = (cookedOut.get(row.batchId) ?? 0) + row.portions * 1000
        if (!Number.isSafeInteger(next)) return fail('слишком много порций.',{kind:'shareTooManyPortions'})
        cookedOut.set(row.batchId, next)
      }
    } else {
      const ingredientIds = new Map(record.ingredientRefs), productIds = new Map(record.productRefs)
      for (const [index, wire] of envelope.payload.lots.entries()) {
        const batch = batches.find(row => row.id === record.resultIds[index]), snap = wire.snapshot
        if (!batch || expectedBatches.has(batch.id) || batch.sharedFrom !== record.id || batch.mealPlanId !== undefined || batch.recipeId !== batch.id || batch.producedServings !== wire.portions || batch.cookedDate !== wire.cookedDate) return fail('полученная готовая партия не совпадает.',{kind:'shareReceivedBatch'})
        expectedBatches.add(batch.id)
        const localSnap = { title: snap.title, servings: snap.servings, perServing: snap.perServing,...(snap.recipeOrigin===undefined?{}:{recipeOrigin:snap.recipeOrigin}), ...(snap.category === undefined ? {} : { category: snap.category }), items: snap.items.map(item => ({
          ingredientId: ingredientIds.get(item.ingredientRef), ...(item.productRef === undefined ? {} : { productId: productIds.get(item.productRef) }), normalizedQty: item.normalizedQty, normalizedUnit: item.normalizedUnit })) }
        if (canonicalJson(localSnap) !== canonicalJson(batch.snapshot)) return fail('исторический снимок готовой партии повреждён.',{kind:'shareHistoricalSnapshot'})
      }
    }
  }
  if (operations.some(row => (row.kind === 'share_in' || row.kind === 'share_out') && !expectedStock.has(row.id)) || batches.some(row => row.sharedFrom !== undefined && !expectedBatches.has(row.id))) return fail('отсутствует запись передачи.',{kind:'shareRecordMissing'})
  return cookedOut
}
