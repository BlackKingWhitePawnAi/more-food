import type { Locator, Page } from '@playwright/test'

type Scope = Page | Locator
const escape = (value:string)=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')

export function ingredientTrigger(scope:Scope,label:string):Locator {
  return scope.getByRole('button',{name:new RegExp('^'+escape(label)+'(?: |$)')})
}

export async function openIngredient(scope:Scope,label:string) {
  await ingredientTrigger(scope,label).click()
  return scope.getByRole('combobox',{name:'Поиск: '+label,exact:true})
}

export async function chooseIngredient(scope:Scope,label:string,option:string,query=option) {
  const search=await openIngredient(scope,label)
  if(query) await search.fill(query)
  await scope.getByRole('option',{name:option,exact:true}).click()
}

// Same controlled selector interaction for planner recipes.
export const recipeTrigger=ingredientTrigger
export const openRecipe=openIngredient
export const chooseRecipe=chooseIngredient
