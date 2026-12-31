import {expect,type Locator,type Page} from '@playwright/test'

export async function selectPlannedAction(scope:Page|Locator,label:string){
 const trigger=scope.getByRole('button',{name:'Действия события',exact:true})
 await trigger.click()
 const menu=scope.getByRole('menu',{name:'Действия события',exact:true})
 await expect(menu).toBeVisible()
 await menu.getByRole('menuitem',{name:label,exact:true}).click()
}
