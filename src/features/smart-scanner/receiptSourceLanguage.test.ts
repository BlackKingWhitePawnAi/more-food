import {describe,expect,it,vi} from 'vitest'
import type {ReceiptItem} from '../../domain/receipt/types'
import {receiptTextId,saveAddedReceiptLanguages,type LineLanguageDraft} from './receiptSourceLanguage'
const reference='text:0123456789abcdef'
const line=(id:string,rawText:string):ReceiptItem=>({id,rawName:rawText,rawText,gtin14:null,quantity:null,unit:null,priceMinor:null,lineTotalMinor:null,kind:'item',provenance:'manual'})

describe('receipt original language metadata',()=>{
  it('saves language only for the exact original line actually committed, never skipped or existing rows',async()=>{
    const save=vi.fn<LineLanguageDraft['save']>().mockResolvedValue(true)
    const reviewed=new Map([['one',line('one','Milk')],['two',line('two','Tea')],['three',line('three','Rice')],['four',line('four','Банан')]])
    const drafts=new Map([['one',{text:'Milk',save}],['two',{text:'Tea',save}],['three',{text:'Old source',save}],['four',{text:'Банан',save}]])
    expect(await saveAddedReceiptLanguages(reference,['one','three','four'],reviewed,drafts)).toBe(true)
    expect(save.mock.calls).toEqual([[receiptTextId(reference,'one'),{text:'Milk'}],[receiptTextId(reference,'four'),{text:'Банан'}]])
  })
  it('reports optional metadata storage failure without changing committed receipt text',async()=>{
    const save=vi.fn<LineLanguageDraft['save']>().mockResolvedValue(false),item=line('manual','Молоко')
    const drafts=new Map([['manual',{text:item.rawText,save}]])
    expect(await saveAddedReceiptLanguages(reference,['manual'],new Map([['manual',item]]),drafts)).toBe(false)
    expect(item.rawText).toBe('Молоко')
    expect(receiptTextId(reference,'manual')).toMatch(/^[-A-Za-z0-9_.:]{1,256}$/)
    expect(receiptTextId('fiscal:1234567890123456:1234:1234','manual')).not.toBe(receiptTextId(reference,'manual'))
  })
})
