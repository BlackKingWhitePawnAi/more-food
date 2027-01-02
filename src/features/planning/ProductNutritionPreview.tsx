import {useLocale} from '../../i18n/react'
import {formatNumber} from '../../i18n/translate'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import type {BaseUnit} from '../../domain/quantities'
import {calculateProductConsumption} from '../../domain/nutrition/product'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {Button} from '../../ui/components'
import styles from './Planning.module.css'

/** Preview the exact same calculation used when freezing the recorded event.
 * An unknown value does not prevent recording the actual amount consumed. */
export function ProductNutritionPreview({product,ingredient,quantity,unit,onEdit}:{product:Product;ingredient:Ingredient;quantity?:number;unit:BaseUnit;onEdit?:(trigger:HTMLButtonElement)=>void}){
  const {locale,t}=useLocale()
  if(!quantity||quantity<=0)return null
  const result=calculateProductConsumption(product,ingredient,quantity,unit)
  if(!result.ok)return null
  const totals=result.value.perServing,unknown=NUTRIENT_KEYS.filter(key=>totals[key].status==='unknown')
  const unavailable=result.value.warnings.some(w=>unknown.includes(w.nutrient)&&w.reason==='conversion-unavailable')
  const mismatch=unit==='ml'&&(product.nutrition??ingredient.defaultNutrition)?.basis==='per100g'?t('nutritionPreview.mismatchG'):unit==='g'&&(product.nutrition??ingredient.defaultNutrition)?.basis==='per100ml'?t('nutritionPreview.mismatchMl'):unit==='pcs'?t('nutritionPreview.mismatchPcs'):t('nutritionPreview.mismatchOther')
  return <section className={styles.panel} aria-label={t('scanEat.amountNutrition')}>
    <strong>{t('scanEat.amountNutrition')}</strong>
    <div className={styles.summary}>{NUTRIENT_KEYS.map((key,i)=>{const v=totals[key];return <small key={key}>{t(`meal.total.${key}`)+': '+(v.status==='unknown'?'?':(v.estimated?'≈ ':'')+formatNumber(locale,v.known,{maximumFractionDigits:3})+(i?' '+t('starter.grams'):''))}</small>})}</div>
    {unknown.length>0&&<p className={styles.muted}>{unknown.length===4?t('nutritionPreview.allUnknown'):t('nutritionPreview.partUnknown')} {unavailable?mismatch:t('nutritionPreview.checkLabel')} {t('nutritionPreview.allowUnknown')}</p>}
    {unavailable&&onEdit&&<Button data-testid="planning.productNutritionPreview.correctProduct" variant="tonal" icon="edit" onClick={event=>onEdit(event.currentTarget)}>{t('scanEat.correctProduct')}</Button>}
  </section>
}
