import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

test.use({locale:'en-US',timezoneId:'UTC'})
const languageKey='more-food:locale:v1'
const originalName='Original продукт α'
const fixedDate=new Date('2026-12-29T18:01:00Z')

async function records(page:Page){
 return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{const db=request.result,names=Array.from(db.objectStoreNames).filter(name=>!['notifications','notificationSettings'].includes(name)),tx=db.transaction(names,'readonly')
   const reads=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,reads[i]!.result])))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
/** Hold a real overlapping stock transaction until the caller releases it. */
async function holdStockWrite(page:Page):Promise<()=>Promise<void>>{
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{const db=open.result,tx=db.transaction('stockLots','readwrite')
   let released=false,started=false
   const holder=window as Window&{releaseLiveMessageStock?:()=>void}
   holder.releaseLiveMessageStock=()=>{released=true}
   tx.oncomplete=()=>db.close();tx.onerror=()=>{db.close();reject(tx.error)}
   function keepAlive(){const request=tx.objectStore('stockLots').count();request.onsuccess=()=>{if(!started){started=true;resolve()}if(!released)keepAlive()};request.onerror=()=>reject(request.error)}
   keepAlive()
  }
 }))
 return async()=>page.evaluate(()=>{const holder=window as Window&{releaseLiveMessageStock?:()=>void};holder.releaseLiveMessageStock?.();delete holder.releaseLiveMessageStock})
}
async function changeLanguage(settingsPage:Page,target:'en'|'ru'){
 await settingsPage.getByRole('button',{name:target==='en'?'English':'Русский',exact:true}).click()
 await expect(settingsPage.locator('html')).toHaveAttribute('lang',target)
}

