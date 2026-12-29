import {expect,type Page} from '@playwright/test'

export async function openShoppingSection(page:Page,name:'План закупок'|'В наличии'|'История запасов'){
 const region=page.getByRole('region',{name,exact:true}),button=region.getByRole('button',{name,exact:true})
 await expect(button).toBeVisible()
 if(await button.getAttribute('aria-expanded')!=='true')await button.click()
 await expect(button).toHaveAttribute('aria-expanded','true')
 return region
}
export async function openShoppingSections(page:Page){
 for(const name of ['План закупок','В наличии','История запасов'] as const)await openShoppingSection(page,name)
}
export async function openHomeReceipt(page:Page){
 await page.getByRole('button',{name:'Добавить покупку',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить покупку',exact:true})
 await dialog.getByRole('group',{name:'Источник запаса'}).getByRole('button',{name:'Запас дома',exact:true}).click()
 return dialog
}

/** Disclosures start collapsed; explicitly open the product whose lots the
 * test needs rather than forcing the production list open for tests. */
export async function openStockGroup(page:Page,name?:string){
 await openShoppingSection(page,'В наличии')
 const groups=page.getByTestId('stock-product-group')
 const group=name?groups.filter({has:page.getByRole('heading',{name,exact:true})}):groups
 await expect(group).toHaveCount(1)
 await expect(group).toBeVisible()
 if(!await group.evaluate(el=>(el as HTMLDetailsElement).open))await group.locator('summary').click()
 await expect(group).toHaveAttribute('open','')
 return group
}
