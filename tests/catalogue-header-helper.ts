import {expect,type Page,type Locator} from '@playwright/test'

export function catalogueCreateTrigger(scope:Page|Locator){
 return scope.getByRole('button',{name:'Добавить',exact:true})
}
export async function openCatalogueCreate(scope:Page|Locator,kind:'ingredient'|'product'){
 const trigger=catalogueCreateTrigger(scope)
 await trigger.click()
 const menu=scope.getByRole('menu',{name:'Добавить',exact:true})
 await expect(menu).toBeVisible()
 await menu.getByRole('menuitem',{name:kind==='ingredient'?'Добавить ингредиент':'Добавить товар',exact:true}).click()
 return trigger
}