test('held stock question and asynchronous notice follow cross-tab UI language without mutating originals',async({page,context,isMobile})=>{
 test.setTimeout(120_000)
 await page.clock.setFixedTime(fixedDate)
 await page.addInitScript(({key})=>{
  if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 },{key:languageKey})
 if(isMobile)await page.setViewportSize({width:360,height:800})
 await page.goto('./');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0',{timeout:30_000})
 const nav=page.getByRole('navigation',{name:'Main navigation'});await nav.getByRole('button',{name:'Products',exact:true}).click()
 await page.getByRole('button',{name:'Add',exact:true}).click();await page.getByRole('menuitem',{name:'Add product',exact:true}).click()
 const product=page.getByRole('dialog',{name:'New product',exact:true})
 await chooseIngredient(product,'Ingredient','Plain yogurt')
 await product.getByLabel('Name',{exact:true}).fill(originalName)
 await product.getByLabel('Package size',{exact:true}).fill('1250.5')
 await product.getByRole('button',{name:'Save',exact:true}).click();await expect(product).toHaveCount(0)
 await nav.getByRole('button',{name:'Shopping',exact:true}).click();await page.getByRole('button',{name:'Add purchase',exact:true}).click()
 const purchase=page.getByRole('dialog',{name:'Add purchase',exact:true})
 await chooseIngredient(purchase,'Product',originalName)
 await expect(purchase.locator('input[name=quantity]')).toHaveValue('1250.5')
 await purchase.getByRole('button',{name:'Confirm purchase'}).click();await expect(purchase).toHaveCount(0)
 const region=page.getByRole('region',{name:'Available',exact:true}),section=region.getByRole('button',{name:'Available',exact:true})
 if(await section.getAttribute('aria-expanded')!=='true')await section.click()
 const group=page.getByTestId('stock-product-group').filter({has:page.getByRole('heading',{name:originalName,exact:true})})
 await expect(group).toHaveCount(1)
 if(!await group.evaluate(element=>(element as HTMLDetailsElement).open))await group.locator('summary').click()
 await expect(group.getByText(originalName+' · 1,250.5 g',{exact:true})).toBeVisible()
 const before=await records(page)
 expect(before.products).toEqual(expect.arrayContaining([expect.objectContaining({name:originalName,ingredientId:'seed:yogurt',packageQty:1250500})]))
 expect(before.stockLots).toEqual([expect.objectContaining({remainingQty:1250500,unit:'g',state:'active'})])
 await group.getByRole('button',{name:'Discard remainder',exact:true}).click()
 const question=page.getByRole('dialog',{name:'Discard the remaining lot?',exact:true})
 await expect(question.getByText('1,250.5 g will be discarded; history will be retained.',{exact:true})).toBeVisible()
 const handle=await question.elementHandle();if(!handle)throw Error('Expected active discard question')
 const other=await context.newPage();await other.clock.setFixedTime(fixedDate);await other.goto('./')
 await other.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 await changeLanguage(other,'ru');await expect(page.locator('html')).toHaveAttribute('lang','ru')
 const russian=page.getByRole('dialog',{name:'Списать остаток партии?',exact:true})
 // Confirm the original native dialog survived the locale switch, with actual
 // locale-specific number grouping, decimal separator and unit text.
 await expect(russian).toBeVisible();expect(await russian.evaluate((element,original)=>element===original,handle)).toBe(true)
 await expect(russian.getByText('1\u00a0250,5 г будет списано; история сохранится.',{exact:true})).toBeVisible()
 await expect(russian.getByRole('button',{name:'Списать',exact:true})).toBeVisible()
 await russian.getByRole('button',{name:'Оставить запас',exact:true}).click();await expect(russian).toHaveCount(0)
 expect(await records(page)).toEqual(before)
 await handle.dispose()
 await expect(group.getByText(originalName+' · 1\u00a0250,5 г',{exact:true})).toBeVisible()
 // Start the real adjustment in Russian, block its stock transaction in the
 // other tab, then change language while the original asynchronous action runs.
 await group.getByRole('button',{name:'Коррекция остатка',exact:true}).click()
 const adjustment=page.getByRole('dialog',{name:'Коррекция остатка',exact:true}),quantity=adjustment.locator('input[name=remaining]')
 await quantity.fill('1000.25')
 const release=await holdStockWrite(other)
 try{
  await adjustment.getByRole('button',{name:'Сохранить коррекцию остатка',exact:true}).click()
  await expect(adjustment.getByRole('button',{name:'Сохранить коррекцию остатка',exact:true})).toBeDisabled()
  await changeLanguage(other,'en');await expect(page.locator('html')).toHaveAttribute('lang','en')
  const pending=page.getByRole('dialog',{name:'Adjust stock',exact:true})
  await expect(pending.locator('input[name=remaining]')).toHaveValue('1000.25')
  await expect(pending.getByRole('button',{name:'Save stock adjustment',exact:true})).toBeDisabled()
  await expect(page.getByText('Remaining stock adjusted.',{exact:true})).toHaveCount(0)
 }finally{await release()}
 await expect(page.getByRole('dialog',{name:'Adjust stock',exact:true})).toHaveCount(0)
 const notice=page.locator('[data-notice-visible=true]').filter({hasText:'Remaining stock adjusted.'})
 await expect(notice).toHaveCount(1);await expect(notice.getByText('Remaining stock adjusted.',{exact:true})).toBeVisible()
 const id=await notice.getAttribute('data-notice-id');if(!id)throw Error('Expected stable notice identity')
 await notice.getByRole('button',{name:'Close notification',exact:true}).focus()
 await changeLanguage(other,'ru');await expect(page.locator('html')).toHaveAttribute('lang','ru')
 const translated=page.locator(`[data-notice-id="${id}"]`)
 await expect(translated.getByText('Остаток откорректирован.',{exact:true})).toBeVisible()
 await expect(translated.getByRole('button',{name:'Закрыть уведомление',exact:true})).toBeVisible()
 const after=await records(page),{stockLots:beforeLots,stockOperations:beforeOperations,...beforeRest}=before,{stockLots:afterLots,stockOperations:afterOperations,...afterRest}=after
 expect(afterRest).toEqual(beforeRest)
 expect(beforeLots).toHaveLength(1);expect(afterLots).toEqual(beforeLots?.map(lot=>({...lot as object,remainingQty:1000250})))
 expect(afterOperations).toHaveLength((beforeOperations?.length??0)+1)
 expect(afterOperations).toEqual(expect.arrayContaining([...(beforeOperations??[]),expect.objectContaining({kind:'adjust',lines:[expect.objectContaining({beforeQty:1250500,afterQty:1000250,consumedQty:250250,unit:'g'})]})]))
 await expect(group.getByText(originalName+' · 1\u00a0000,25 г',{exact:true})).toBeVisible()
 await other.close()
})
