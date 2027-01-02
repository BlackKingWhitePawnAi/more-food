import {expect,test,type Page} from '@playwright/test'

async function prepare(page:Page){
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale:'en'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 })
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toBeVisible({timeout:30_000})
}
async function records(page:Page){
 return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,names=Array.from(db.objectStoreNames).filter(name=>!['notifications','notificationSettings'].includes(name)),tx=db.transaction(names,'readonly')
   const rows=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,index)=>[name,rows[index]!.result])))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
const nav=(page:Page)=>page.getByRole('navigation',{name:'Main navigation'})
async function assertContained(locator:ReturnType<Page['locator']>){
 expect(await locator.evaluate(element=>{
  const r=element.getBoundingClientRect(),w=document.documentElement.clientWidth
  return r.width>0&&r.height>0&&r.left>=-1&&r.right<=w+1
 })).toBe(true)
}

test('synthetic RTL direction renders built-in English UI without advertising an RTL locale',async({page})=>{
 await prepare(page)
 const before=await records(page)
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 await expect(page.locator('html')).toHaveAttribute('dir','ltr')
 await page.addStyleTag({content:'nav[data-testid=main-navigation]{font-family:"DejaVu Sans","Noto Sans",Ubuntu,sans-serif}'})
 await nav(page).getByRole('button',{name:'Recipes',exact:true}).click()
 for(const direction of ['ltr','rtl'] as const)for(const width of [320,393]){
  await page.evaluate(dir=>document.documentElement.dir=dir,direction)
  await page.setViewportSize({width,height:820})
  await page.evaluate(()=>document.documentElement.style.fontSize='200%')
  const geometry=await nav(page).evaluate(element=>{
   const w=document.documentElement.clientWidth,buttons=[...element.querySelectorAll('button')]
   return {fits:document.documentElement.scrollWidth<=w+1,rtlOrder:buttons[0]!.getBoundingClientRect().left>buttons[1]!.getBoundingClientRect().left,buttons:buttons.every(button=>{
    const rect=button.getBoundingClientRect(),label=button.lastElementChild!,range=document.createRange()
    range.selectNodeContents(label);const text=range.getBoundingClientRect()
    return rect.left>=-1&&rect.right<=w+1&&rect.width>=48&&rect.height>=48&&text.left>=rect.left-.5&&text.right<=rect.right+.5&&text.top>=rect.top-.5&&text.bottom<=rect.bottom+.5
   })}
  })
  expect(geometry, direction+' '+width).toEqual({fits:true,rtlOrder:direction==='rtl',buttons:true})
 }
 await nav(page).getByRole('button',{name:'Products',exact:true}).focus()
 await page.keyboard.press('Enter')
 await expect(page.getByRole('heading',{name:'Products',level:1,exact:true})).toBeVisible()
 await nav(page).getByRole('button',{name:'Recipes',exact:true}).click()
 await page.getByTestId('tour-recipes-new').click()
 await page.getByRole('menu',{name:'Add',exact:true}).getByRole('menuitem',{name:'Add recipe'}).click()
 const draft=page.getByRole('dialog',{name:'New recipe',exact:true})
 await assertContained(draft)
 await draft.getByLabel('Recipe name').fill('Original العربية draft')
 // Synthetic RTL probes the real logical geometry, while the selected
 // original language is still just a draft annotation, not an app locale.
 const editor=draft.getByTestId('original-language-editor')
 await editor.locator('summary').click()
 const picker=editor.getByRole('combobox',{name:'Recipe name language'})
 await picker.scrollIntoViewIfNeeded()
 await assertContained(picker)
 for(const direction of ['ltr','rtl'] as const){
  await page.evaluate(dir=>document.documentElement.dir=dir,direction)
  const adornment=await picker.evaluate(input=>{
   const style=getComputedStyle(input),field=input.parentElement!,chevron=field.querySelector('span[aria-hidden=true]')!,r=input.getBoundingClientRect(),c=chevron.getBoundingClientRect()
   return {direction:style.direction,alignment:style.textAlign,endPadding:parseFloat(style.paddingInlineEnd),startPadding:parseFloat(style.paddingInlineStart),adornmentAtEnd:style.direction==='rtl'?c.left-r.left<r.width/2:r.right-c.right<r.width/2}
  })
  expect(adornment.direction).toBe(direction)
  expect(['start',direction==='rtl'?'right':'left']).toContain(adornment.alignment)
  expect(adornment.endPadding).toBeGreaterThan(adornment.startPadding)
  expect(adornment.adornmentAtEnd).toBe(true)
 }
 await picker.fill('French')
 const popup=page.getByRole('listbox',{name:'Recipe name language'})
 await expect(popup).toBeVisible()
 await assertContained(popup)
 await picker.press('ArrowDown')
 await picker.press('Enter')
 await expect(picker).toHaveValue(/français/i)
 await expect(popup).not.toBeVisible()
 await draft.getByRole('button',{name:'Cancel',exact:true}).click()
 const question=page.getByRole('dialog',{name:'Close without saving?'})
 await expect(question).toBeVisible()
 await assertContained(question)
 await question.getByRole('button',{name:"Don't save"}).click()
 await expect(draft).not.toBeVisible()
 await nav(page).getByRole('button',{name:'Recipes',exact:true}).click()
 await page.route('https://vector.openstreetmap.org/**',route=>route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)}))
 await page.route('https://overpass.private.coffee/**',route=>route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}}))
 await page.route('https://ovp.dresel.systems/**',route=>route.fulfill({status:503}))
 await page.evaluate(()=>document.documentElement.style.fontSize='100%')
 for(const direction of ['rtl','ltr'] as const){
  await page.evaluate(dir=>document.documentElement.dir=dir,direction)
  const map=page.getByRole('button',{name:'Map',exact:true})
  await expect(map.locator('svg[data-directional-icon]')).toHaveCount(0)
  await map.click()
  const back=page.getByRole('button',{name:'Back to section',exact:true})
  await expect(back).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('dir',direction)
  await expect(page.locator('html')).toHaveAttribute('lang','en')
  const arrow=back.locator('svg[data-directional-icon=back]')
  await expect(arrow).toHaveCSS('direction',direction)
  const matrix=await arrow.evaluate(icon=>{
   const transform=getComputedStyle(icon).transform
   return transform==='none'?1:new DOMMatrix(transform).a
  })
  expect(matrix).toBe(direction==='rtl'?-1:1)
  await back.click()
  await expect(page.getByRole('heading',{name:'Recipes',level:1,exact:true})).toBeVisible()
 }
 await expect(page.locator('html')).toHaveAttribute('dir','ltr')
 await expect(page.locator('html')).toHaveAttribute('lang','en')
 expect(await records(page)).toEqual(before)
})

