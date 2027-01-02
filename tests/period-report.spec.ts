import {expect,test,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import type {MealPlanRecord} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'
const total=(known:number|null,estimated=false):NutrientTotal=>known===null?{known:0,knownItems:0,missingItems:1,status:'unknown',estimated:false}:{known,knownItems:1,missingItems:0,status:'complete',estimated}
const entry=(id:string,date:string,kcal:number|null,eatServings=1,cookServings=0,status:MealPlanRecord['status']='cooked'):MealPlanRecord=>({
 id,date,actualDate:status==='cooked'?date:undefined,recipeId:'recipe-'+id,eatServings,cookServings,status,
 snapshot:{servings:1,items:[],title:'PRIVATE TITLE '+id,perServing:{kcal:total(kcal),proteinG:total(10),fatG:total(2),carbsG:total(20)}}
})
const records=[entry('known','2026-12-28',200,1,2),entry('zero','2026-12-29',0),entry('partial1','2026-12-30',300),entry('partial2','2026-12-30',null),entry('cook-only','2026-12-29',400,0,3),entry('future','2026-12-31',500),entry('planned','2026-12-30',500,1,0,'planned')]
const root=(page:Page)=>page.getByRole('region',{name:'Итоги',exact:true})
const image=(page:Page)=>root(page).getByTestId('period-report-preview')
async function open(page:Page,fixture=true,time=new Date('2026-12-30T10:00:00Z'),kind='Неделя'){
 await page.clock.setFixedTime(time)
 await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))
 await page.goto('./')
 await expect(page.getByRole('region',{name:'КБЖУ за день'})).toBeVisible()
 if(fixture)await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,tx=db.transaction('mealPlans','readwrite');for(const row of rows)tx.objectStore('mealPlans').add(row);tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}}
 }),records)
 if(fixture){await page.reload();await expect(page.getByRole('region',{name:'КБЖУ за день'})).toBeVisible()}
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Графики',exact:true}).click()
 await selectReport(page,kind)
}
async function selectReport(page:Page,kind:string){
 await page.getByRole('region',{name:'Графики рациона'}).getByRole('button',{name:kind,exact:true}).click()
 await page.getByRole('button',{name:'Итоги',exact:true}).click()
 await expect(root(page).getByRole('button',{name:'Скачать'})).toBeEnabled()
}
const svg=async(page:Page)=>decodeURIComponent((await image(page).getAttribute('src'))!.split(',')[1]!)
async function actualData(page:Page){
 return page.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,names=['mealPlans','ingredients','products','recipes','stockLots','stockOperations','cookedBatches'],tx=db.transaction(names,'readonly'),all=names.map(name=>[name,tx.objectStore(name).getAll()] as const);tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(all.map(([name,rows])=>[name,rows.result])))};tx.onerror=()=>{db.close();reject(tx.error)}}
 }))
}
async function validatePng(bytes:Buffer,page:Page){
 expect(bytes.subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]))
 expect(bytes.readUInt32BE(16)).toBe(1080);expect(bytes.readUInt32BE(20)).toBe(1920)
 // Decode actual exported file and check opaque background, brand tile and meaningful
 // pixel variety in report's text/chart bands, not merely a PNG header.
 const decoded=await page.evaluate(async base64=>{
  const img=new Image();img.src='data:image/png;base64,'+base64;await img.decode()
  const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight
  const ctx=canvas.getContext('2d')!;ctx.drawImage(img,0,0)
  const pixel=(x:number,y:number)=>Array.from(ctx.getImageData(x,y,1,1).data)
  const diversity=(x:number,y:number,w:number,h:number)=>{const data=ctx.getImageData(x,y,w,h).data,colors=new Set<string>();for(let i=0;i<data.length;i+=4)colors.add(data[i]+','+data[i+1]+','+data[i+2]+','+data[i+3]);return colors.size}
  return {width:img.naturalWidth,height:img.naturalHeight,background:pixel(0,0),brand:pixel(72,72),title:diversity(48,175,850,70),chart:diversity(48,1100,980,400)}
 },bytes.toString('base64'))
 expect(decoded.width).toBe(1080);expect(decoded.height).toBe(1920)
 expect(decoded.background).toEqual([243,231,208,255]);expect(decoded.brand).toEqual([50,100,66,255])
 expect(decoded.title).toBeGreaterThan(20);expect(decoded.chart).toBeGreaterThan(20)
}
test('week and month preview are historical/private, navigation and actual PNG download offline',async({page,context,isMobile},info)=>{
 test.setTimeout(90000)
 if(isMobile)await page.setViewportSize({width:320,height:780})
 await open(page)
 const before=await actualData(page)
 expect(await svg(page)).toContain('3 из 3')
 expect(await svg(page)).toContain('100 ккал')
 expect(await svg(page)).toContain('≥300')
 expect(await svg(page)).not.toContain('PRIVATE TITLE')
 expect(await svg(page)).toContain('Период ещё продолжается')
 expect(await svg(page)).toContain('3 января 2027')
 await expect(root(page).getByRole('checkbox')).toHaveCount(0)
 await expect(root(page).getByRole('button',{name:'Предыдущий период'})).toHaveCount(0)
 await root(page).getByRole('button',{name:'Назад к графикам'}).click()
 await selectReport(page,'Месяц')
 expect(await svg(page)).toContain('Календарь записей')
 expect(await svg(page)).toContain('31 декабря 2026')
 await root(page).getByRole('button',{name:'Назад к графикам'}).click()
 await selectReport(page,'Неделя')
 await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:45000})
 await context.setOffline(true)
 const requests:string[]=[];page.on('request',req=>{if(/^https?:/.test(req.url()))requests.push(req.url())})
 const downloadPromise=page.waitForEvent('download')
 await root(page).getByRole('button',{name:'Скачать'}).click()
 const download=await downloadPromise
 expect(download.suggestedFilename()).toBe('more-food-week-2026-12-28.png')
 const file=await download.path();expect(file).not.toBeNull()
 const bytes=await readFile(file!)
 await validatePng(bytes,page)
 await download.saveAs(info.outputPath('week.png'))
 await info.attach('week.png',{body:bytes,contentType:'image/png'})
 await root(page).getByRole('button',{name:'Назад к графикам'}).click()
 await selectReport(page,'Месяц')
 const fullMonthPending=page.waitForEvent('download');await root(page).getByRole('button',{name:'Скачать'}).click()
 const fullMonth=await fullMonthPending;await fullMonth.saveAs(info.outputPath('month.png'))
 await validatePng(await readFile((await fullMonth.path())!),page)
 await expect(root(page).getByRole('checkbox')).toHaveCount(0)
 expect(await svg(page)).toContain('В среднем за день')
 expect(await svg(page)).toContain('Действия за период')
 expect(requests).toEqual([])
 expect(await actualData(page)).toEqual(before)
})
test('native PNG file share, cancellation, retry and unsupported download; no mutation',async({page})=>{
 await open(page)
 const before=await actualData(page)
 await page.evaluate(()=>{
  const state={mode:'cancel',calls:0,active:false,digest:'',file:null as null|{name:string;type:string;size:number}}
  Object.assign(window,{reportShare:state})
  Object.defineProperty(navigator,'canShare',{configurable:true,value:(data:ShareData)=>state.mode!=='unsupported'&&data.files?.length===1})
  Object.defineProperty(navigator,'share',{configurable:true,value:async(data:ShareData)=>{
   state.calls++;state.active=navigator.userActivation.isActive;const f=data.files![0]!;state.file={name:f.name,type:f.type,size:f.size}
   state.digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())),n=>n.toString(16).padStart(2,'0')).join('')
   if(state.mode==='cancel')throw new DOMException('Cancel','AbortError')
   if(state.mode==='error')throw new DOMException('Denied','NotAllowedError')
  }})
 })
 const share=root(page).getByRole('button',{name:'Поделиться',exact:true})
 await share.click()
 await expect(share).toBeEnabled()
 expect(await page.evaluate(()=>Reflect.get(window,'reportShare'))).toMatchObject({calls:1,active:true,file:{name:'more-food-week-2026-12-28.png',type:'image/png'}})
 await expect(page.getByText('Не удалось поделиться изображением.',{exact:false})).toHaveCount(0)
 await page.evaluate(()=>Reflect.get(window,'reportShare').mode='error')
 await share.click();await expect(page.getByRole('alert').filter({hasText:'Не удалось поделиться изображением.'})).toBeAttached()
 await page.evaluate(()=>Reflect.get(window,'reportShare').mode='success')
 await share.click();await expect(share).toBeEnabled()
 expect(await page.evaluate(()=>Reflect.get(window,'reportShare').calls)).toBe(3)
 await page.evaluate(()=>Reflect.get(window,'reportShare').mode='unsupported')
 const pending=page.waitForEvent('download');await share.click();const result=await pending
 expect(result.suggestedFilename()).toBe('more-food-week-2026-12-28.png')
 expect(createHash('sha256').update(await readFile((await result.path())!)).digest('hex')).toBe(await page.evaluate(()=>Reflect.get(window,'reportShare').digest))
 expect(await actualData(page)).toEqual(before)
})
test('preview controls and text are accessible at 200% and mobile/desktop, both themes',async({page,isMobile},info)=>{
 test.setTimeout(90000)
 await open(page,false)
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme)
  await page.addStyleTag({content:'html{font-size:200%}'})
  for(const width of isMobile?[320,360,393,430]:[1024]){
   await page.setViewportSize({width,height:850})
   await expect(root(page).getByRole('button',{name:'Скачать'})).toBeEnabled()
   const metrics=await root(page).evaluate(el=>({root:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth,buttons:[...el.querySelectorAll('button')].map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height})),img:el.querySelector('img')!.getBoundingClientRect().toJSON()}))
   expect(metrics.root).toBeLessThanOrEqual(metrics.viewport+1)
   expect(metrics.buttons.every(b=>b.height>=48&&b.width>=48)).toBe(true)
   expect(metrics.img.height/metrics.img.width).toBeCloseTo(1920/1080,1)
  }
  await expect(root(page).getByRole('checkbox')).toHaveCount(0)
  await root(page).getByText('Итоги текстом',{exact:true}).click()
  await expect(root(page).getByText('Нет данных · дней: 0').first()).toBeVisible()
  await root(page).getByText('Итоги текстом',{exact:true}).click()
  await info.attach(theme+'.png',{body:await page.screenshot({path:info.outputPath(theme+'.png')}),contentType:'image/png'})
 }
 await root(page).getByRole('button',{name:'Назад к графикам'}).click()
 await expect(page.getByRole('region',{name:'Графики рациона'})).toBeVisible()
 await expect(page.getByTestId('open-period-report')).toBeFocused()
})

