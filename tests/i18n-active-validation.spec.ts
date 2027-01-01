import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

async function prepare(page:Page){
 await page.addInitScript(()=>{
  const key='more-food:locale:v1'
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 })
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toBeVisible({timeout:30_000})
}
async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,names=Array.from(db.objectStoreNames).filter(name=>!['notifications','notificationSettings'].includes(name)),tx=db.transaction(names,'readonly')
  const rows=names.map(name=>tx.objectStore(name).getAll());tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,rows[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
async function languagePanel(page:Page){
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 return page.getByRole('dialog',{name:'Settings',exact:true})
}
async function switchEnglish(page:Page){await page.getByRole('dialog',{name:'Настройки',exact:true}).getByRole('button',{name:'English',exact:true}).click()}
async function switchRussian(page:Page){await page.getByRole('dialog',{name:'Settings',exact:true}).getByRole('button',{name:'Русский',exact:true}).click()}

test.use({locale:'en-US'})
test('active nested recipe validation toast and inline field relocalize without replacing retained draft',async({page,context,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await prepare(page)
 const other=await context.newPage();await prepare(other);await languagePanel(other)
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
 await page.getByTestId('tour-recipes-new').click()
 await page.getByRole('menu',{name:'Add',exact:true}).getByRole('menuitem',{name:'Add recipe',exact:true}).click()
 const draft=page.getByRole('dialog',{name:'New recipe',exact:true}),original='Raw recette — исходный текст'
 await draft.getByLabel('Recipe name',{exact:true}).fill(original)
 await draft.getByLabel('Servings',{exact:true}).fill('2')
 await draft.getByLabel('Amount 1',{exact:true}).fill('125')
 await draft.evaluate(el=>el.setAttribute('data-qa-retained-draft','yes'))
 const before=await records(page)
 await draft.getByRole('button',{name:'Save recipe',exact:true}).click()
 const enText='Recipe was not saved. Item 1: Choose an ingredient from the catalogue.'
 const ruText='Рецепт не сохранён. Позиция 1: Выберите ингредиент из каталога.'
 const notice=page.getByRole('alert').filter({hasText:enText})
 await expect(notice).toBeVisible()
 await notice.evaluate(el=>el.setAttribute('data-qa-retained-notice','yes'))
 const initialIngredient=draft.getByRole('combobox',{name:'Ingredient 1',exact:true})
 await expect(initialIngredient).toBeFocused();await expect(initialIngredient).toHaveAttribute('aria-invalid','true')
 await switchRussian(other)
 const ruDraft=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
 await expect(ruDraft).toHaveAttribute('data-qa-retained-draft','yes')
 await expect(ruDraft.getByLabel('Название рецепта',{exact:true})).toHaveValue(original)
 const translated=page.getByRole('alert').filter({hasText:ruText})
 await expect(translated).toHaveAttribute('data-qa-retained-notice','yes');await expect(notice).toHaveCount(0)
 await expect(ruDraft.getByRole('combobox',{name:'Ингредиент 1',exact:true})).toHaveAttribute('aria-invalid','true')
 expect(await records(page)).toEqual(before)
 await switchEnglish(other)
 await expect(notice).toHaveAttribute('data-qa-retained-notice','yes')
 await expect(draft).toHaveAttribute('data-qa-retained-draft','yes')
 await expect(draft.getByLabel('Recipe name',{exact:true})).toHaveValue(original)
 await expect(draft.getByLabel('Amount 1',{exact:true})).toHaveValue('125')
 await expect(draft.getByRole('combobox',{name:'Ingredient 1',exact:true})).toHaveAttribute('aria-invalid','true')
 expect(await records(page)).toEqual(before);await other.close()
})

test('native ingredient validation keeps exact known name error and live inline mark through two language switches',async({page,context,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await prepare(page)
 const other=await context.newPage();await prepare(other);await languagePanel(other)
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Products',exact:true}).click()
 await page.getByRole('button',{name:'Add',exact:true}).click()
 await page.getByRole('menuitem',{name:'Add ingredient',exact:true}).click()
 const enDraft=page.getByRole('dialog',{name:'New ingredient',exact:true})
 await enDraft.evaluate(el=>el.setAttribute('data-qa-retained-draft','yes'))
 const before=await records(page)
 await enDraft.getByRole('button',{name:'Save',exact:true}).click()
 const enText='Complete field “Name”.',ruText='Заполните название.'
 const name=enDraft.getByLabel('Name',{exact:true}),notice=page.getByRole('alert').filter({hasText:enText})
 await expect(notice).toBeVisible();await expect(name).toBeFocused();await expect(name).toHaveAttribute('aria-invalid','true');await expect(name).toHaveAccessibleDescription(enText)
 await notice.evaluate(el=>el.setAttribute('data-qa-retained-notice','yes'))
 await switchRussian(other)
 const ruDraft=page.getByRole('dialog',{name:'Новый ингредиент',exact:true})
 await expect(ruDraft).toHaveAttribute('data-qa-retained-draft','yes')
 await expect(page.getByRole('alert').filter({hasText:ruText})).toHaveAttribute('data-qa-retained-notice','yes')
 await expect(ruDraft.getByLabel('Название',{exact:true})).toHaveAccessibleDescription(ruText)
 await switchEnglish(other)
 await expect(notice).toHaveAttribute('data-qa-retained-notice','yes')
 await expect(enDraft).toHaveAttribute('data-qa-retained-draft','yes');await expect(name).toHaveAccessibleDescription(enText)
 expect(await records(page)).toEqual(before);await other.close()
})

test('unknown alternate label uses an honest generic toast while the actual native inline label stays precise',async({page,context,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await prepare(page)
 const other=await context.newPage();await prepare(other);await languagePanel(other)
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Products',exact:true}).click()
 await page.getByRole('button',{name:'Add',exact:true}).click()
 await page.getByRole('menuitem',{name:'Add product',exact:true}).click()
 const enDraft=page.getByRole('dialog',{name:'New product',exact:true})
 await chooseIngredient(enDraft,'Ingredient','Plain yogurt')
 const raw='Original — исходный товар'
 await enDraft.getByLabel('Name',{exact:true}).fill(raw)
 await enDraft.getByLabel('Purchase mode',{exact:true}).selectOption('loose')
 await enDraft.locator('input[name=step]').fill('0')
 await switchRussian(other)
 const ruDraft=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(ruDraft.getByLabel('Название',{exact:true})).toHaveValue(raw)
 const before=await records(page),ru='Проверьте допустимый диапазон: шаг покупки.'
 await ruDraft.getByRole('button',{name:'Сохранить',exact:true}).click()
 const notice=page.getByRole('alert').filter({hasText:ru})
 await expect(notice).toBeVisible();await notice.evaluate(el=>el.setAttribute('data-qa-retained-notice','yes'))
 await expect(ruDraft.locator('input[name=step]')).toHaveAccessibleDescription(ru)
 await switchEnglish(other)
 const generic=page.getByRole('alert').filter({hasText:'Check the allowed range: field.'})
 await expect(generic).toHaveAttribute('data-qa-retained-notice','yes')
 await expect(enDraft.locator('input[name=step]')).toHaveAccessibleDescription('Check the allowed range: field “Purchase increment, g (optional)”.')
 await expect(enDraft.getByLabel('Name',{exact:true})).toHaveValue(raw)
 expect(await records(page)).toEqual(before);await other.close()
})
