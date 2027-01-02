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
 await card.locator('summary').filter({hasText:/^Cooking instructions$/}).click()
 await expect(card.getByText(/Bring a large pot of water to the boil/)).toBeVisible()
 const before=await recipeRecords(page)
 expect(before.recipes).toHaveLength(1)
 expect(before.recipes[0]).toMatchObject({id:'starter-recipe:spaghetti-carbonara',title:'Спагетти карбонара',recipeOrigin:{sourceId:'unitools:spaghetti-carbonara'}})
 expect(String(before.recipes[0]!.instructions)).toContain('Поставьте кастрюлю с водой')
 await card.getByRole('button',{name:'Show original',exact:true}).click()
 const originalCard=page.locator('article').filter({has:page.getByRole('heading',{name:'Спагетти карбонара',exact:true})})
 await expect(originalCard.getByRole('heading',{name:'Спагетти карбонара',exact:true})).toHaveAttribute('lang','ru')
 await expect(originalCard.getByText(/Поставьте кастрюлю с водой/)).toBeVisible()
 await originalCard.getByRole('button',{name:'Show translation',exact:true}).click()
 await expect(card.getByRole('heading',{name:'Spaghetti carbonara',exact:true})).toHaveAttribute('lang','en')
 expect(await recipeRecords(page)).toEqual(before)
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
 // replaced by a translation when the user saves modified data. Optional
 // starter library requests can be unavailable offline (503) after reload;
 // preserve that diagnostic while using real keyboard activation for Save.
 await card.getByRole('button',{name:'Edit recipe',exact:true}).click()
 const edit=page.getByRole('dialog',{name:'Edit recipe',exact:true})
 await expect(edit.getByLabel('Recipe name',{exact:true})).toHaveValue('Спагетти карбонара')
 await edit.getByLabel('Recipe name',{exact:true}).fill('Ma carbonara provisoire')
 const metadata=edit.getByTestId('original-language-editor')
 await metadata.locator('summary').filter({hasText:/^Original text language$/}).click()
 const language=metadata.getByRole('combobox',{name:'Recipe name language',exact:true})
 await language.click();await language.fill('French')
 await metadata.getByRole('option',{name:/^français(?: · French)?$/i}).click()
 await expect(edit.getByLabel('Recipe name',{exact:true})).toHaveAttribute('lang','fr')
 // A draft choice is bound to the exact source; editing afterward without
 // reselecting must not annotate the newly saved text.
 await edit.getByLabel('Recipe name',{exact:true}).fill('Ma carbonara modifiée')
 await expect(language).toHaveAttribute('data-draft-value','')
 await expect(edit.getByLabel('Recipe name',{exact:true})).not.toHaveAttribute('lang','fr')
 await edit.getByRole('button',{name:'Save recipe',exact:true}).press('Enter')
 await expect(edit).toHaveCount(0)
 const edited=page.locator('article').filter({has:page.getByRole('heading',{name:'Ma carbonara modifiée',exact:true})})
 await expect(edited.getByRole('heading',{name:'Ma carbonara modifiée',exact:true})).toBeVisible()
 await expect(edited.getByRole('heading',{name:'Ma carbonara modifiée',exact:true})).not.toHaveAttribute('lang','fr')
 await expect(edited.getByText('Original: français',{exact:true})).toHaveCount(0)
 expect(await page.evaluate(()=>new Promise<number>((resolve,reject)=>{
  const request=indexedDB.open('more-food-original-text');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('annotations','readonly'),count=tx.objectStore('annotations').count()
   tx.oncomplete=()=>{db.close();resolve(count.result)};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))).toBe(0)
 // Explicitly annotate the exact saved text; whitespace discarded by domain
 // canonicalization does not make a different persisted title.
 await edited.getByRole('button',{name:'Edit recipe',exact:true}).click()
 await edit.getByLabel('Recipe name',{exact:true}).fill('  Ma carbonara modifiée  ')
 await metadata.locator('summary').filter({hasText:/^Original text language$/}).click()
 await language.click();await language.fill('French')
 await metadata.getByRole('option',{name:/^français(?: · French)?$/i}).click()
 await expect(edit.getByLabel('Recipe name',{exact:true})).toHaveAttribute('lang','fr')
 await edit.getByRole('button',{name:'Save recipe',exact:true}).press('Enter')
 await expect(edit).toHaveCount(0)
 await expect(edited.getByRole('heading',{name:'Ma carbonara modifiée',exact:true})).toHaveAttribute('lang','fr')
 await expect(edited.getByText('Original: français',{exact:true})).toBeVisible()
 await expect(edited.getByRole('button',{name:'Show original',exact:true})).toHaveCount(0)
 await expect(edited.getByRole('button',{name:'Show translation',exact:true})).toHaveCount(0)
 await expect(page.getByRole('heading',{name:'Spaghetti carbonara',exact:true})).toHaveCount(0)
 expect((await recipeRecords(page)).recipes[0]).toMatchObject({id:'starter-recipe:spaghetti-carbonara',title:'Ma carbonara modifiée'})
 const annotations=await page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
  const request=indexedDB.open('more-food-original-text');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('annotations','readonly'),rows=tx.objectStore('annotations').getAll();tx.oncomplete=()=>{db.close();resolve(rows.result)};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 expect(annotations).toEqual([{key:JSON.stringify(['recipe','starter-recipe:spaghetti-carbonara','title']),sourceHash:expect.stringMatching(/^[0-9a-f]{64}$/),locale:'fr'}])
 expect(JSON.stringify(annotations)).not.toContain('Ma carbonara modifiée')
 await context.setOffline(false)
})

