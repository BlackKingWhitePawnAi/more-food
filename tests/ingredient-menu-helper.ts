import {expect,type Locator} from '@playwright/test'

export const ingredientMenuTrigger=(card:Locator)=>card.getByRole('button',{name:/^Действия ингредиента /})
export async function ingredientAction(card:Locator,action:'Изменить'|'Копировать'|'Удалить'){
 const trigger=ingredientMenuTrigger(card)
 await trigger.click()
 const menu=card.getByRole('menu')
 await expect(menu).toBeVisible()
 await menu.getByRole('menuitem',{name:action,exact:true}).click()
 return trigger
}
