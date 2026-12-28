import {describe,it,expect} from 'vitest'
import {parseReceiptJson,RECEIPT_JSON_EXAMPLE} from './json'
import {parseFiscalQr,validFiscalIdentity} from './fiscal'
import {parseReceiptText} from './parser'
const qr='t=20261228T1205&s=1249.90&fn=9999078900001234&i=0015482&fp=1234567890&n=1'
const fiscal=parseFiscalQr(qr)!
const sample=()=>JSON.parse(RECEIPT_JSON_EXAMPLE)
describe('local receipt JSON',()=>{
  it('preserves unknowns and stable line IDs without network or catalogue writes',()=>{
    const data=sample(),receipt=parseReceiptJson(JSON.stringify(data))
    expect(receipt.items[0]).toMatchObject({id:'line-1',quantity:null,unit:null,priceMinor:null,provenance:'json'})
    expect(receipt.id).toBe(parseReceiptJson(JSON.stringify(data,null,4)).id)
  })
  it('requires exact fiscal identity with leading zeros and rejects different QR or summary',()=>{
    const data={...sample(),fiscalQr:qr,date:'2026-12-28',totalMinor:124990,operation:'sale'}
    expect(parseReceiptJson(JSON.stringify(data),fiscal).fiscal).toEqual(fiscal)
    expect(validFiscalIdentity(fiscal)).toBe(true)
    expect(validFiscalIdentity({...fiscal,totalMinor:1.1})).toBe(false)
    expect(()=>parseReceiptJson(JSON.stringify({...data,fiscalQr:qr.replace('0015482','0015483')}),fiscal)).toThrow()
    expect(()=>parseReceiptJson(JSON.stringify({...data,totalMinor:1}),fiscal)).toThrow()
    expect(()=>parseReceiptJson(RECEIPT_JSON_EXAMPLE,fiscal)).toThrow()
    expect(()=>parseReceiptText(qr.replace('0015482','0015483')+'\nВода 1 шт', {fiscal})).toThrow()
    expect(()=>parseReceiptText(qr.replace('1249.90','1249.91')+'\nВода 1 шт', {fiscal})).toThrow()
  })
  it('rejects unsafe extra fields, invalid money/quantity/GTIN and arbitrary structures',()=>{
    for(const change of [{id:'external'}, {quantity:0}, {quantity:.0001}, {priceMinor:2.5}, {gtin14:'1234567890123'}, {unit:'pack'}]){
      const data=sample();Object.assign(data.items[0],change)
      expect(()=>parseReceiptJson(JSON.stringify(data))).toThrow()
    }
    expect(()=>parseReceiptJson('null')).toThrow()
    expect(()=>parseReceiptText('а'.repeat(120001))).toThrow()
  })
})
