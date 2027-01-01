import {expect,test,type Page} from '@playwright/test'

async function recipeRecords(page:Page){
 return page.evaluate(()=>new Promise<{recipes:Record<string,unknown>[];items:Record<string,unknown>[]}>((resolve,reject)=>{
  const request=indexedDB.open('more-food')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction(['recipes','recipeItems'],'readonly')
   const recipes=tx.objectStore('recipes').getAll(),items=tx.objectStore('recipeItems').getAll()
   tx.oncomplete=()=>{db.close();resolve({recipes:recipes.result,items:items.result})}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
test.use({locale:'en-US'})
test('saved pristine starter has verified bilingual presentation offline; user edits remain original',async({page,context,isMobile})=>{
 await page.addInitScript(()=>{
  const key='more-food:locale:v1'
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 })
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.goto('./')
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
 const shelf=page.getByRole('region',{name:'Ready recipes from UniTools'})
 await expect(shelf.getByRole('status')).toContainText('Found: 501 of 501')
 await shelf.getByLabel('Search ready recipes').fill('Spaghetti carbonara')
 await shelf.getByRole('button',{name:'Open recipe Spaghetti carbonara',exact:true}).click()
 const detail=page.getByRole('dialog',{name:'Spaghetti carbonara',exact:true})
 await detail.getByRole('button',{name:'Add to my recipes',exact:true}).click()
 await expect(detail).toHaveCount(0)
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:'Spaghetti carbonara',exact:true})})
 await expect(card).toBeVisible({timeout:30_000})
 await card.getByRole('button',{name:'Cooking instructions',exact:true}).click()
 await expect(card.getByText(/Bring a large pot of water to the boil/)).toBeVisible()
 const before=await recipeRecords(page)
 expect(before.recipes).toHaveLength(1)
 expect(before.recipes[0]).toMatchObject({id:'starter-recipe:spaghetti-carbonara',title:'Спагетти карбонара',recipeOrigin:{sourceId:'unitools:spaghetti-carbonara'}})
 expect(String(before.recipes[0]!.instructions)).toContain('Поставьте кастрюлю с водой')
 // Search uses stable bilingual names and never inserts a second record.
 const search=page.getByLabel('Search recipes',{exact:true})
 await search.fill('Спагетти карбонара')
 await expect(card).toBeVisible()
 await search.fill('Spaghetti carbonara')
 await expect(card).toBeVisible()
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Settings',exact:true})
 await settings.getByRole('button',{name:'Русский',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','ru')
 await page.getByRole('dialog',{name:'Настройки',exact:true}).getByRole('button',{name:'Закрыть настройки'}).click()
 await expect(page.getByRole('heading',{name:'Спагетти карбонара',exact:true})).toBeVisible()
 expect(await recipeRecords(page)).toEqual(before)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const russian=page.getByRole('dialog',{name:'Настройки',exact:true})
 await russian.getByRole('button',{name:'English',exact:true}).click()
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Close settings'}).click()
 await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:60_000})
 await context.setOffline(true)
 await page.reload()
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
 await expect(card).toBeVisible({timeout:30_000})
 // The canonical source remains editable as original evidence, never
 // replaced by a translation when the user saves modified data.
 await card.getByRole('button',{name:'Edit recipe',exact:true}).click()
 const edit=page.getByRole('dialog',{name:'Edit recipe',exact:true})
 await expect(edit.getByLabel('Recipe name',{exact:true})).toHaveValue('Спагетти карбонара')
 await edit.getByLabel('Recipe name',{exact:true}).fill('My edited carbonara')
 await edit.getByRole('button',{name:'Save recipe',exact:true}).click()
 await expect(edit).toHaveCount(0)
 await expect(page.getByRole('heading',{name:'My edited carbonara',exact:true})).toBeVisible()
 await expect(page.getByRole('heading',{name:'Spaghetti carbonara',exact:true})).toHaveCount(0)
 expect((await recipeRecords(page)).recipes[0]).toMatchObject({id:'starter-recipe:spaghetti-carbonara',title:'My edited carbonara'})
 await context.setOffline(false)
})
