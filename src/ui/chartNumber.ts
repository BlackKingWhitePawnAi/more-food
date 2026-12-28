/** Display-only formatting for numeric chart axes and tooltips. Null/invalid
 * remain a dash rather than a fabricated zero; source calculations stay exact. */
const localeNumber=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
export function formatChartNumber(value:unknown):string{
  return typeof value==='number'&&Number.isFinite(value)?localeNumber.format(value):'—'
}