test('English support consent and local diagnostics report hide exception secrets and do not change culinary data',async({page})=>{
 await prepare(page)
 const before=await records(page)
 await page.evaluate(()=>{
  window.dispatchEvent(new ErrorEvent('error',{message:'SYNTHETIC_PRIVATE_EXCEPTION',error:new Error('SYNTHETIC_PRIVATE_EXCEPTION')}))
 })
 await page.getByRole('button',{name:'Settings',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Settings'})
 await settings.getByText('Support and user agreement',{exact:true}).click()
 await expect(settings).toContainText('The app does not send the report automatically.')
 await expect(settings).toContainText('the developer receives the information you provide and the sender address')
 await settings.getByRole('button',{name:'Report an error',exact:true}).filter({hasText:'Report an error'}).click()
 const report=page.getByRole('dialog',{name:'Report an error',exact:true})
 await expect(report).toBeVisible()
 await expect(report).toContainText('Your email client does not attach the file automatically')
 await report.getByText('View report',{exact:true}).click()
 const preview=report.getByLabel('TXT report contents')
 await expect(preview).toContainText('More Food — diagnostic report (format 1)')
 await expect(preview).toContainText('uncaughtError')
 await expect(preview).not.toContainText('SYNTHETIC_PRIVATE_EXCEPTION')
 const heading=await preview.textContent()
 const json=JSON.parse(heading!.slice(heading!.indexOf('{\n')))
 expect(json.reportFormatVersion).toBe(1)
 expect(json.journal.records.some((row:{action:string})=>row.action==='uncaughtError')).toBe(true)
 // The technical incident remains a visible top-layer notification in
 // the report modal. Dismissing it never submits, sends or deletes data.
 const technical=report.locator('[data-notice-visible=true]').filter({hasText:'A technical error occurred.'})
 await expect(technical).toBeVisible()
 await technical.getByRole('button',{name:'Close notification',exact:true}).click()
 await expect(technical).toHaveCount(0)
 await report.getByRole('button',{name:'Cancel',exact:true}).click()
 await expect(report).not.toBeVisible()
 await settings.getByRole('button',{name:'Close settings'}).click()
 expect(await records(page)).toEqual(before)
})
