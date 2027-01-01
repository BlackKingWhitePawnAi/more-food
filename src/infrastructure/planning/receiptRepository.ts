import {type DiagnosticTrace} from '../diagnostics/journal'
import {ReceiptRepositoryFailure} from './receiptFailure'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import type { BaseUnit } from '../../domain/catalogue/types'
import { fiscalReceiptId,sameFiscalIdentity,validFiscalIdentity } from '../../domain/receipt/fiscal'
import type { NormalizedReceipt, ReceiptAlias, ReceiptItem } from '../../domain/receipt/types'
import { createReceiptAlias, receiptLineSignature } from '../../domain/receipt/matcher'
import { isLocalDate } from '../../domain/forecast'
import { isExistingStockReceipt } from './operationLabels'
import { planning, type PlanningRepository } from './repository'
import {
  importedPurchasePrefix, isReceiptAliasKey, isReceiptItemId, isReceiptKey, isReceiptMoney, isReceiptText,
  receiptAliasId, receiptImportId, type ReceiptAliasRecord, type ReceiptImportRecord,
} from './receiptRecords'

interface SelectedReceiptLine {
  itemId: string
  productId: string
  /** Fixed thousandths of the selected product's ingredient base unit. */
  quantity: number
  unit: BaseUnit
  alias?: ReceiptAlias
  /** Original line before the user reviews name, amount or price. */
  sourceItem?: ReceiptItem
}

interface ReceiptImportInput {
  receipt: NormalizedReceipt
  purchasedOn: string
  lines: SelectedReceiptLine[]
  /** Complete original receipt, in source order, including skipped and imported rows. */
  sourceItems?: readonly ReceiptItem[]
  acceptPossibleOverlap?: boolean
  acceptUnknownSale?: boolean
}

export class ReceiptRepository {
  constructor(private readonly planning: PlanningRepository) {}

  private get importsTable() { return this.planning.db.table<ReceiptImportRecord,string>('receiptImports') }
  private get aliasesTable() { return this.planning.db.table<ReceiptAliasRecord,string>('receiptAliases') }

  importedLines(receiptId: string): Promise<ReceiptImportRecord[]> {
    return this.importsTable.where('receiptId').equals(receiptId).toArray()
  }

  async aliases(): Promise<ReceiptAlias[]> {
    return (await this.aliasesTable.toArray()).map(({merchantKey,nameKey,packageKey,productId}) => ({merchantKey,nameKey,packageKey,productId}))
  }

  async possibleOverlaps(purchasedOn: string, productIds: readonly string[],receiptId?:string): Promise<string[]> {
    if (!productIds.length || !isLocalDate(purchasedOn)) return []
    const {db,stockTable,operationsTable} = this.planning
    return db.transaction('r', [stockTable,operationsTable,this.importsTable], async () => {
      const lots = await stockTable.where('productId').anyOf([...new Set(productIds)]).filter(lot =>
        lot.purchasedOn === purchasedOn).toArray()
      const sameReceiptLots=new Set(receiptId?(await this.importedLines(receiptId)).map(row=>row.lotId):[])
      const operations = lots.length ? await operationsTable.where('referenceId').anyOf(lots.map(lot => lot.id)).toArray() : []
      const reversed = new Set(operations.filter(operation => operation.kind === 'reversal').map(operation => operation.referenceId))
      const manualLots = new Set(operations.filter(operation => operation.kind === 'purchase' && !isExistingStockReceipt(operation) && !reversed.has(operation.id)).map(operation => operation.referenceId))
      return [...new Set(lots.filter(lot => manualLots.has(lot.id)&&!sameReceiptLots.has(lot.id)).map(lot => lot.productId))]
    })
  }

