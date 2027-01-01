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
 await page.getByTestId('tour-settings').and(page.getByRole('button',{name:label,exact:true})).filter({visible:true}).click()
 return page.getByTestId('settings.dialog.root').and(page.getByRole('dialog',{name:label,exact:true}))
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
  const manifest=await page.evaluate(async()=>{const url=document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;return (await fetch(url)).json()})
  expect(manifest).toMatchObject({id:'./',name:'More Food',short_name:'More Food',start_url:'./',scope:'./'})
  expect(manifest.description).toBeUndefined()
  await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible()
  await expect(page.getByTestId('day-kcal-actual')).toBeVisible({timeout:30_000})
  const dialog=await settings(page,'en')
  await expect(dialog.getByRole('heading',{name:'App language'})).toBeVisible()
  const language=dialog.getByRole('region',{name:'App language'})
  await expect(language.getByTestId('settings.language.choose').and(language.getByRole('group',{name:'Choose language'}))).toBeVisible()
  await expect(language.getByRole('button')).toHaveCount(3)
  await expect(language.getByText(/preview/i)).toHaveCount(0)
  await expect(dialog.getByRole('link',{name:'Licences and sources'})).toHaveAttribute('href',/licenses\/en\.html$/)
  const before=await records(page)
  await dialog.getByRole('button',{name:'Русский',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  await expect(page.getByTestId('settings.dialog.root').and(page.getByRole('dialog',{name:'Настройки'}))).toBeVisible()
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
  await page.getByRole('menu',{name:'Add',exact:true}).getByTestId('recipes.list.new').and(page.getByRole('menu',{name:'Add',exact:true}).getByRole('menuitem',{name:'Add recipe'})).click()
  const draft=page.getByTestId('recipes.editor.dialog').and(page.getByRole('dialog',{name:'New recipe',exact:true}))
  await draft.getByTestId('recipes.editor.name').and(draft.getByLabel('Recipe name')).fill('Original пользовательский draft')
  await draft.getByTestId('recipes.editor.servings').and(draft.getByLabel('Servings')).fill('3')
  const before=await records(page)
  const second=await context.newPage()
  await prepare(second);await second.goto('./')
  const other=await settings(second,'en')
  await other.getByRole('button',{name:'Русский',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  const translated=page.getByTestId('recipes.editor.dialog').and(page.getByRole('dialog',{name:'Новый рецепт',exact:true}))
  await expect(translated.getByTestId('recipes.editor.name').and(translated.getByLabel('Название рецепта'))).toHaveValue('Original пользовательский draft')
  await expect(translated.getByTestId('recipes.editor.servings').and(translated.getByLabel('Порции'))).toHaveValue('3')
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

test.describe('Unsupported system locale in production',()=>{
 test.use({locale:'uk-UA'})
 test('English is used without exposing unsupported machine languages',async({page})=>{
  await prepare(page);await page.goto('./')
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  await expect(page.locator('html')).toHaveAttribute('dir','ltr')
  const dialog=await settings(page,'en')
  const language=dialog.getByRole('region',{name:'App language'})
  await expect(language.getByTestId('settings.language.choose').and(language.getByRole('group',{name:'Choose language'}))).toBeVisible()
  await expect(language.getByRole('button')).toHaveCount(3)
  await expect(language.getByRole('button',{name:'System default'})).toBeVisible()
  await expect(language.getByRole('button',{name:'English',exact:true})).toBeVisible()
  await expect(language.getByRole('button',{name:'Русский',exact:true})).toBeVisible()
  await expect(language.getByText(/preview/i)).toHaveCount(0)
 })
})

test.describe('responsive locale preview',()=>{
 test.use({locale:'en-US'})
 test('system language event updates the retained page; both themes and narrow long labels stay in viewport',async({page})=>{
  test.setTimeout(120_000)
  await prepare(page);await page.goto('./')
  await expect(page.getByTestId('day-kcal-actual')).toBeVisible({timeout:30_000})
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Recipes',level:1,exact:true})).toBeVisible()
  await page.addStyleTag({content:'nav[data-testid=main-navigation]{font-family:"DejaVu Sans","Noto Sans",Ubuntu,sans-serif}'})
  await page.evaluate(()=>{
   Object.defineProperty(navigator,'languages',{configurable:true,get:()=>['ru-RU','en-US']})
   window.dispatchEvent(new Event('languagechange'))
  })
  await expect(page.locator('html')).toHaveAttribute('lang','ru')
  await expect(page.getByRole('heading',{name:'Рецепты',level:1,exact:true})).toBeVisible()
  const ruSettings=await settings(page,'ru')
  await ruSettings.getByRole('button',{name:'English',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'Settings'})).toBeVisible()
  await page.getByRole('dialog',{name:'Settings'}).getByRole('button',{name:'Close settings'}).click()
  for(const theme of ['Light','Dark'] as const){
   const dialog=await settings(page,'en')
   await dialog.getByTestId('settings.theme.choose').and(dialog.getByRole('group',{name:'Theme mode'})).getByRole('button',{name:theme,exact:true}).click()
   await expect(page.locator('html')).toHaveAttribute('data-theme',theme.toLowerCase())
   await dialog.getByRole('button',{name:'Close settings'}).click()
   for(const width of [320,360,393,430]){
    await page.setViewportSize({width,height:820})
    for(const scale of [100,200]){
     await page.evaluate(scale=>{document.documentElement.style.fontSize=scale+'%'},scale)
     const navigation=page.getByRole('navigation',{name:'Main navigation'})
     const bounds=await navigation.evaluate(nav=>{
      const viewport=document.documentElement.clientWidth
      return {fits:document.documentElement.scrollWidth<=viewport+1,buttons:[...nav.querySelectorAll('button')].every(button=>{const r=button.getBoundingClientRect(),label=button.lastElementChild!,range=document.createRange();range.selectNodeContents(label);const text=range.getBoundingClientRect();return r.left>=-1&&r.right<=viewport+1&&r.width>=48&&r.height>=48&&text.left>=r.left-.5&&text.right<=r.right+.5})}
     })
     expect(bounds,`${theme} ${width}px ${scale}% navigation`).toEqual({fits:true,buttons:true})
    }
   }
  }
  await page.evaluate(()=>{document.documentElement.style.fontSize='100%'})
  const navigation=page.getByRole('navigation',{name:'Main navigation'})
  for(const label of ['Meal plan','Shopping','Recipes','Products','Charts']){
   await navigation.getByRole('button',{name:label,exact:true}).click()
   await expect(page.getByRole('heading',{name:label,level:1,exact:true})).toBeVisible()
  }
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Recipes',exact:true}).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading',{name:'Recipes',level:1,exact:true})).toBeVisible()
 })
})
