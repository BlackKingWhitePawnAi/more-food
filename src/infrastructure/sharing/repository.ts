import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import type { MoreFoodDatabase } from '../catalogue/repository'
import {isHomeRecipe,isHomeRecipeItem,type RecipeItemRecord,type RecipeRecord} from '../recipes/types'
import type { PlanSnapshot, StockLotRecord, JournalLine } from '../planning/types'
import { directReservations } from '../../domain/forecast'
import { localToday } from '../planning/repository'
import { ShareError,type ShareFailureCode } from '../../domain/sharing/codec'
import { validateShareEnvelope, type ShareEnvelopeV1, type SharedSnapshot } from '../../domain/sharing/schema'
import { canonicalJson, cookedEnvelope, recipeEnvelope, stockEnvelope, freeCookedServings } from './snapshots'
import { matchShareCatalog, ShareMatchConflict, type CatalogueMatch, type ShareMatchChoices } from './matching'
import type { OutgoingSelection, OutgoingTransferRecord, IncomingTransferRecord } from './records'

const fail = (message: string,reason?:ShareFailureCode): never => { throw new ShareError(message,reason?{reason}:undefined) }
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)
function localId(map: Map<string, string>, reference: string): string {
  return map.get(reference) ?? fail('Ссылка QR не разрешена.','unresolvedReference')
}
function localSnapshot(snapshot: SharedSnapshot, match: CatalogueMatch): PlanSnapshot {
  const { items, title, servings, perServing, category,recipeOrigin } = snapshot
  return { title, servings, perServing: structuredClone(perServing),...(recipeOrigin===undefined?{}:{recipeOrigin:structuredClone(recipeOrigin)}), ...(category === undefined ? {} : { category }),
    items: items.map(row => ({ ingredientId: localId(match.ingredientIds, row.ingredientRef),
      ...(row.productRef === undefined ? {} : { productId: localId(match.productIds, row.productRef) }),
      normalizedQty: row.normalizedQty, normalizedUnit: row.normalizedUnit })) }
}
export interface ImportTransferResult { record: IncomingTransferRecord; alreadyImported: boolean }

/** Explicit, local transactions. Scanner/QR UI must call prepare before
 * showing a code; import/commit are only called after the user's action. */
