import {expect,test,type Page} from '@playwright/test'

const localeKey='more-food:locale:v1'
const sections=['meal-plan','shopping','recipes','products','analytics','map']
async function prepare(page:Page,mode:'system'|'manual'='system',locale='en'){
 await page.addInitScript(({key,mode,locale,sections})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(mode==='system'?{version:1,mode}:{version:1,mode,locale}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:sections}))
 },{key:localeKey,mode,locale,sections})
}
async function settings(page:Page,language:'en'|'ru'){
 const label=language==='en'?'Settings':'Настройки'
 await page.getByRole('button',{name:label,exact:true}).filter({visible:true}).click()
 return page.getByRole('dialog',{name:label,exact:true})
}
async function records(page:Page){
 return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,names=Array.from(db.objectStoreNames).filter(name=>!['notifications','notificationSettings'].includes(name)),tx=db.transaction(names,'readonly'),rows=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,rows[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

test.describe('English system preview',()=>{
 test.use({locale:'en-US'})
 test('manual language changes in the real settings, preserves data and persists through offline reload',async({page,context,isMobile})=>{
  await prepare(page)
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await expect(page).toHaveTitle('More Food — meals and shopping')
  await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible()
  await expect(page.getByTestId('day-kcal-actual')).toBeVisible({timeout:30_000})
  const dialog=await settings(page,'en')
  await expect(dialog.getByRole('heading',{name:'App language'})).toBeVisible()
  await expect(dialog.getByRole('link',{name:'Licences and sources'})).toHaveAttribute('href',/licenses\/en\.html$/)
  const before=await records(page)
  await dialog.getByRole('button',{name:'Русский',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
  await expect(page).toHaveTitle('More Food — рацион и закупки')
  expect(await records(page)).toEqual(before)
  await page.getByRole('dialog',{name:'Настройки'}).getByRole('button',{name:'Закрыть настройки'}).click()
  await expect(page.getByRole('navigation',{name:'Основная навигация'})).toBeVisible()
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),{},{timeout:60_000})
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  await expect(page.getByRole('navigation',{name:'Основная навигация'})).toBeVisible()
  await context.setOffline(false)
 })
 test('cross-tab preference sync updates retained recipe draft without remount or database mutation',async({page,context,isMobile})=>{
  await prepare(page)
  if(isMobile)await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
  await page.getByTestId('tour-recipes-new').click()
  await page.getByRole('menu',{name:'Add',exact:true}).getByRole('menuitem',{name:'Add recipe'}).click()
  const draft=page.getByRole('dialog',{name:'New recipe',exact:true})
  await draft.getByLabel('Recipe name').fill('Original пользовательский draft')
  await draft.getByLabel('Servings').fill('3')
  const before=await records(page)
  const second=await context.newPage()
  await prepare(second);await second.goto('./')
  const other=await settings(second,'en')
  await other.getByRole('button',{name:'Русский',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  const translated=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
  await expect(translated.getByLabel('Название рецепта')).toHaveValue('Original пользовательский draft')
  await expect(translated.getByLabel('Порции')).toHaveValue('3')
  expect(await records(page)).toEqual(before)
  await second.close()
 })
})
test.describe('Russian system preview',()=>{
 test.use({locale:'ru-RU'})
 test('unsupported manual locale falls back to English without fake support',async({page})=>{
  await prepare(page,'manual','uk-UA');await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  const dialog=await settings(page,'en')
  await expect(dialog.getByText('The selected language is not available yet. English is used.')).toBeVisible()
  await dialog.getByRole('button',{name:'System default',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  await expect(page.locator('html')).toHaveAttribute('dir','ltr')
 })
})
