import {expect,it} from 'vitest'
import {consumptionAction,consumptionPast} from './consumptionLabels'
it('labels actual millilitres as drink and never guesses an unknown scanner quantity',()=>{
 expect(consumptionAction('ml')).toBe('Выпить')
 expect(consumptionPast('ml')).toBe('Выпито')
 for(const unit of ['g','pcs'] as const){expect(consumptionAction(unit)).toBe('Съесть');expect(consumptionPast(unit)).toBe('Съедено')}
 expect(consumptionAction(undefined,'Употребить')).toBe('Употребить')
 expect(consumptionAction()).toBe('Съесть')
})
