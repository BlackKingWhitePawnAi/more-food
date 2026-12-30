/** Display-only formatting for numeric chart axes and tooltips. Null/invalid
 * remain a dash rather than a fabricated zero; source calculations stay exact. */
import type {BuiltInLocale} from '../i18n/locale'
import {formatNumber} from '../i18n/translate'
export function formatChartNumber(value:unknown,locale:BuiltInLocale='ru'):string{
  return typeof value==='number'&&Number.isFinite(value)?formatNumber(locale,value,{maximumFractionDigits:2}):'—'
}
