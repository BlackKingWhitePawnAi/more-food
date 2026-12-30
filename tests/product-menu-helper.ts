import type {Locator} from '@playwright/test'

export const productMenuTrigger=(card:Locator)=>card.getByRole('button',{name:/^Действия товара /})
export async function productMenuAction(card:Locator,label:'Изменить'|'Удалить'){
 await productMenuTrigger(card).click()
 await card.getByRole('menuitem',{name:label,exact:true}).click()
}
