import { describe, expect, it } from 'vitest'
import { classifyBarcodes } from './classification'

const retail = { format:'EAN13', text:'4006381333931' }
const gs1 = { format:'DataMatrix', text:'010400638133393121SYNTHETIC', symbologyIdentifier:']d2' }
const receipt = { format:'QRCode', text:'t=20261228T1205&s=1249.90&fn=9999078900001234&i=015482&fp=1234567890&n=1' }

describe('scanner classification', () => {
  it('deduplicates retail and GS1 while retaining the independently valid receipt', () => {
    const { results, unsupported } = classifyBarcodes([retail, gs1, receipt, receipt], true)
    expect(results).toEqual([
      { kind:'product', gtin:'04006381333931' },
      { kind:'receipt', fiscal:expect.objectContaining({ i:'015482', totalMinor:124990, operation:'sale' }) },
    ])
    expect(unsupported).toBe(false)
    expect(JSON.stringify(results)).not.toContain('SYNTHETIC')
  })

  it('does not accept URLs, payment codes, bad check digits or invalid decoder detections', () => {
    const { results, unsupported } = classifyBarcodes([
      { format:'QRCode', text:'https://qr.nspk.ru/example' },
      { ...retail, text:'4006381333932' },
      { ...receipt, isValid:false },
      { format:'DataMatrix', text:'0104006381333931', symbologyIdentifier:']d1' },
    ], true)
    expect(results).toEqual([])
    expect(unsupported).toBe(true)
  })

  it('does not accept a fiscal QR in a legacy product-only scanner', () => {
    expect(classifyBarcodes([receipt], false).results).toEqual([])
  })
})

it('rejects contradictory data for the same fiscal identity instead of silently choosing the last QR',()=>{
  const conflicting={...receipt,text:receipt.text.replace('n=1','n=2')}
  const changedSum={...receipt,text:receipt.text.replace('1249.90','1.00')}
  expect(classifyBarcodes([receipt,conflicting,receipt],true)).toEqual({results:[],unsupported:true})
  expect(classifyBarcodes([receipt,changedSum,retail],true)).toEqual({results:[{kind:'product',gtin:'04006381333931'}],unsupported:true})
})
it('prioritizes MoreFood namespace even if malformed or unsupported; product and receipts stay independent',()=>{
  const sharing=[{format:'QRCode',text:'MF1:J:bad'},{format:'QRCode',text:'MF2:t=20261228T1205&s=123'}]
  expect(classifyBarcodes([...sharing,receipt,retail,sharing[0]!],true).results).toMatchObject([
    {kind:'share',text:sharing[0]!.text},{kind:'share',text:sharing[1]!.text},{kind:'receipt'},{kind:'product'}
  ])
  expect(classifyBarcodes(sharing,false).results).toEqual([])
})

it('reports a damaged symbol as evidence only during explicit food capture',()=>{
 const damaged=[{format:'QRCode',text:'',isValid:false}]
 expect(classifyBarcodes(damaged,true,true)).toEqual({results:[],unsupported:true})
 expect(classifyBarcodes(damaged,true)).toEqual({results:[],unsupported:false})
})
