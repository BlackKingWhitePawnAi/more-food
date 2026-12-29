import {describe,expect,it} from 'vitest'
import {forecastNeedBadge} from './forecastCopy'
describe('plain language forecast labels',()=>{
 it('distinguishes stock, projected purchases and real additional shortage',()=>{
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:0,unit:'g'})).toEqual({tone:'success',text:'Хватает'})
  expect(forecastNeedBadge({additionalShort:0,coveredProjected:100000,unit:'g'})).toEqual({tone:'info',text:'Хватает после покупки'})
  expect(forecastNeedBadge({additionalShort:15000,coveredProjected:100000,unit:'ml'})).toEqual({tone:'info',text:'Докупить: 15 мл'})
 })
})
