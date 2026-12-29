import type {Ingredient,Product} from '../../domain/catalogue/types'
import type {BaseUnit} from '../../domain/quantities'
import {calculateProductConsumption} from '../../domain/nutrition/product'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {Button} from '../../ui/components'
import {fmt} from './common'
import styles from './Planning.module.css'

/** Preview the exact same calculation used when freezing the recorded event.
 * An unknown value does not prevent recording the actual amount consumed. */
export function ProductNutritionPreview({product,ingredient,quantity,unit,onEdit}:{product:Product;ingredient:Ingredient;quantity?:number;unit:BaseUnit;onEdit?:(trigger:HTMLButtonElement)=>void}){
  if(!quantity||quantity<=0)return null
  const result=calculateProductConsumption(product,ingredient,quantity,unit)
  if(!result.ok)return null
  const totals=result.value.perServing,unknown=NUTRIENT_KEYS.filter(key=>totals[key].status==='unknown')
  const unavailable=result.value.warnings.some(w=>unknown.includes(w.nutrient)&&w.reason==='conversion-unavailable')
  const mismatch=unit==='ml'&&(product.nutrition??ingredient.defaultNutrition)?.basis==='per100g'?'КБЖУ указаны на 100 г, количество — в мл. Проверьте базу КБЖУ или плотность.':unit==='g'&&(product.nutrition??ingredient.defaultNutrition)?.basis==='per100ml'?'КБЖУ указаны на 100 мл, количество — в г. Проверьте базу КБЖУ или плотность.':unit==='pcs'?'Для перевода штук проверьте вес штуки и базу КБЖУ.':'Проверьте базу КБЖУ и коэффициент перевода.'
  return <section className={styles.panel} aria-label="КБЖУ выбранного количества">
    <strong>КБЖУ выбранного количества</strong>
    <div className={styles.summary}>{NUTRIENT_KEYS.map((key,i)=>{const v=totals[key];return <small key={key}>{['ккал','Б','Ж','У'][i]+': '+(v.status==='unknown'?'?':(v.estimated?'≈ ':'')+fmt(v.known)+(i?' г':''))}</small>})}</div>
    {unknown.length>0&&<p className={styles.muted}>{unknown.length===4?'КБЖУ неизвестны.':'Часть КБЖУ неизвестна.'} {unavailable?mismatch:'Проверьте КБЖУ по этикетке.'} Можно записать употребление с неизвестными значениями.</p>}
    {unavailable&&onEdit&&<Button variant="tonal" icon="edit" onClick={event=>onEdit(event.currentTarget)}>Исправить данные товара</Button>}
  </section>
}
