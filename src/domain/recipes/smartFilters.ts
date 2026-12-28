import type { RecipeCategory } from './index'

export type SmartRecipeFilter = 'light'|'protein'|'meatless'|'quick'
export interface SmartRecipeFacts {
  category?: RecipeCategory
  kcal?: {known:number;status:'complete'|'partial'|'unknown';estimated:boolean}
  proteinG?: {known:number;status:'complete'|'partial'|'unknown';estimated:boolean}
  /** Only explicit trusted source metadata; unknown home classification excluded. */
  meatless?: boolean
  minutes?: number
}
export function matchesSmartRecipe(facts:SmartRecipeFacts,categories:readonly RecipeCategory[],filters:readonly SmartRecipeFilter[]):boolean {
  if(categories.length&&(!facts.category||!categories.includes(facts.category)))return false
  return filters.every(filter=>{
    switch(filter){
      case 'light': return facts.kcal?.status==='complete'&&Number.isFinite(facts.kcal.known)&&facts.kcal.known>=0&&facts.kcal.known<=500
      case 'protein': return facts.proteinG?.status==='complete'&&Number.isFinite(facts.proteinG.known)&&facts.proteinG.known>=25
      case 'meatless': return facts.meatless===true
      case 'quick': return facts.minutes!==undefined&&Number.isFinite(facts.minutes)&&facts.minutes>=0&&facts.minutes<=30
    }
  })
}
