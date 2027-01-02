import {describe,expect,it} from 'vitest'
import {isDirectStockConsumption,isExistingStockReceipt,operationLabel,operationLabelCode} from './operationLabels'
import {createTranslator} from '../../i18n/translate'
import type {StockOperationRecord} from './types'

const receipt:StockOperationRecord={id:'purchase:home',kind:'purchase',idempotencyKey:'home',referenceId:'purchase:home',occurredAt:'2026-12-27T12:00:00.000Z',note:'Запас дома',intent:JSON.stringify(['existing-stock','p',600_000,'g','2026-12-27',null]),lines:[{lotId:'purchase:home',productId:'p',unit:'g',beforeQty:0,afterQty:600_000,consumedQty:0}]}
const direct:StockOperationRecord={...receipt,id:'eat-stock:meal',idempotencyKey:'eat-stock:meal',intent:'eat-stock:meal',referenceId:'meal',kind:'consume',lines:[{...receipt.lines[0]!,beforeQty:600_000,afterQty:400_000,consumedQty:200_000}]}
describe('truthful ledger display',()=>{
  it('labels canonical existing-stock receipt, not purchase notes or unrelated keys',()=>{
    expect(isExistingStockReceipt(receipt)).toBe(true)
    expect(operationLabel(receipt)).toBe('Запас дома')
    expect(operationLabelCode(receipt)).toBe('home')
    for(const op of [{...receipt,intent:'invalid'},{...receipt,intent:JSON.stringify(['purchase','p',600_000,'g','2026-12-27',null])},{...receipt,id:'purchase:other'},{...receipt,intent:JSON.stringify(['existing-stock','other',600_000,'g','2026-12-27',null])}]){
      expect(isExistingStockReceipt(op)).toBe(false);expect(operationLabel(op)).toBe('Покупка')
    }
  })
  it('labels exact direct consume but preserves old cooking, correction, discard and reversal',()=>{
    expect(isDirectStockConsumption(direct)).toBe(true)
    expect(operationLabel(direct)).toBe('Употребление')
    expect(createTranslator('ru')(`shopping.operation.${operationLabelCode(direct)}`)).toBe('Приём пищи')
    expect(createTranslator('en')(`shopping.operation.${operationLabelCode(direct)}`)).toBe('Meal')
    expect(operationLabelCode(direct)).toBe('eating')
    expect(operationLabel({...direct,intent:'cook:meal',id:'cook:meal',idempotencyKey:'cook:meal'})).toBe('Списание приготовления')
    expect(operationLabel({...direct,referenceId:'other'})).toBe('Списание приготовления')
    expect(operationLabel({...direct,kind:'adjust'})).toBe('Коррекция')
    expect(createTranslator('ru')(`shopping.operation.${operationLabelCode({...direct,kind:'adjust'})}`)).toBe('Изменение остатка')
    expect(createTranslator('en')(`shopping.operation.${operationLabelCode({...direct,kind:'adjust'})}`)).toBe('Stock adjustment')
    expect(operationLabel({...direct,kind:'discard'})).toBe('Списание партии')
    expect(operationLabel({...direct,kind:'reversal'})).toBe('Отмена')
  })
})
