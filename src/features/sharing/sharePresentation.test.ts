import {describe,expect,it} from 'vitest'
import {message} from '../../i18n/message'
import {shareLotLabel,shareTargetTitle,shareUnitLabel} from './sharePresentation'
describe('share draft locale projection',()=>{
 it('re-renders labels from original data without changing quantities or identity',()=>{
  const lot={id:'same-lot',max:3,expiresOn:'2026-12-31',presentation:{kind:'group-batch' as const,title:'Мой обед',date:'2026-12-29'}}
  expect(shareLotLabel(lot,'en')).toContain('Мой обед')
  expect(shareLotLabel(lot,'en')).not.toBe(shareLotLabel(lot,'ru'))
  expect(lot).toEqual({id:'same-lot',max:3,expiresOn:'2026-12-31',presentation:{kind:'group-batch',title:'Мой обед',date:'2026-12-29'}})
  const target={title:'',titleMessage:message('meal.selectedReadyDishes')}
  expect(shareTargetTitle(target,'en')).not.toBe(shareTargetTitle(target,'ru'))
  expect(shareTargetTitle({title:'Мой рецепт'},'en')).toBe('Мой рецепт')
  expect(shareUnitLabel({purchaseMode:'packaged'},'ru')).toBe('уп.')
  expect(shareUnitLabel({purchaseMode:'packaged'},'en')).toBe('pack')
 })
})