  async import({receipt,purchasedOn,lines,sourceItems,acceptPossibleOverlap,acceptUnknownSale}: ReceiptImportInput,diagnosticTrace?:DiagnosticTrace): Promise<{added:string[];alreadyImported:string[]}> {return diagnoseMutation('stock','importReceipt',async(_setContext,trace)=>{
    if (receipt.fiscal && (receipt.fiscal.operation !== 'sale' || receipt.fiscal.n !== 1) ||
        receipt.operation !== 'sale' && receipt.operation !== 'unknown') {
      throw new ReceiptRepositoryFailure('repositoryOnlySale','Добавить в покупки можно только чек продажи.')
    }
    if(receipt.operation==='unknown'&&!acceptUnknownSale)throw new ReceiptRepositoryFailure('repositoryConfirmSale','Подтвердите, что это чек продажи, а не возврат или коррекция.')
    if(receipt.fiscal&&(!validFiscalIdentity(receipt.fiscal)||receipt.date!==receipt.fiscal.date||receipt.totalMinor!==receipt.fiscal.totalMinor))throw new ReceiptRepositoryFailure('repositoryFiscalMismatch','Реквизиты чека не совпадают с фискальными данными.')
    if (!isReceiptKey(receipt.id) || receipt.id.startsWith('fiscal:') !== Boolean(receipt.fiscal) ||
        receipt.fiscal && receipt.id !== fiscalReceiptId(receipt.fiscal) || !isLocalDate(purchasedOn)) {
      throw new ReceiptRepositoryFailure('repositoryInvalidDetails','Проверьте реквизиты и дату чека.')
    }
    const items = new Map(receipt.items.map(item => [item.id,item]))
    const originalItems = sourceItems ?? receipt.items
    const originals = new Map(originalItems.map(item => [item.id,item]))
    const selectedIds = new Set(lines.map(line => line.itemId))
    if (!lines.length || selectedIds.size !== lines.length || items.size !== receipt.items.length || originals.size !== originalItems.length) {
      throw new ReceiptRepositoryFailure('repositoryUniqueItems','Выберите уникальные позиции чека для покупки.')
    }
    const selected = lines.map(line => {
      const item = items.get(line.itemId)
      const original = originals.get(line.itemId)
      if (!item || !original || item.kind !== 'item' || !['text','ocr','manual','json'].includes(item.provenance) || !isReceiptText(item.rawName,600) || !isReceiptItemId(item.id) || !isReceiptText(item.rawText,4000) ||
          !isReceiptMoney(item.priceMinor) || !isReceiptMoney(item.lineTotalMinor)) {
        throw new ReceiptRepositoryFailure('repositoryInvalidItems','В выбранных позициях есть строки, которые нельзя добавить в покупки.')
      }
      if (line.sourceItem && line.sourceItem.id !== item.id) throw new ReceiptRepositoryFailure('repositoryLineOrder','Порядок исходных строк чека изменился.')
      const source = (!sourceItems && line.sourceItem) || original
      originals.set(item.id,source)
      const signature = receiptLineSignature(source)
      if (!isReceiptText(signature,1200)) throw new ReceiptRepositoryFailure('repositoryMissingName','В выбранной строке не удалось определить название позиции.')
      return {line,item,signature,id:receiptImportId(receipt.id,item.id)}
    })
    const {db,stockTable,operationsTable,ingredientsTable,productsTable} = this.planning
    return diagnoseTransaction(trace,()=>db.transaction('rw', [this.importsTable,this.aliasesTable,stockTable,operationsTable,ingredientsTable,productsTable], async () => {
      const alreadyImported: string[] = []
      const pending: typeof selected = []
      const existing = new Map((await this.importedLines(receipt.id)).map(row => [row.id,row]))
      for (const recorded of existing.values()) {
        if(recorded.fiscal&&(!receipt.fiscal||!sameFiscalIdentity(recorded.fiscal,receipt.fiscal)))throw new ReceiptRepositoryFailure('repositoryRecordedFiscal','Фискальные реквизиты ранее импортированного чека отличаются. Проверьте исходник.')
        const original = originals.get(recorded.itemId)
        if (!original || receiptLineSignature(original) !== recorded.signature) {
          throw new ReceiptRepositoryFailure('repositoryRecordedLine','В ранее импортированной позиции изменился исходный текст или порядок строк. Проверьте полный чек.')
        }
      }
      for (const entry of selected) {
        if (!existing.has(entry.id)) pending.push(entry)
        else alreadyImported.push(entry.item.id)
      }
      if (!acceptPossibleOverlap && (await this.possibleOverlaps(purchasedOn,pending.map(({line}) => line.productId),receipt.id)).length) {
        throw new ReceiptRepositoryFailure('repositoryManualOverlap','На эту дату уже есть ручная покупка выбранного товара. Проверьте, что это другая покупка.')
      }
      const added: string[] = []
      for (const {line,item,signature,id} of pending) {
        const lotId = await this.planning.purchase({
          key:importedPurchasePrefix + crypto.randomUUID(), productId:line.productId, quantity:line.quantity, unit:line.unit, purchasedOn,
        })
        await this.importsTable.add({id,receiptId:receipt.id,itemId:item.id,signature,lotId,rawText:item.rawText,
          priceMinor:item.priceMinor,lineTotalMinor:item.lineTotalMinor,provenance:item.provenance,...(receipt.fiscal?{fiscal:receipt.fiscal}:{})})
        if (line.alias) {
          const product = await productsTable.get(line.productId)
          const expected = product && createReceiptAlias(item,receipt,product)
          if (!expected || !isReceiptAliasKey(expected) || receiptAliasId(line.alias) !== receiptAliasId(expected) || line.alias.productId !== expected.productId) {
            throw new ReceiptRepositoryFailure('repositoryStaleMatch','Соответствие позиции и товара больше не актуально. Проверьте выбранный товар.')
          }
          await this.aliasesTable.put({...expected,id:receiptAliasId(expected)})
        }
        added.push(item.id)
      }
      return {added,alreadyImported}
    }))
  },diagnosticTrace)}
}

export const receiptRepository = new ReceiptRepository(planning)
