import {expect,test,type Page} from '@playwright/test'

async function snapshot(page:Page){return page.evaluate(()=>new Promise<Record<string,number>>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,names=Array.from(db.objectStoreNames),tx=db.transaction(names,'readonly'),counts=names.map(name=>tx.objectStore(name).count())
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((name,i)=>[name,counts[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
const cue=(page:Page)=>page.getByRole('complementary',{name:'Добро пожаловать в More Food'})
async function settings(page:Page){await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click();return page.getByRole('dialog',{name:'Настройки'})}

test('fresh cue is nonblocking, opt-in tour navigates nine anchors without writes or opening optional screens',async({page,context,isMobile},info)=>{
 test.setTimeout(60000)
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const requests:string[]=[]
 context.on('request',r=>requests.push(r.url()))
 await page.goto('./')
 await expect(cue(page)).toBeVisible()
 expect(await page.locator('dialog[open]').count()).toBe(0)
 await page.screenshot({path:info.outputPath('welcome.png')})
 const before=await snapshot(page),networkBefore=requests.length
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await cue(page).getByRole('button',{name:'Начать обзор'}).click()
 const dialog=page.locator('dialog[open]')
 const titles=['Рацион','Сканер','Продукты','Рецепты','Закупки','Графики','Карта','Уведомления','Настройки']
 for(let i=0;i<titles.length;i++){
  await expect(dialog).toHaveCount(1)
  await expect(dialog.getByRole('heading',{name:titles[i],exact:true})).toBeFocused()
  await expect(dialog.getByText('Шаг '+(i+1)+' из '+titles.length)).toBeVisible()
  expect(await dialog.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.top>=0&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1})).toBe(true)
  if(i===0){
   await page.screenshot({path:info.outputPath('tour-first.png')})
   if(!isMobile){const ring=dialog.getByTestId('tour-spotlight');await expect(ring).toBeVisible();expect(await ring.evaluate(el=>{const a=document.querySelector('[data-testid="tour-calendar-title"]')!.getBoundingClientRect(),b=el.getBoundingClientRect();return Math.abs(b.left-(a.left-3))<1&&Math.abs(b.top-(a.top-3))<1})).toBe(true)}
   await page.keyboard.press('Tab');expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true)
   await page.keyboard.press('Tab');expect(await dialog.evaluate(el=>el.contains(document.activeElement))).toBe(true)
  }
  if(titles[i]==='Уведомления'&&!isMobile){const ring=dialog.getByTestId('tour-spotlight');await expect(ring).toBeVisible();expect(await ring.evaluate(el=>{const a=document.querySelector('[data-testid="tour-notifications"]')!.getBoundingClientRect(),b=el.getBoundingClientRect();return Math.abs(b.left-(a.left-3))<1&&Math.abs(b.top-(a.top-3))<1})).toBe(true)}
  if(i===1){await dialog.getByRole('button',{name:'Назад'}).click();await expect(dialog.getByRole('heading',{name:'Рацион'})).toBeFocused();await dialog.getByRole('button',{name:'Далее'}).click()}
  await dialog.getByRole('button',{name:i===titles.length-1?'Готово':'Далее'}).click()
 }
 await expect(dialog).toHaveCount(0);await expect(page.getByTestId('tour-scanner')).toBeFocused()
 expect(await snapshot(page)).toEqual(before)
 expect(requests.slice(networkBefore).filter(url=>!url.startsWith(new URL(page.url()).origin+'/'))).toEqual([])
 await expect(page.getByRole('heading',{name:'Рацион',exact:true,level:1})).toBeVisible()
 await page.reload();await expect(page.getByTestId('tour-scanner')).toBeEnabled();await expect(cue(page)).toHaveCount(0)
 const panel=await settings(page);await panel.getByRole('button',{name:'Повторить обзор'}).click()
 await expect(page.locator('dialog[open]').getByText('Шаг 1 из '+titles.length)).toBeVisible()
 await page.keyboard.press('Escape');await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test('skipping cue survives reload and old populated database without marker never auto welcomes',async({page})=>{
 await page.goto('./');await expect(cue(page)).toBeVisible();await cue(page).getByRole('button',{name:'Пропустить обзор'}).click()
 await expect(cue(page)).toHaveCount(0);await page.reload();await expect(page.getByTestId('tour-scanner')).toBeEnabled();await expect(cue(page)).toHaveCount(0)
 await page.evaluate(()=>localStorage.removeItem('more-food:onboarding:v1'))
 await page.reload();await expect(page.getByTestId('tour-scanner')).toBeEnabled();await expect(cue(page)).toHaveCount(0)
})

test.describe('first-run scanner and map safety',()=>{
 test.use({serviceWorkers:'block'})
 test('pending lazy scanner prevents onboarding until it is closed',async({page,context})=>{
  let release!:()=>void,seen!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve}),started=new Promise<void>(resolve=>{seen=resolve})
  await context.route('**/SmartScannerFlow-*.js',async route=>{seen();await gate;await route.continue()})
  await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.goto('./');await expect(cue(page)).toBeVisible()
  try{
   await page.getByTestId('tour-scanner').click();await started
   await expect(cue(page)).toHaveCount(0)
   const panel=await settings(page)
   await expect(panel.getByRole('button',{name:'Повторить обзор'})).toBeDisabled()
   await panel.getByRole('button',{name:'Закрыть настройки'}).click()
  }finally{release()}
  const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
  await expect(scanner).toBeVisible()
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await expect(cue(page)).toBeVisible()
 })
 test('restart from map uses real map heading rather than Back button, without opening another screen',async({page,context})=>{
  // Block optional map tile/restaurant endpoints; the test checks the real
  // local map heading and tour only, never external map data.
  await context.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')?route.continue():route.abort())
  await page.goto('./');await expect(cue(page)).toBeVisible()
  await cue(page).getByRole('button',{name:'Пропустить обзор'}).click()
  await page.getByRole('button',{name:'Карта',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
  await expect(page.getByRole('button',{name:'Назад к разделу'})).not.toHaveAttribute('data-testid','tour-map')
  await expect(page.getByTestId('tour-map')).toHaveRole('heading')
  const panel=await settings(page);await panel.getByRole('button',{name:'Повторить обзор'}).click()
  const dialog=page.locator('dialog[open]')
  for(let i=0;i<6;i++)await dialog.getByRole('button',{name:'Далее'}).click()
  await expect(dialog.getByRole('heading',{name:'Карта'})).toBeFocused()
  await dialog.getByRole('button',{name:'Пропустить'}).click()
  await expect(page.getByRole('heading',{name:'Карта',level:1})).toBeVisible()
 })
})
