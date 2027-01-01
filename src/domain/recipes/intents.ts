import type { RecipeItemDraft } from './index'
import { isPositiveQuantityAmount, type InputUnit } from '../quantities'

export type RecipeIntentProvenance = 'source' | 'user' | 'verified-reference' | 'estimate'
export interface RecipeSourceQuantity {
  kind: 'exact' | 'range' | 'to_taste' | 'unspecified'
  value: number | null
  min: number | null
  max: number | null
  approximate: boolean
}

/** Recipe source evidence is independent of normalized quantitative rows.
 * A kept-unresolved item is culinary intent, never an invented stock movement. */
export interface RecipeIngredientIntent {
  id: string
  rawText: string
  name: string | null
  sourceQuantity: RecipeSourceQuantity
  sourceUnit: string | null
  unitText: string | null
  sourceAmountText?: string | null
  sourceRangeText?: { minText: string; maxText: string }
  section: string | null
  note: string | null
  sourceLine: number
  componentIndex: number
  status: 'resolved' | 'kept_unresolved'
  ingredientId?: string
  productId?: string
  selectedAmount?: number | string
  selectedUnit?: string
  provenance: RecipeIntentProvenance
}

const units = ['g','kg','ml','l','pcs','package','percent','tbsp','tsp','glass','pinch','clove','slice','sprig','other','unknown']
const keys = ['id','rawText','name','sourceQuantity','sourceUnit','unitText','sourceAmountText','sourceRangeText','section','note','sourceLine','componentIndex','status','ingredientId','productId','selectedAmount','selectedUnit','provenance']
const obj=(x:unknown):x is Record<string,unknown>=>typeof x==='object'&&x!==null&&!Array.isArray(x)
const text=(x:unknown,max:number,nonempty=false):x is string=>typeof x==='string'&&x.length<=max&&(!nonempty||Boolean(x.trim()))
const optionalText=(x:unknown,max:number)=>x===null||text(x,max)
const positive=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x)&&x>0
const enumValue=(x:unknown,choices:readonly string[]):x is string=>typeof x==='string'&&choices.includes(x)

export function isRecipeIngredientIntent(x:unknown):x is RecipeIngredientIntent {
  if(!obj(x)||Object.keys(x).some(key=>!keys.includes(key))||!text(x.id,200,true)||!text(x.rawText,1000,true)
    ||!optionalText(x.name,200)||!optionalText(x.unitText,80)||!optionalText(x.section,200)||!optionalText(x.note,1000)
    ||!(x.sourceUnit===null||enumValue(x.sourceUnit,units))||!Number.isSafeInteger(x.sourceLine)||Number(x.sourceLine)<1
    ||!Number.isSafeInteger(x.componentIndex)||Number(x.componentIndex)<0||!enumValue(x.status,['resolved','kept_unresolved'])
    ||!enumValue(x.provenance,['source','user','verified-reference','estimate']))return false
  if(x.sourceAmountText!==undefined&&!optionalText(x.sourceAmountText,100))return false
  if(x.sourceRangeText!==undefined&&(!obj(x.sourceRangeText)||Object.keys(x.sourceRangeText).length!==2||!text(x.sourceRangeText.minText,100,true)||!text(x.sourceRangeText.maxText,100,true)))return false
  if(x.ingredientId!==undefined&&!text(x.ingredientId,200,true)||x.productId!==undefined&&(!text(x.productId,200,true)||x.ingredientId===undefined))return false
  if(x.selectedUnit!==undefined&&!enumValue(x.selectedUnit,units))return false
  if(x.selectedAmount!==undefined&&!(positive(x.selectedAmount)||text(x.selectedAmount,100,true)&&isPositiveQuantityAmount(x.selectedAmount)))return false
  if(x.status==='resolved'&&(!x.ingredientId||x.selectedAmount===undefined||!enumValue(x.selectedUnit,['g','kg','ml','l','pcs','package','percent'])))return false
  const q=x.sourceQuantity
  if(!obj(q)||Object.keys(q).length!==5||typeof q.approximate!=='boolean')return false
  if(q.kind==='exact')return positive(q.value)&&q.min===null&&q.max===null
  if(q.kind==='range')return q.value===null&&positive(q.min)&&positive(q.max)&&q.min<=q.max
  return (q.kind==='to_taste'||q.kind==='unspecified')&&q.value===null&&q.min===null&&q.max===null
}

