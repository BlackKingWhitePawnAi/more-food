import type {IngredientNetDemand} from '../../domain/forecast'
import {quantityText} from '../planning/common'

/** Don't call a not-yet-purchased amount a real stock balance. */
export function forecastNeedBadge(row:Pick<IngredientNetDemand,'additionalShort'|'coveredProjected'|'unit'>){
 return {tone:row.additionalShort||row.coveredProjected?'info' as const:'success' as const,
  text:row.additionalShort?'Докупить: '+quantityText(row.additionalShort,row.unit):row.coveredProjected?'Хватает после покупки':'Хватает'}
}
