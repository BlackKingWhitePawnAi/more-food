import type {NutrientTotal} from '../nutrition'

export type RecipeSortKey='title'|'kcal'|'proteinG'|'fatG'|'carbsG'
export type RecipeSort='source'|`${RecipeSortKey}:${'asc'|'desc'}`
export type RecipeSortData={title:string;perServing?:Partial<Record<Exclude<RecipeSortKey,'title'>,number|NutrientTotal>>}
export function sortedRecipes<T>(items:readonly T[],sort:RecipeSort,describe:(item:T)=>RecipeSortData,locale='ru'):T[]{
 if(sort==='source')return [...items]
 const collator=new Intl.Collator(locale,{sensitivity:'base',numeric:true})
 const [key,direction]=sort.split(':') as [RecipeSortKey,'asc'|'desc']
 const sign=direction==='asc'?1:-1
 const rows=items.map((item,index)=>({item,index,...describe(item)}))
 function value(row:RecipeSortData):number|undefined{
  if(key==='title')return
  const n=row.perServing?.[key]
  const v=typeof n==='number'?n:n?.status==='complete'?n.known:undefined
  return typeof v==='number'&&Number.isFinite(v)&&v>=0?v:undefined
 }
 rows.sort((a,b)=>{
  if(key==='title')return sign*collator.compare(a.title,b.title)||a.index-b.index
  const x=value(a),y=value(b)
  if(x===undefined||y===undefined)return Number(x===undefined)-Number(y===undefined)||a.index-b.index
  return (x-y)*sign||a.index-b.index
 })
 return rows.map(row=>row.item)
}
