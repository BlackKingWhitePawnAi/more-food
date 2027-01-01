import {expect,it} from 'vitest'
import {popularProductsByCategory} from './popularity'
import type {AnalyticsMeal} from './index'
import type {Product,Ingredient} from '../catalogue/types'
const zero={known:0,status:'complete' as const,knownItems:1,missingItems:0,estimated:false}
const product=(id:string,ingredientId:string):Product=>({id,ingredientId,name:id,purchaseMode:'packaged',packageUnit:'g',packageQty:1000,source:'manual',updatedAt:'2026-01-01'})
const ingredient=(id:string,category?:string):Ingredient=>({id,name:id,nameNormalized:id,aliases:[],category,baseUnit:'g',source:'manual'})
function meal(id:string,date:string,products:string[],status:'planned'|'cooked'|'skipped'='cooked'):AnalyticsMeal{
  return {id,date,recipeId:'r',status,cookServings:0,eatServings:1,snapshot:{title:'Рецепт',servings:1,items:products.map(productId=>({ingredientId:'i',productId,normalizedQty:1000,normalizedUnit:'g'})),perServing:{kcal:zero,proteinG:zero,fatG:zero,carbsG:zero}}}
}
it('counts only confirmed products once per actual eating event, by current ingredient category',()=>{
  const a=meal('a','2026-01-01',['a','a','b']);a.actualDate='2026-02-01'
  const result=popularProductsByCategory([a,meal('b','2026-02-02',['a']),meal('c','2026-02-02',['b'],'planned'),meal('d','2026-02-02',['b'],'skipped')],[product('a','i'),product('b','j')],[ingredient('i','Крупы'),ingredient('j')],'2026-02-01','2026-02-28')
  expect(result).toEqual([{key:'["uncategorized"]',uncategorized:true,label:'Без категории',products:[{id:'b',label:'b',events:1}]},{key:'["category","Крупы"]',uncategorized:false,label:'Крупы',products:[{id:'a',label:'a',events:2}]}])
})

it('keeps an explicit user category distinct from the unclassified category',()=>{
 const result=popularProductsByCategory([meal('a','2026-02-01',['a','b'])],[product('a','i'),product('b','j')],[ingredient('i','Без категории'),ingredient('j')],'2026-02-01','2026-02-28')
 expect(result).toHaveLength(2)
 expect(result.map(group=>group.uncategorized).sort()).toEqual([false,true])
 expect(new Set(result.map(group=>group.key)).size).toBe(2)
})