test.describe('civil selected range',()=>{
 test.use({timezoneId:'Pacific/Kiritimati'})
 test('selected civil week, month, 90 days and custom dates',async({page})=>{
  await open(page,false,new Date('2024-02-29T10:30:00Z'))
  expect(await svg(page)).toContain('3 марта 2024')
  expect(await svg(page)).toContain('0 из 5')
  await root(page).getByRole('button',{name:'Назад к графикам'}).click()
  await selectReport(page,'Месяц')
  expect(await svg(page)).toContain('31 марта 2024')
  expect(await svg(page)).toContain('0 из 1')
  await root(page).getByRole('button',{name:'Назад к графикам'}).click()
  await selectReport(page,'90 дней')
  expect(await svg(page)).toContain('0 из 90')
  expect(await svg(page)).toContain('1 марта 2024')
  await root(page).getByRole('button',{name:'Назад к графикам'}).click()
  const charts=page.getByRole('region',{name:'Графики рациона'})
  await charts.getByRole('button',{name:'Свой период',exact:true}).click()
  await charts.locator('input[type=date]').nth(0).fill('2023-12-01')
  await charts.locator('input[type=date]').nth(1).fill('2024-02-29')
  await charts.getByRole('button',{name:'Применить',exact:true}).click()
  await page.getByRole('button',{name:'Итоги',exact:true}).click()
  await expect(root(page).getByRole('button',{name:'Скачать'})).toBeEnabled()
  expect(await svg(page)).toContain('1 декабря 2023')
  expect(await svg(page)).toContain('29 февраля 2024')
  expect(await svg(page)).toContain('0 из 91')
 })
})

test('owner-approved summary and download labels render in English through existing stable controls',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale:'en'})))
 await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z'))
 await page.goto('./')
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Charts',exact:true}).click()
 const opener=page.getByTestId('open-period-report')
 await expect(opener).toHaveText('Summary')
 await expect(opener).toBeEnabled()
 await opener.click()
 const report=page.getByTestId('analytics.report.screen')
 await expect(report).toHaveAccessibleName('Summary')
 await expect(report.getByRole('heading',{name:'Summary',exact:true})).toBeVisible()
 const download=report.getByTestId('analytics.report.save')
 await expect(download).toHaveText('Download')
 await expect(download).toBeEnabled()
 const pending=page.waitForEvent('download')
 await download.click()
 const file=await pending
 expect(file.suggestedFilename()).toMatch(/\.png$/)
 expect((await readFile((await file.path())!)).subarray(0,8)).toEqual(Buffer.from([137,80,78,71,13,10,26,10]))
})
