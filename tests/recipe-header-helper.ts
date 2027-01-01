import {expect,type Page} from '@playwright/test'
export function newRecipeTrigger(page:Page){return page.getByTestId('tour-recipes-new')}
export async function openNewRecipe(page:Page){
 await newRecipeTrigger(page).click()
 const menu=page.getByRole('menu',{name:'Добавить',exact:true})
 await expect(menu).toBeVisible()
 await menu.getByTestId('recipes.list.new').and(menu.getByRole('menuitem',{name:'Добавить рецепт',exact:true})).click()
}
