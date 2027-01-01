import {fiscalReceiptId,sameFiscalIdentity,validFiscalIdentity,type FiscalIdentity} from '../../domain/receipt/fiscal'
import type { Product } from '../../domain/catalogue/types'
import type { StockLotRecord, StockOperationRecord } from '../planning/types'
import {
  importedLotPrefix, isReceiptAliasKey, isReceiptItemId, isReceiptKey, isReceiptMoney, isReceiptText,
  receiptAliasId, receiptImportId, type ReceiptAliasRecord, type ReceiptImportRecord,
} from '../planning/receiptRecords'
import { asObject, BackupError, exactKeys, requireUnique, rowsField, stringField } from './format'

function boundedText(value: unknown, path: string, max: number): string {
  if (!isReceiptText(value,max)) throw new BackupError(path + ': некорректная длина текстового поля чека.',{kind:'receiptTextLength',path:path})
  return value
}

function receiptRow(input: unknown, index: number): ReceiptImportRecord {
  const path = `receiptImports[${index}]`
  const row = asObject(input,path)
  exactKeys(row,['id','receiptId','itemId','signature','lotId','rawText','priceMinor','lineTotalMinor','provenance','fiscal'],path)
  const id = stringField(row.id,path + '.id',true)
  const receiptId = stringField(row.receiptId,path + '.receiptId',true)
  const itemId = stringField(row.itemId,path + '.itemId',true)
  const lotId = stringField(row.lotId,path + '.lotId',true)
  if (!isReceiptKey(receiptId) || !isReceiptItemId(itemId) || id !== receiptImportId(receiptId,itemId) ||
      !lotId.startsWith(importedLotPrefix) || !isReceiptMoney(row.priceMinor) || !isReceiptMoney(row.lineTotalMinor)) {
    throw new BackupError(path + ': некорректная запись импорта чека.',{kind:'receiptImportInvalid',path:path})
  }
  const provenance=row.provenance
  if(provenance!==undefined&&provenance!=='text'&&provenance!=='ocr'&&provenance!=='manual'&&provenance!=='json')throw new BackupError(path+': неизвестный источник строки чека.',{kind:'receiptSourceUnknown',path:path})
  let fiscal:FiscalIdentity|undefined
  if(row.fiscal!==undefined){
    const evidence=asObject(row.fiscal,path+'.fiscal')
    exactKeys(evidence,['fn','i','fp','n','operation','date','timestamp','totalMinor'],path+'.fiscal')
    fiscal=evidence as unknown as FiscalIdentity
    if(!validFiscalIdentity(fiscal)||fiscal.operation!=='sale'||fiscalReceiptId(fiscal)!==receiptId)throw new BackupError(path+': некорректные фискальные данные импорта.',{kind:'receiptFiscalInvalid',path:path})
  }
  return {id,receiptId,itemId,lotId,signature:boundedText(row.signature,path + '.signature',1200),rawText:boundedText(row.rawText,path + '.rawText',4000),
    priceMinor:row.priceMinor,lineTotalMinor:row.lineTotalMinor,...(provenance===undefined?{}:{provenance}),...(fiscal?{fiscal}:{})}
}

function aliasRow(input: unknown, index: number, products: ReadonlySet<string>): ReceiptAliasRecord {
  const path = `receiptAliases[${index}]`
  const row = asObject(input,path)
  exactKeys(row,['id','merchantKey','nameKey','packageKey','productId'],path)
  const alias = {id:stringField(row.id,path + '.id',true),merchantKey:boundedText(row.merchantKey,path + '.merchantKey',400),
    nameKey:boundedText(row.nameKey,path + '.nameKey',600),packageKey:boundedText(row.packageKey,path + '.packageKey',120),
    productId:stringField(row.productId,path + '.productId',true)}
  if (!isReceiptAliasKey(alias) || alias.id !== receiptAliasId(alias) || !products.has(alias.productId)) {
    throw new BackupError(path + ': алиас чека не соответствует каталогу.',{kind:'receiptAliasMismatch',path:path})
  }
  return alias
}

export function readReceiptBackup(
  rawImports: unknown, rawAliases: unknown, products: Product[], lots: ReadonlyMap<string,StockLotRecord>, operations: StockOperationRecord[],
) {
  const receiptImports = rowsField(rawImports,'receiptImports').map(receiptRow)
  const productIds = new Set(products.map(product => product.id))
  const receiptAliases = rowsField(rawAliases,'receiptAliases').map((row,index) => aliasRow(row,index,productIds))
  requireUnique(receiptImports,row => row.id,'receiptImports')
  requireUnique(receiptImports,row => row.lotId,'receiptImports.lotId')
  requireUnique(receiptAliases,row => row.id,'receiptAliases')
  const fiscalEvidence=new Map<string,FiscalIdentity>()
  for(const row of receiptImports)if(row.fiscal){
    const prior=fiscalEvidence.get(row.receiptId)
    if(prior&&!sameFiscalIdentity(prior,row.fiscal))throw new BackupError('Фискальные реквизиты строк одного чека противоречат друг другу.',{kind:'receiptFiscalConflict'})
    fiscalEvidence.set(row.receiptId,row.fiscal)
  }
  const importedLots = new Set(receiptImports.map(row => row.lotId))
  const importedOperations = new Map(operations.filter(operation => operation.kind === 'purchase' &&
    operation.id.startsWith(importedLotPrefix)).map(operation => [operation.id,operation]))
  for (const {lotId} of receiptImports) {
    const lot = lots.get(lotId), operation = importedOperations.get(lotId)
    if (!lot || !operation || operation.referenceId !== lotId || `purchase:${operation.idempotencyKey}` !== lotId || operation.note !== undefined ||
        operation.intent !== JSON.stringify(['purchase',lot.productId,lot.initialQty,lot.unit,lot.purchasedOn,lot.expiresOn??null])) {
      throw new BackupError('Импорт чека ссылается на недействительную покупку.',{kind:'receiptPurchaseInvalid'})
    }
  }
  if ([...lots.keys()].some(id => id.startsWith(importedLotPrefix) && !importedLots.has(id))) {
    throw new BackupError('В резервной копии отсутствуют записи журнала импорта чека.',{kind:'receiptJournalMissing'})
  }
  return {receiptImports,receiptAliases}
}