test('import language choices survive Back only within the same unsaved draft and commit after save',async({page,isMobile})=>{
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 })
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.goto('./')
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
 await page.getByRole('button',{name:'Import recipe',exact:true}).click()
 const wizard=page.getByTestId('recipe-import-wizard')
 await wizard.getByRole('button',{name:/^From text/}).click()
 const source=(title:string)=>title+'\nПорций: 1\nИнгредиенты:\nГречка 100 г\nПриготовление:\nFaire cuire doucement.'
 const first='Ma première recette', second='Ma deuxième recette'
 await wizard.getByLabel('Recipe text',{exact:true}).fill(source(first))
 await wizard.getByRole('button',{name:'Recognize recipe',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'About the recipe',exact:true})).toBeVisible()
 const editor=wizard.getByTestId('original-language-editor')
 const language=editor.getByRole('combobox',{name:'Name language',exact:true})
 async function showLanguages(){await editor.locator('summary').filter({hasText:/^Original text language/}).click()}
 async function selectFrench(){
  await language.click();await language.fill('French')
  await editor.getByRole('option',{name:/^français(?: · French)?$/i}).click()
  await expect(language).toHaveAttribute('data-draft-value','fr')
 }
 await showLanguages();await selectFrench()
 await wizard.getByRole('button',{name:'To ingredients',exact:true}).click()
 await wizard.getByRole('button',{name:'Back',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'About the recipe',exact:true})).toBeVisible()
 await showLanguages()
 await expect(language).toHaveAttribute('data-draft-value','fr')
 // The first draft has not been saved, so replacement may never carry its annotation.
 expect((await recipeRecords(page)).recipes).toEqual([])
 await wizard.getByRole('button',{name:'Back',exact:true}).click()
 await wizard.getByLabel('Recipe text',{exact:true}).fill(source(second))
 await wizard.getByRole('button',{name:'Recognize recipe',exact:true}).click()
 await page.getByRole('dialog',{name:'Replace recipe draft?',exact:true}).getByRole('button',{name:'Replace',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'About the recipe',exact:true})).toBeVisible()
 await showLanguages()
 await expect(language).toHaveAttribute('data-draft-value','')
 await selectFrench()
 await wizard.getByRole('button',{name:'To ingredients',exact:true}).click()
 const ingredient=wizard.getByRole('combobox',{name:'Ingredient',exact:true})
 await ingredient.click();await ingredient.fill('Dry buckwheat groats')
 await wizard.getByRole('option',{name:'Dry buckwheat groats',exact:true}).click()
 await wizard.getByRole('button',{name:'To summary',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'Recipe ready to save',exact:true})).toBeVisible()
 await wizard.getByRole('button',{name:'Save recipe',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'Recipe saved',exact:true})).toBeVisible()
 await wizard.getByRole('button',{name:'Done',exact:true}).click()
 const card=page.locator('article').filter({has:page.getByRole('heading',{name:second,exact:true})})
 await expect(card.getByRole('heading',{name:second,exact:true})).toHaveAttribute('lang','fr')
 await expect(card.getByText('Original: français',{exact:true})).toBeVisible()
 await expect(card.getByRole('button',{name:'Show original',exact:true})).toHaveCount(0)
 const stored=await recipeRecords(page)
 expect(stored.recipes).toHaveLength(1)
 expect(stored.recipes[0]).toMatchObject({title:second})
 const annotations=await page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
  const request=indexedDB.open('more-food-original-text');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('annotations','readonly'),rows=tx.objectStore('annotations').getAll();tx.oncomplete=()=>{db.close();resolve(rows.result)};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 expect(annotations).toEqual([{key:JSON.stringify(['recipe',stored.recipes[0]!.id,'title']),sourceHash:expect.stringMatching(/^[0-9a-f]{64}$/),locale:'fr'}])
 expect(JSON.stringify(annotations)).not.toContain(second)
})
