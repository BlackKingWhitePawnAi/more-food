import type {Ingredient,Product} from '../../domain/catalogue/types'
import type {BaseUnit} from '../../domain/quantities'
import {calculateProductConsumption} from '../../domain/nutrition/product'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {fmt} from './common'
import styles from './Planning.module.css'

/** Preview the exact same calculation used when freezing the recorded event.
 * An unknown value does not prevent recording the actual amount consumed. */
export function ProductNutritionPreview({product,ingredient,quantity,unit}:{product:Product;ingredient:Ingredient;quantity?:number;unit:BaseUnit}){
  if(!quantity||quantity<=0)return null
  const result=calculateProductConsumption(product,ingredient,quantity,unit)
  if(!result.ok)return null
  const totals=result.value.perServing,unknown=NUTRIENT_KEYS.filter(key=>totals[key].status==='unknown')
  const unavailable=result.value.warnings.some(w=>unknown.includes(w.nutrient)&&w.reason==='conversion-unavailable')
  return <section className={styles.panel} aria-label="КБЖУ выбранного количества">
    <strong>КБЖУ выбранного количества</strong>
    <small>{NUTRIENT_KEYS.map((key,i)=>{const v=totals[key];return ['ккал','Б, г','Ж, г','У, г'][i]+': '+(v.status==='unknown'?'—':(v.estimated?'≈ ':'')+fmt(v.known))}).join(' · ')}</small>
    {unknown.length>0&&<p className={styles.muted}>{unknown.length===4?'КБЖУ неизвестны. Употребление можно записать, но калории и БЖУ не будут показаны как число.':'Часть КБЖУ неизвестна; известные значения будут учтены.'} {unavailable?(unit==='ml'?'Проверьте данные на 100 мл или укажите подтверждённую плотность для перевода из мл в г.':unit==='pcs'?'Для перевода штук в массу нужен подтверждённый вес одной штуки.':'Проверьте базу КБЖУ и подтверждённый коэффициент перевода.'): 'Заполните известные КБЖУ в карточке товара, сверив этикетку.'} Запись сохраняет данные на момент создания.</p>}
  </section>
}
