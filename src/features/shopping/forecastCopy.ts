import type {IngredientNetDemand} from '../../domain/forecast'
import {fmt,quantityText} from '../planning/common'

/** Don't call a projected or SKU-dependent amount a free generic stock balance. */
export function forecastNeedBadge(row:Pick<IngredientNetDemand,'additionalShort'|'coveredProjected'|'coveredRequiringProduct'|'unit'>){
 return {tone:row.additionalShort||row.coveredProjected||row.coveredRequiringProduct?'info' as const:'success' as const,
  text:row.additionalShort?'Докупить: '+quantityText(row.additionalShort,row.unit):row.coveredProjected?(row.coveredRequiringProduct?'Хватает после покупки и выбора товара':'Хватает после покупки'):row.coveredRequiringProduct?'Хватает при выборе товара':'Хватает'}
}

/** Presentation only: amounts are exact domain milli-units, not rounded
 * numbers or total stock. Unknown-expiry evidence is independent of the
 * optional coverage line; future planned purchases remain a real shortage. */
export function forecastNeedDetails(row:Pick<IngredientNetDemand,'quantity'|'coveredActual'|'coverageUnknownExpiry'|'short'|'coveredProjected'|'unit'>){
 return {
  coverage:row.coveredActual>0&&row.coveredActual<row.quantity?fmt(row.coveredActual/1000)+'/'+quantityText(row.quantity,row.unit):undefined,
  freshness:row.coverageUnknownExpiry>0?'Проверьте свежесть: '+quantityText(row.coverageUnknownExpiry,row.unit)+' без срока':undefined,
  shortage:row.short!==0?'Не хватает сейчас: '+quantityText(row.short,row.unit)+(row.coveredProjected>0?' · из ещё не купленного по плану '+quantityText(row.coveredProjected,row.unit):''):undefined,
 }
}
