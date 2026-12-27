import type { Locator, Page } from '@playwright/test'

type Scope = Page | Locator

export function ingredientTrigger(scope:Scope,label:string):Locator {
  return scope.getByRole('combobox',{name:label,exact:true})
}

export async function openIngredient(scope:Scope,label:string) {
  const field=ingredientTrigger(scope,label)
  if(await field.getAttribute('aria-expanded')!=='true')await field.click()
  return field
}

export async function chooseIngredient(scope:Scope,label:string,option:string,query=option) {
  const search=await openIngredient(scope,label)
  if(query) await search.fill(query)
  await scope.getByRole('option',{name:option,exact:true}).click()
}

export const recipeTrigger=ingredientTrigger
export const openRecipe=openIngredient
export const chooseRecipe=chooseIngredient
