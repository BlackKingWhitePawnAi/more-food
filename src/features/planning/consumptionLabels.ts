import type {BaseUnit} from '../../domain/catalogue/types'

/** Labels describe the confirmed quantity unit, never inferred ingredients or
 * nutrition basis. Portion-only meals retain the familiar default wording. */
export function consumptionAction(unit?:BaseUnit,unknown:'Съесть'|'Употребить'='Съесть'):string{
 return unit==='ml'?'Выпить':unit===undefined?unknown:'Съесть'
}
export function consumptionPast(unit?:BaseUnit):string{return unit==='ml'?'Выпито':'Съедено'}
