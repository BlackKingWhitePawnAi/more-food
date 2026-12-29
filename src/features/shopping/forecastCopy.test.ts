import {describe,expect,it} from 'vitest'
import {forecastNeedBadge,forecastNeedDetails} from './forecastCopy'
describe('plain language forecast labels',()=>{
 it('distinguishes stock, projected purchases and real additional shortage',()=>{
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:0,coveredRequiringProduct:0,unit:'g'})).toEqual({tone:'success',text:'Хватает'})
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:100000,coveredRequiringProduct:0,unit:'g'})).toEqual({tone:'info',text:'Хватает после покупки'})
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:0,coveredRequiringProduct:100000,unit:'g'})).toEqual({tone:'info',text:'Хватает при выборе товара'})
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:100000,coveredRequiringProduct:100000,unit:'g'})).toEqual({tone:'info',text:'Хватает после покупки и выбора товара'})
  expect(forecastNeedBadge({additionalShort:15000,coveredProjected:100000,coveredRequiringProduct:0,unit:'ml'})).toEqual({tone:'info',text:'Докупить: 15 мл'})
 })
})

describe('compact ingredient need details',()=>{
 const row={quantity:5000,coveredActual:5000,coverageUnknownExpiry:0,short:0,coveredProjected:0}
 for(const [unit,label] of [['g','г'],['ml','мл'],['pcs','шт.']] as const){
  it(`omits the duplicated full coverage and zero shortage in ${unit}`,()=>{
   expect(forecastNeedDetails({...row,unit})).toEqual({coverage:undefined,freshness:undefined,shortage:undefined})
   expect(forecastNeedDetails({...row,unit,coverageUnknownExpiry:5000})).toEqual({coverage:undefined,freshness:'Проверьте свежесть: 5 '+label+' без срока',shortage:undefined})
  })
  it(`retains exact partial and fractional deficits in ${unit}`,()=>{
   expect(forecastNeedDetails({...row,unit,coveredActual:2000,short:3000})).toEqual({coverage:'2/5 '+label,freshness:undefined,shortage:'Не хватает сейчас: 3 '+label})
   expect(forecastNeedDetails({...row,unit,coveredActual:4999,short:1})).toEqual({coverage:'4,999/5 '+label,freshness:undefined,shortage:'Не хватает сейчас: 0,001 '+label})
   expect(forecastNeedDetails({...row,unit,coveredActual:0,short:5000}).coverage).toBeUndefined()
   expect(forecastNeedDetails({...row,unit,coveredActual:0,short:5000,coveredProjected:5000})).toEqual({coverage:undefined,freshness:undefined,shortage:'Не хватает сейчас: 5 '+label+' · из ещё не купленного по плану 5 '+label})
  })
 }
})