export interface RecipeIntentsInput {servings:number|null;items:readonly Pick<RecipeItemDraft,'id'|'ingredientId'|'productId'|'inputAmount'|'inputUnit'>[];ingredientIntents?:readonly RecipeIngredientIntent[]}
export function recipeIntentError(recipe:RecipeIntentsInput):string|null {
  const intents=recipe.ingredientIntents
  if(intents!==undefined){
    if(!Array.isArray(intents)||intents.length>100||!intents.every(isRecipeIngredientIntent))return 'Некорректные сведения об ингредиентах.'
    const ids=new Set<string>(),origins=new Set<string>(),byId=new Map(recipe.items.map(row=>[row.id,row]))
    for(const intent of intents){
      const origin=intent.sourceLine+':'+intent.componentIndex
      if(ids.has(intent.id)||origins.has(origin))return 'Повторяющийся ингредиент рецепта.'
      ids.add(intent.id);origins.add(origin)
      const row=byId.get(intent.id)
      if(intent.status==='kept_unresolved'){
        if(row)return 'Ингредиент без расчёта не может списываться из запасов.'
      }else if(!row||row.ingredientId!==intent.ingredientId||row.productId!==intent.productId||
        row.inputAmount!==intent.selectedAmount||row.inputUnit!==intent.selectedUnit)return 'Уточнение ингредиента не соответствует количеству.'
    }
  }
  if(!recipe.items.length&&!intents?.some(row=>row.status==='kept_unresolved'))return 'Укажите хотя бы один ингредиент.'
  return null
}

export type RecipeOperationBlock = {code:'invalid';diagnostic:string}|{code:'servings'}|{code:'ingredients';names:string[]}

export function recipeOperationBlock(recipe:RecipeIntentsInput):RecipeOperationBlock|null {
  const invalid=recipeIntentError(recipe)
  if(invalid)return {code:'invalid',diagnostic:invalid}
  if(recipe.servings===null||!Number.isFinite(recipe.servings)||recipe.servings<=0)return {code:'servings'}
  const unresolved=recipe.ingredientIntents?.filter(item=>item.status==='kept_unresolved')??[]
  if(unresolved.length)return {code:'ingredients',names:unresolved.map(row=>row.name??row.rawText)}
  return null
}

export function recipeOperationBlockReason(recipe:RecipeIntentsInput):string|null {
  const block=recipeOperationBlock(recipe)
  if(!block)return null
  switch(block.code){
    case 'invalid':return block.diagnostic
    case 'servings':return 'Уточните количество порций в рецепте.'
    case 'ingredients':return 'Уточните количество ингредиентов перед планированием или приготовлением: '+block.names.join(', ')
  }
}

export function recipeShareBlockReason(recipe:RecipeIntentsInput):string|null {
  return recipeOperationBlockReason(recipe)
}

/** Old recipients lack this quantity-evidence estimate marker. Never offer
 * a lossy legacy QR if dropping metadata changes the quantitative meaning. */
export function recipeEvidenceLegacyBlocked(intents: readonly Pick<RecipeIngredientIntent,'provenance'|'sourceQuantity'>[]):boolean {
  return intents.some(item=>item.provenance==='estimate'||item.sourceQuantity.approximate||item.sourceQuantity.kind==='range')
}
export function recipeEvidenceLegacyBlockReason(intents: readonly Pick<RecipeIngredientIntent,'provenance'|'sourceQuantity'>[]):string|null {
  return recipeEvidenceLegacyBlocked(intents)
    ?'Есть оценочные количества. Для этого рецепта получателю нужно обновить приложение.':null
}

export function updateResolvedIntent(intent:RecipeIngredientIntent,row:RecipeItemDraft):RecipeIngredientIntent {
  const changed=intent.status!=='resolved'||intent.ingredientId!==row.ingredientId||intent.productId!==row.productId||intent.selectedAmount!==row.inputAmount||intent.selectedUnit!==row.inputUnit
  const { productId:_product, ...rest }=intent
  void _product
  return {...rest,status:'resolved',ingredientId:row.ingredientId,...(row.productId?{productId:row.productId}:{}),selectedAmount:row.inputAmount,selectedUnit:row.inputUnit as InputUnit,provenance:changed?'user':intent.provenance}
}
