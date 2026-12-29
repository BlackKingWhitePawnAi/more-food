import type {IngredientNetDemand} from '../../domain/forecast'
import {quantityText} from '../planning/common'

/** Don't call a projected or SKU-dependent amount a free generic stock balance. */
export function forecastNeedBadge(row:Pick<IngredientNetDemand,'additionalShort'|'coveredProjected'|'coveredRequiringProduct'|'unit'>){
 return {tone:row.additionalShort||row.coveredProjected||row.coveredRequiringProduct?'info' as const:'success' as const,
  text:row.additionalShort?'Докупить: '+quantityText(row.additionalShort,row.unit):row.coveredProjected?(row.coveredRequiringProduct?'Хватает после покупки и выбора товара':'Хватает после покупки'):row.coveredRequiringProduct?'Хватает при выборе товара':'Хватает'}
}
