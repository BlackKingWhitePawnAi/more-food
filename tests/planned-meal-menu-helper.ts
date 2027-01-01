import {expect,type Locator,type Page} from '@playwright/test'

export async function openPlannedActions(scope:Page|Locator){
 const trigger=scope.getByRole('button',{name:'Действия события',exact:true})
 await expect(trigger).toBeVisible()
 // A floating operation dock can overlap scrollable content during scrolling.
 // Use a real scroll to the page control, then prove it receives pointer events.
 await trigger.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}))
 await expect.poll(()=>trigger.evaluate(el=>{const rect=el.getBoundingClientRect();return el.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))})).toBe(true)
 await trigger.click()
 const menu=scope.getByRole('menu',{name:'Действия события',exact:true})
 await expect(menu).toBeVisible()
 return menu
}

export async function selectPlannedAction(scope:Page|Locator,label:string){
 const menu=await openPlannedActions(scope)
 await menu.getByRole('menuitem',{name:label,exact:true}).click()
}
