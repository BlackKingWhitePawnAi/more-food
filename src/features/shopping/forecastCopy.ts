import type {IngredientNetDemand} from '../../domain/forecast'
import {createTranslator,formatNumber} from '../../i18n/translate'
import type {BuiltInLocale} from '../../i18n/locale'

function display(locale:BuiltInLocale){
 const t=createTranslator(locale),fmt=(value:number)=>formatNumber(locale,value,{maximumFractionDigits:3})
 const quantityText=(qty:number,unit:string)=>t('shopping.quantity',{quantity:fmt(qty/1000),unit:unit==='g'?t('common.unit.g'):unit==='ml'?t('common.unit.ml'):unit==='pcs'?t('common.unit.pcs'):unit})
 return {t,fmt,quantityText}
}

/** Don't call a projected or SKU-dependent amount a free generic stock balance. */
export function forecastNeedBadge(row:Pick<IngredientNetDemand,'additionalShort'|'coveredProjected'|'coveredRequiringProduct'|'unit'>,locale:BuiltInLocale='ru'){
 const {t,quantityText}=display(locale)
 return {tone:row.additionalShort||row.coveredProjected||row.coveredRequiringProduct?'info' as const:'success' as const,
  text:row.additionalShort?t('shopping.needBuy',{quantity:quantityText(row.additionalShort,row.unit)}):row.coveredProjected?t(row.coveredRequiringProduct?'shopping.coveredPurchaseProduct':'shopping.coveredPurchase'):t(row.coveredRequiringProduct?'shopping.coveredProduct':'shopping.covered')}
}

/** Presentation only: amounts are exact domain milli-units, not rounded
 * numbers or total stock. Unknown-expiry evidence is independent of the
 * optional coverage line; future planned purchases remain a real shortage. */
export function forecastNeedDetails(row:Pick<IngredientNetDemand,'quantity'|'coveredActual'|'coverageUnknownExpiry'|'short'|'coveredProjected'|'unit'>,locale:BuiltInLocale='ru'){
 const {t,fmt,quantityText}=display(locale)
 return {
  coverage:row.coveredActual>0&&row.coveredActual<row.quantity?fmt(row.coveredActual/1000)+'/'+quantityText(row.quantity,row.unit):undefined,
  freshness:row.coverageUnknownExpiry>0?t('shopping.checkFreshness',{quantity:quantityText(row.coverageUnknownExpiry,row.unit)}):undefined,
  shortage:row.short!==0?(row.coveredProjected>0?t('shopping.shortProjected',{quantity:quantityText(row.short,row.unit),projected:quantityText(row.coveredProjected,row.unit)}):t('shopping.shortNow',{quantity:quantityText(row.short,row.unit)})):undefined,
 }
}
