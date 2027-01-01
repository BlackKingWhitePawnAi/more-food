import {createTranslator} from '../../i18n/translate'
import type {AnalyticsMeal} from './index'
import type {Ingredient,Product} from '../catalogue/types'

export interface PopularProduct {id:string;label:string;events:number}
export interface PopularCategory {key:string;label:string;uncategorized:boolean;products:PopularProduct[]}
/** Count confirmed consumption events where a concrete product is present in
 * the frozen snapshot; group by the catalogue's current ingredient category.
 * Generic ingredients are not guessed into a product. */
export function popularProductsByCategory(meals:readonly AnalyticsMeal[],products:readonly Product[],ingredients:readonly Ingredient[],start:string,end:string):PopularCategory[]{
  const productMap=new Map(products.map(p=>[p.id,p])),ingredientMap=new Map(ingredients.map(i=>[i.id,i]))
  const counts=new Map<string,number>()
  for(const meal of meals){
    const date=meal.actualDate??meal.date
    if(meal.status!=='cooked'||meal.eatServings<=0||date<start||date>end)continue
    const ids=new Set(meal.snapshot.items.flatMap(item=>item.productId?[item.productId]:[]))
    if(meal.directProduct)ids.add(meal.directProduct.productId)
    for(const id of ids)counts.set(id,(counts.get(id)??0)+1)
  }
  const groups=new Map<string|undefined,PopularProduct[]>()
  for(const [id,events] of counts){
    const product=productMap.get(id)
    if(!product)continue
    const category=ingredientMap.get(product.ingredientId)?.category?.trim()||undefined
    const items=groups.get(category)??[]
    items.push({id,label:[product.name,product.brand].filter(Boolean).join(' · '),events})
    groups.set(category,items)
  }
  return [...groups].map(([category,items])=>({key:JSON.stringify(category===undefined?['uncategorized']:['category',category]),label:category??createTranslator('ru')('analytics.uncategorized'),uncategorized:category===undefined,products:items.sort((a,b)=>b.events-a.events||a.label.localeCompare(b.label,'ru')||a.id.localeCompare(b.id))})).sort((a,b)=>a.label.localeCompare(b.label,'ru'))
}
