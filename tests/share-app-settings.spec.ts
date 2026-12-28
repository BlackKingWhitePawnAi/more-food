import {expect,test,type Page} from '@playwright/test'

const url='https://blackkingwhitepawnai.github.io/more-food/'
async function snapshot(page:Page){
 return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const open=indexedDB.open('more-food')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,names=Array.from(db.objectStoreNames),tx=db.transaction(names,'readonly'),rows=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,rows[i]!.result])))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

for(const mode of ['native','cancel','unsupported','error','denied'] as const){
 test('share app from settings: '+mode,async({page,isMobile})=>{
  await page.addInitScript(mode=>{
   const calls={share:[] as ShareData[],copy:[] as string[]}
   Object.defineProperty(window,'__shareCalls',{value:calls})
   Object.defineProperty(navigator,'share',{configurable:true,value:mode==='unsupported'||mode==='denied'?undefined:async(data:ShareData)=>{
    calls.share.push(data)
    if(mode==='cancel')throw new DOMException('Cancelled','AbortError')
    if(mode==='error')throw new DOMException('Unavailable','NotAllowedError')
   }})
   Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{
    calls.copy.push(text)
    if(mode==='denied')throw new DOMException('Denied','NotAllowedError')
   }}})
  },mode)
  await page.goto('./?private=never-share')
  await expect(page.getByTestId('tour-scanner')).toBeEnabled()
  if(isMobile)await page.setViewportSize({width:320,height:700})
  await page.evaluate(()=>document.documentElement.style.fontSize='200%')
  const before=await snapshot(page)
  const requests:string[]=[]
  page.on('request',request=>{if(!request.url().startsWith(new URL(page.url()).origin))requests.push(request.url())})
  await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
  const settings=page.getByRole('dialog',{name:'Настройки'})
  const trigger=settings.getByRole('button',{name:'Поделиться приложением',exact:true})
  await expect(trigger).toBeVisible()
  await trigger.click()
  await expect(trigger).toBeEnabled()
  const calls=await page.evaluate(()=>Reflect.get(window,'__shareCalls'))
  expect(calls.share).toEqual(mode==='native'||mode==='cancel'||mode==='error'?[{title:'More Food',url}]:[])
  expect(calls.copy).toEqual(mode==='unsupported'||mode==='error'||mode==='denied'?[url]:[])
  const manual=settings.getByRole('textbox',{name:'Ссылка на приложение'})
  if(mode==='denied'){
   await expect(manual).toHaveValue(url)
   await manual.focus()
   expect(await manual.evaluate(el=>(el as HTMLInputElement).readOnly)).toBe(true)
   await expect(settings.locator('[data-notification-host]')).toContainText('Не удалось скопировать ссылку. Скопируйте её вручную.')
  }else await expect(manual).toHaveCount(0)
  if(mode==='unsupported'||mode==='error')await expect(settings.locator('[data-notification-host]')).toContainText('Ссылка на приложение скопирована.')
  if(mode==='cancel')await expect(settings.getByText('Ссылка на приложение скопирована.',{exact:true})).toHaveCount(0)
  expect(await snapshot(page)).toEqual(before)
  expect(requests).toEqual([])
  expect(await settings.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 })
}