export class ShareRepository {
  constructor(readonly db: MoreFoodDatabase, private readonly clock = () => new Date().toISOString(),
    private readonly today = () => localToday(), private readonly uuid: () => string = () => crypto.randomUUID()) {}
  private get tables() { return [this.db.shareTransfers, this.db.ingredients, this.db.products, this.db.recipes,
    this.db.recipeItems, this.db.cookedBatches, this.db.stockLots, this.db.stockOperations,this.db.mealPlans] }
  async get(id: string) { return this.db.shareTransfers.get(id) }
  private async build(selection: OutgoingSelection, transferId: string, createdAt: string): Promise<ShareEnvelopeV1> {
    const c = { ingredients: await this.db.ingredients.toArray(), products: await this.db.products.toArray() }
    const identity = { transferId, createdAt }
    if (selection.kind === 'recipe') {
      const recipe = await this.db.recipes.get(selection.recipeId)
      if (!recipe) return fail('Рецепт не найден.','recipeMissing')
      if(!isHomeRecipe(recipe))return fail('Ресторанные блюда пока нельзя передавать через QR.','restaurantUnsupported')
      const rows = await this.db.recipeItems.where('recipeId').equals(recipe.id).sortBy('order')
      if(!rows.every(isHomeRecipeItem))return fail('Неподдерживаемый ресторанный состав.','restaurantComposition')
      if(selection.compatibleWithoutEvidence!==undefined&&selection.compatibleWithoutEvidence!==true)return fail('Некорректный режим передачи.','recipeCompatibilityInvalid')
      return recipeEnvelope(identity, { ...recipe, items: rows }, c, selection.compatibleWithoutEvidence===true)
    }
    const meals=await this.db.mealPlans.toArray()
    if (selection.kind === 'cooked_batch') {
      const selected = await Promise.all(selection.lots.map(async row => {
        const batch = await this.db.cookedBatches.get(row.batchId)
        if (!batch) return fail('Готовая партия не найдена.','batchMissing')
        return { batch:{...batch,remainingServings:freeCookedServings(batch,meals)}, portions: row.portions }
      }))
      return cookedEnvelope(identity, selected, c, this.today())
    }
    const selected = await Promise.all(selection.lots.map(async row => {
      const lot = await this.db.stockLots.get(row.lotId)
      if (!lot) return fail('Товарная партия не найдена.','stockMissing')
      if((row.units===undefined)===(row.quantity===undefined))return fail('Укажите точно один вид количества.','quantityKind')
      return row.units===undefined?{lot,quantity:row.quantity}:{lot,units:row.units}
    }))
    const {held}=directReservations(selected.map(row=>row.lot),meals)
    return stockEnvelope(identity, selection.productId, selected.map(row=>({...row,lot:{...row.lot,remainingQty:row.lot.remainingQty-(held.get(row.lot.id)??0)}})), c, this.today())
  }
  async prepare(selection: OutgoingSelection, id = crypto.randomUUID()): Promise<OutgoingTransferRecord> {return diagnoseMutation('sharing','prepare',async(_setContext,trace)=>{
    const intent = structuredClone(selection)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw', this.tables, async () => {
      const prior = await this.db.shareTransfers.get(id)
      if (prior) {
        if (prior.direction !== 'outgoing' || !same(prior.selection, intent)) return fail('Идентификатор передачи уже использован.','transferIdUsed')
        return prior
      }
      const createdAt = this.clock()
      const envelope = await this.build(intent, id, createdAt)
      const record: OutgoingTransferRecord = { id, direction: 'outgoing', envelope, selection: intent,
        status: intent.kind === 'recipe' ? 'committed' : 'prepared', ...(intent.kind === 'recipe' ? { committedAt: createdAt } : {}) }
      await this.db.shareTransfers.add(record)
      return record
    }))
  })}
  async commitOutgoing(id: string): Promise<OutgoingTransferRecord> {return diagnoseMutation('sharing','commitOutgoing',async(_setContext,trace)=>{
    return diagnoseTransaction(trace,()=>this.db.transaction('rw', this.tables, async () => {
      const record = await this.db.shareTransfers.get(id)
      if (!record || record.direction !== 'outgoing') return fail('Передача не найдена.','transferMissing')
      if (record.status === 'committed') return record
      const current = await this.build(record.selection, id, record.envelope.createdAt)
      if (!same(record.envelope, current)) return fail('Данные выбранных партий изменились. Сформируйте новый QR.','lotsChanged')
      const committedAt = this.clock()
      if (record.selection.kind === 'product_stock' && current.kind === 'product_stock') {
        const lines: JournalLine[] = []
        for (const [index, row] of record.selection.lots.entries()) {
          const lot = (await this.db.stockLots.get(row.lotId))!, qty = current.payload.lots[index]!.quantity
          const afterQty = lot.remainingQty - qty
          await this.db.stockLots.update(lot.id, { remainingQty: afterQty })
          lines.push({ lotId: lot.id, productId: lot.productId, unit: lot.unit, beforeQty: lot.remainingQty, afterQty, consumedQty: qty })
        }
        const key = 'share_out:' + id
        await this.db.stockOperations.add({ id: key, kind: 'share_out', occurredAt: committedAt, referenceId: id, idempotencyKey: key, lines, intent: key })
      } else if (record.selection.kind === 'cooked_batch' && current.kind === 'cooked_batch') {
        for (const row of record.selection.lots) {
          const batch = (await this.db.cookedBatches.get(row.batchId))!
          const remainingServings = (Math.round(batch.remainingServings * 1000) - row.portions * 1000) / 1000
          await this.db.cookedBatches.update(batch.id, { remainingServings })
        }
      } else return fail('Вид передачи не совпадает.','kindMismatch')
      const next: OutgoingTransferRecord = { ...record, status: 'committed', committedAt }
      await this.db.shareTransfers.put(next)
      return next
    }))
  })}
  async previewIncoming(input:unknown,choices:ShareMatchChoices={}):Promise<{status:'ready'|'alreadyImported'|'own'|'idConflict'}|{status:'catalogConflict';conflict:ShareMatchConflict}>{
    const envelope=validateShareEnvelope(input)
    return this.db.transaction('r',[this.db.shareTransfers,this.db.ingredients,this.db.products],async()=>{
      const prior=await this.db.shareTransfers.get(envelope.transferId)
      if(prior)return {status:prior.direction==='outgoing'?'own':same(prior.envelope,envelope)?'alreadyImported':'idConflict'}
      try{matchShareCatalog(envelope.payload,await this.db.ingredients.toArray(),await this.db.products.toArray(),this.clock(),choices,this.uuid)}
      catch(error){if(error instanceof ShareMatchConflict)return {status:'catalogConflict',conflict:error};throw error}
      return {status:'ready'}
    })
  }
  async import(input: unknown, choices: ShareMatchChoices = {}): Promise<ImportTransferResult> {return diagnoseMutation('sharing','import',async(_setContext,trace)=>{
    const envelope = validateShareEnvelope(input)
    return diagnoseTransaction(trace,()=>this.db.transaction('rw', this.tables, async () => {
      const id = envelope.transferId, prior = await this.db.shareTransfers.get(id)
      if (prior) {
        if (prior.direction === 'outgoing') return fail('Нельзя импортировать собственный QR.','selfImport')
        if (!same(prior.envelope, envelope)) return fail('Идентификатор QR уже использован с другими данными.','usedOtherData')
        return { record: prior, alreadyImported: true }
      }
      const committedAt = this.clock()
      const match = matchShareCatalog(envelope.payload, await this.db.ingredients.toArray(), await this.db.products.toArray(), committedAt, choices, this.uuid)
      await this.db.ingredients.bulkAdd(match.newIngredients)
      await this.db.products.bulkAdd(match.newProducts)
      const resultIds: string[] = []
      if (envelope.kind === 'recipe') {
        const { items,title,servings,instructions,cookedYield,category,recipeOrigin,ingredientIntents } = envelope.payload.recipe
        const recipeId = this.uuid()
        const recipe: RecipeRecord = { id: recipeId, title, servings, createdAt: committedAt, updatedAt: committedAt,
          ...(recipeOrigin===undefined?{}:{recipeOrigin:structuredClone(recipeOrigin)}),
          ...(instructions === undefined ? {} : { instructions }), ...(cookedYield === undefined ? {} : { cookedYield }), ...(category === undefined ? {} : { category }) }
        const rows: RecipeItemRecord[] = items.map(({ ingredientRef, productRef, packageBasis, ...fields }, order) => ({
          ...fields, id: this.uuid(), recipeId, order, ingredientId: localId(match.ingredientIds, ingredientRef),
          ...(productRef === undefined ? {} : { productId: localId(match.productIds, productRef) }),
          ...(packageBasis === undefined ? {} : { packageBasis: { productId: localId(match.productIds, packageBasis.productRef), quantity: packageBasis.quantity } })
        }))
        if(ingredientIntents!==undefined)recipe.ingredientIntents=ingredientIntents.map(({itemIndex,...fields})=>{
          const row=rows[itemIndex]!
          return {...structuredClone(fields),id:row.id,ingredientId:row.ingredientId,...(row.productId?{productId:row.productId}:{}),status:'resolved'}
        })
        await this.db.recipes.add(recipe); await this.db.recipeItems.bulkAdd(rows); resultIds.push(recipeId)
      } else if (envelope.kind === 'product_stock') {
        const productRef = envelope.payload.productRef, productId = localId(match.productIds, productRef)
        const product = (await this.db.products.get(productId))!, ingredient = (await this.db.ingredients.get(product.ingredientId))!
        const lines: JournalLine[] = []
        for (const row of envelope.payload.lots) {
          if (row.purchasedOn > this.today() || (row.openedOn && row.openedOn > this.today())) return fail('Дата партии ещё не наступила.','lotFuture')
          const lot: StockLotRecord = { id: this.uuid(), productId, unit: ingredient.baseUnit, initialQty: row.quantity, remainingQty: row.quantity,
            purchasedOn: row.purchasedOn, ...(row.expiresOn === undefined ? {} : { expiresOn: row.expiresOn }),
            ...(row.openedOn === undefined ? {} : { openedOn: row.openedOn }), state: 'active' }
          await this.db.stockLots.add(lot); resultIds.push(lot.id)
          lines.push({ lotId: lot.id, productId, unit: lot.unit, beforeQty: 0, afterQty: row.quantity, consumedQty: 0 })
        }
        const key = 'share_in:' + id
        await this.db.stockOperations.add({ id: key, kind: 'share_in', occurredAt: committedAt, referenceId: id, idempotencyKey: key, lines, intent: key })
      } else {
        for (const row of envelope.payload.lots) {
          if (row.cookedDate > this.today()) return fail('Дата приготовления ещё не наступила.','cookingFuture')
          const batchId = this.uuid()
          if(await this.db.recipes.get(batchId)||await this.db.mealPlans.get(batchId))return fail('Конфликт локального идентификатора партии.','lotIdConflict')
          await this.db.cookedBatches.add({ id: batchId, recipeId: batchId, sharedFrom: id, snapshot: localSnapshot(row.snapshot, match),
            producedServings: row.portions, remainingServings: row.portions, cookedDate: row.cookedDate, ...(row.expiresOn === undefined ? {} : { expiresOn: row.expiresOn }) })
          resultIds.push(batchId)
        }
      }
      const record: IncomingTransferRecord = { id, direction: 'incoming', envelope, resultIds, committedAt, ingredientRefs: [...match.ingredientIds], productRefs: [...match.productIds] }
      await this.db.shareTransfers.add(record)
      return { record, alreadyImported: false }
    }))
  })}
}
