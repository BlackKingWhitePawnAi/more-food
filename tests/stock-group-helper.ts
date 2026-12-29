import {expect,type Page} from '@playwright/test'

/** Disclosures start collapsed; explicitly open the product whose lots the
 * test needs rather than forcing the production list open for tests. */
export async function openStockGroup(page:Page,name?:string){
 const groups=page.getByTestId('stock-product-group')
 const group=name?groups.filter({has:page.getByRole('heading',{name,exact:true})}):groups
 await expect(group).toHaveCount(1)
 await expect(group).toBeVisible()
 if(!await group.evaluate(el=>(el as HTMLDetailsElement).open))await group.locator('summary').click()
 await expect(group).toHaveAttribute('open','')
 return group
}
