import {ReceiptInputFailure} from './failure'
import {normalizeGTIN} from '../catalogue/validation'
import {fiscalReceiptId,parseFiscalQr,sameFiscalIdentity,validReceiptDate,type FiscalIdentity} from './fiscal'
import {receiptFingerprint,receiptLineId} from './parser'
import type {NormalizedReceipt,ReceiptItem,ReceiptUnit} from './types'
export const MAX_RECEIPT_JSON_BYTES=2*1024*1024
const operations=['sale','sale-return','expense','expense-return','correction','correction-return','unknown'] as const
const units=['g','kg','ml','l','pcs'] as const
function fail(path:string):never{throw new ReceiptInputFailure(path==='структура'?'jsonInvalidStructure':'jsonPath','Проверьте JSON чека: '+path+'.',path)}
function exact(value:unknown,keys:readonly string[],path:string):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))fail(path)
  const record=value as Record<string,unknown>
  if(Object.keys(record).length!==keys.length||!keys.every(key=>Object.hasOwn(record,key)))fail(path)
  return record
}
function text(value:unknown,max:number,path:string,nullable=false):string|null{
  if(value===null&&nullable)return null
  if(typeof value!=='string'||!value.trim()||value.length>max||Array.from(value).some(c=>c.charCodeAt(0)<32&&!['\n','\r','\t'].includes(c)))fail(path)
  return value.trim()
}
function minor(value:unknown,path:string):number|null{
  if(value===null)return null
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)fail(path)
  return value
}
export function parseReceiptJson(raw:string,selectedFiscal?:FiscalIdentity):NormalizedReceipt{
  if(new TextEncoder().encode(raw).byteLength>MAX_RECEIPT_JSON_BYTES)throw new ReceiptInputFailure('jsonTooLarge','JSON чека больше 2 МиБ.')
  let input:unknown
  try{input=JSON.parse(raw.replace(/^\uFEFF/,''))}catch{throw new ReceiptInputFailure('jsonMalformed','Некорректный JSON чека.')}
  const root=exact(input,['schemaVersion','fiscalQr','operation','merchant','inn','date','totalMinor','items'],'структура')
  if(root.schemaVersion!==1)fail('schemaVersion')
  let fiscal=selectedFiscal??null
  if(root.fiscalQr!==null){
    if(typeof root.fiscalQr!=='string')fail('fiscalQr')
    const candidate=parseFiscalQr(root.fiscalQr)
    if(!candidate||fiscal&&!sameFiscalIdentity(fiscal,candidate))throw new ReceiptInputFailure('jsonWrongFiscal','JSON относится к другим или неверным фискальным реквизитам.')
    fiscal=candidate
  }
  if(!operations.some(operation=>operation===root.operation))fail('operation')
  const operation=root.operation as NormalizedReceipt['operation']
  const date=text(root.date,10,'date',true),totalMinor=minor(root.totalMinor,'totalMinor')
  if(date&&!validReceiptDate(date))fail('date')
  if(selectedFiscal&&root.fiscalQr===null&&(date!==selectedFiscal.date||totalMinor!==selectedFiscal.totalMinor))throw new ReceiptInputFailure('jsonNeedFiscal','Для выбранного QR JSON должен содержать совпадающие реквизиты либо дату и итог чека.')
  if(fiscal&&(date!==null&&date!==fiscal.date||totalMinor!==null&&totalMinor!==fiscal.totalMinor||operation!=='unknown'&&operation!==fiscal.operation))throw new ReceiptInputFailure('jsonSummaryMismatch','Дата, сумма или вид расчёта JSON не совпадают с QR.')
  const inn=text(root.inn,12,'inn',true)
  if(inn&&!/^\d{10}$|^\d{12}$/.test(inn))fail('inn')
  const merchant=text(root.merchant,400,'merchant',true)
  if(!Array.isArray(root.items)||root.items.length<1||root.items.length>300)fail('items (1–300)')
  const items=root.items.map((value,index):ReceiptItem=>{
    const path='items['+index+']',row=exact(value,['rawName','rawText','gtin14','quantity','unit','priceMinor','lineTotalMinor','kind'],path)
    const quantity=row.quantity
    if(quantity!==null&&(typeof quantity!=='number'||quantity<=0||!Number.isSafeInteger(Math.round(quantity*1000))||Math.round(quantity*1000)/1000!==quantity))fail(path+'.quantity')
    if(row.unit!==null&&!units.some(unit=>unit===row.unit))fail(path+'.unit')
    let gtin14:string|null=null
    if(row.gtin14!==null){if(typeof row.gtin14!=='string')fail(path+'.gtin14');try{gtin14=normalizeGTIN(row.gtin14)}catch{fail(path+'.gtin14')}}
    if(row.kind!=='item'&&row.kind!=='excluded')fail(path+'.kind')
    return {id:receiptLineId(index),rawName:text(row.rawName,600,path+'.rawName')!,rawText:text(row.rawText,4000,path+'.rawText')!,
      gtin14,quantity:quantity as number|null,unit:row.unit as ReceiptUnit|null,priceMinor:minor(row.priceMinor,path+'.priceMinor'),lineTotalMinor:minor(row.lineTotalMinor,path+'.lineTotalMinor'),kind:row.kind,provenance:'json'}
  })
  // Canonical normalized input gives the same local identity across JSON formatting.
  const identity=JSON.stringify({operation,merchant,inn,date,totalMinor,items:items.map(({id,provenance,...row})=>{void id;void provenance;return row})})
  return {id:fiscal?fiscalReceiptId(fiscal):receiptFingerprint(identity),fiscal,operation:fiscal?.operation??operation,merchant,inn,
    date:fiscal?.date??date,totalMinor:fiscal?.totalMinor??totalMinor,items,provenance:'json',
    warnings:[...(!fiscal?['Без фискального QR сравнение повторов приблизительное.']:[]),...(items.some(item=>item.quantity===null||item.unit===null)?['Количество или единица неизвестны; проверьте строки.']:[])]}
}
export const RECEIPT_JSON_EXAMPLE=JSON.stringify({schemaVersion:1,fiscalQr:null,operation:'unknown',merchant:null,inn:null,date:null,totalMinor:null,
  items:[{rawName:'Название позиции',rawText:'Исходная строка',gtin14:null,quantity:null,unit:null,priceMinor:null,lineTotalMinor:null,kind:'item'}]},null,2)
