import {openAiImport} from './recipe-import-helper'
import {expect,test,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {openCatalogueCreate} from './catalogue-header-helper'
const SUPPORT_EMAIL='zyrmenbasyrbajruev@gmail.com'
const INCIDENT_KEY='more-food:diagnostics:incident:v1:'

const modal=(page:Page)=>page.getByRole('dialog',{name:'Сообщить об ошибке',exact:true})
const settings=(page:Page)=>page.getByRole('dialog',{name:'Настройки',exact:true})
const action=(page:Page)=>page.locator('[data-notification-host]').getByRole('button',{name:'Сообщить об ошибке',exact:true})
async function open(page:Page){
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))
 })
 await page.goto('./')
 await expect(page.getByRole('region',{name:'Дневной прогресс КБЖУ'})).toBeVisible()
}
async function showSettings(page:Page){
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 await expect(settings(page)).toBeVisible()
}
async function readReport(page:Page){
 const pending=page.waitForEvent('download')
 await modal(page).getByRole('button',{name:'1. Скачать отчёт',exact:true}).click()
 const file=await pending
 expect(file.suggestedFilename()).toMatch(/^more-food-error-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.txt$/)
 const bytes=await readFile((await file.path())!),text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 expect(text).toContain('More Food — диагностический отчёт')
 const parsed=JSON.parse(text.slice(text.indexOf('{\n')))
 return {text,parsed,name:file.suggestedFilename()}
}
async function actualData(page:Page){
 return page.evaluate(()=>new Promise<unknown>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,names=['mealPlans','ingredients','products','recipes','stockLots','stockOperations','cookedBatches'],tx=db.transaction(names,'readonly'),all=names.map(name=>[name,tx.objectStore(name).getAll()] as const);tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(all.map(([name,rows])=>[name,rows.result])))};tx.onerror=()=>{db.close();reject(tx.error)}}
 }))
}
test('global technical notify opens exact private incident; offline TXT, explicit mailto/copy, late recovery and clear',async({page,context,isMobile},info)=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await open(page)
 const before=await actualData(page)
 await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:45000})
 await page.evaluate(()=>{
  const error=new TypeError('PRIVATE_SECRET https://private.test/SECRET_TOKEN')
  error.stack='TypeError: PRIVATE_SECRET\n at disclose (https://private.test/SECRET_TOKEN:4:2)'
  window.dispatchEvent(new ErrorEvent('error',{error,message:'SECRET_RAW_MESSAGE',filename:'https://private.test/SECRET_TOKEN',lineno:4,colno:2}))
  window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection',{promise:Promise.resolve(),reason:error}))
 })
 await expect(action(page)).toBeVisible()
 await action(page).click()
 await expect(modal(page)).toBeVisible()
 await expect(action(page)).toHaveCount(0)
 await expect(modal(page)).toContainText('Неожиданная ошибка')
 await expect(modal(page)).toContainText('30.12.2026, 10:00:00')
 await modal(page).getByText('Посмотреть отчёт',{exact:true}).click()
 const preview=modal(page).getByLabel('Содержимое TXT-отчёта')
 await expect(preview).toContainText('uncaughtError')
 expect(await preview.textContent()).not.toMatch(/PRIVATE_SECRET|SECRET_TOKEN|SECRET_RAW_MESSAGE|private.test/)
 const requests:string[]=[];page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())})
 await context.setOffline(true)
 await modal(page).getByLabel('Что происходило').fill('Проверил & сохранил?')
 const download=await readReport(page)
 expect(download.parsed.primaryError.action).toBe('uncaughtError')
 expect(download.parsed.primaryError.errorCode).toBe('unknown')
 expect(download.parsed.journal.records.filter((r:{status:string;action:string})=>r.status==='error'&&['uncaughtError','unhandledRejection'].includes(r.action))).toHaveLength(1)
 expect(download.parsed.windowStartUtc).toBe('2026-12-30T09:00:00.000Z')
 expect(download.parsed.windowEndUtc).toBe('2026-12-30T10:00:00.000Z')
 expect(download.text).not.toMatch(/PRIVATE_SECRET|SECRET_TOKEN|SECRET_RAW_MESSAGE|Проверил/)
 await info.attach('synthetic-error.txt',{body:download.text,contentType:'text/plain'})
 const mail=modal(page).getByRole('link',{name:'2. Открыть почту',exact:true}),href=(await mail.getAttribute('href'))!,uri=new URL(href)
 expect(uri.pathname).toBe(SUPPORT_EMAIL)
 expect(uri.searchParams.get('subject')).toBe('[More Food] Сообщение об ошибке — unknown')
 expect(uri.searchParams.get('body')).toContain('Проверил & сохранил?')
 expect(uri.searchParams.get('body')).toContain(download.name)
 expect(uri.searchParams.get('body')).not.toMatch(/schemaVersion|PRIVATE_SECRET|SECRET_TOKEN/)
 // Observe the explicit navigation intent without opening a real mail client.
 await page.evaluate(()=>{
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{Reflect.set(window,'copiedSupport',text)}}})
  document.addEventListener('click',event=>{const link=(event.target as Element).closest('a[href^="mailto:"]');if(link){event.preventDefault();Reflect.set(window,'mailIntent',{trusted:event.isTrusted,href:link.getAttribute('href')})}},true)
 })
 await mail.click()
 expect(await page.evaluate(()=>Reflect.get(window,'mailIntent'))).toEqual({trusted:true,href})
 await expect(modal(page).getByLabel('Текст письма')).toBeVisible()
 await modal(page).getByRole('button',{name:'Копировать текст'}).click()
 expect(await page.evaluate(()=>Reflect.get(window,'copiedSupport'))).toBe(uri.searchParams.get('body'))
 expect(requests).toEqual([])
 expect(await actualData(page)).toEqual(before)
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(modal(page)).not.toBeVisible()
 await context.setOffline(false)
 await page.clock.setFixedTime(new Date('2026-12-30T12:00:00Z'))
 await page.reload()
 await showSettings(page)
 await settings(page).getByRole('button',{name:'Сообщить об ошибке',exact:true}).click()
 const manual=await readReport(page)
 expect(manual.parsed.primaryError).toBeNull()
 expect(manual.parsed.windowEndUtc).toBe('2026-12-30T12:00:00.000Z')
 expect(manual.parsed.journal.records.some((r:{action:string})=>r.action==='uncaughtError')).toBe(false)
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await settings(page).getByRole('button',{name:'Последняя техническая ошибка'}).click()
 const late=await readReport(page)
 expect(late.parsed.primaryError.eventId).toBe(download.parsed.primaryError.eventId)
 expect(late.parsed.windowEndUtc).toBe(download.parsed.windowEndUtc)
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await settings(page).getByText('Поддержка и пользовательское соглашение',{exact:true}).click()
 await expect(settings(page).getByRole('link',{name:SUPPORT_EMAIL})).toHaveAttribute('href','mailto:'+SUPPORT_EMAIL)
 await expect(settings(page)).toContainText('Приложение не отправляет отчёт автоматически')
 await settings(page).getByRole('button',{name:'Очистить журнал',exact:true}).click()
 await page.getByRole('dialog',{name:'Очистить диагностический журнал?'}).getByRole('button',{name:'Очистить',exact:true}).click()
 await expect(settings(page).getByRole('button',{name:'Последняя техническая ошибка'})).toHaveCount(0)
 expect(await page.evaluate(key=>Object.keys(localStorage).filter(k=>k.startsWith(key)),INCIDENT_KEY)).toEqual([])
})
for(const failure of ['rejection','http','timeout'] as const)test('public JSON network '+failure+' is actionable without exposing URL/payload or changing draft',async({page})=>{
 test.setTimeout(70000)
 await open(page)
 const secretUrl='https://recipes.example.org/PRIVATE_TOKEN.json'
 await page.route('https://recipes.example.org/**',async route=>{
  if(failure==='rejection'){await route.abort('failed');return}
  if(failure==='timeout'){await new Promise(resolve=>setTimeout(resolve,16500));try{await route.abort()}catch{/* client timeout already cancelled */};return}
  await route.fulfill({status:503,headers:{'access-control-allow-origin':'*','x-private':'SECRET_HEADER'},body:'SECRET_RESPONSE'})
 })
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 await page.getByRole('button',{name:/^Мои рецепты/}).click()
 const importer=await openAiImport(page)
 await importer.getByRole('button',{name:'По публичной ссылке'}).click()
 await importer.getByLabel('Публичная ссылка JSON').fill(secretUrl)
 const before=await actualData(page)
 await importer.getByRole('button',{name:'Загрузить JSON',exact:true}).click()
 await expect(action(page)).toBeVisible({timeout:25000})
 await action(page).click()
 await expect(modal(page)).toBeVisible()
 const {text,parsed}=await readReport(page)
 expect(parsed.primaryError).toMatchObject({category:'recipes',action:'import',errorCode:failure==='rejection'?'network':failure==='http'?'unavailable':'timeout'})
 if(failure==='http')expect(parsed.primaryError.context.httpStatus).toBe(503)
 expect(text).not.toMatch(/PRIVATE_TOKEN|SECRET_HEADER|SECRET_RESPONSE|recipes.example.org/)
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(importer.getByLabel('Публичная ссылка JSON')).toHaveValue(secretUrl)
 expect(await actualData(page)).toEqual(before)
})
test('emergency React render failure works without ordinary providers',async({page})=>{
 await page.addInitScript(()=>{
  const match=window.matchMedia.bind(window)
  window.matchMedia=query=>{if(query==='(display-mode: standalone)')throw new TypeError('PRIVATE_RENDER_SECRET');return match(query)}
 })
 await page.goto('./')
 await expect(page.getByRole('heading',{name:'Не удалось открыть приложение'})).toBeVisible()
 await page.getByRole('button',{name:'Сообщить об ошибке',exact:true}).click()
 await expect(modal(page)).toBeVisible()
 const {text,parsed}=await readReport(page)
 expect(parsed.primaryError.action).toBe('boundaryError')
 expect(text).not.toContain('PRIVATE_RENDER_SECRET')
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(page.getByRole('button',{name:'Перезагрузить'})).toBeVisible()
})
test('storage failure, expected cancel, accessible report under zoom and both themes',async({page,isMobile},info)=>{
 test.setTimeout(60000)
 await page.addInitScript(()=>{
  const original=Storage.prototype.setItem
  Storage.prototype.setItem=function(key,value){if(key.startsWith('more-food:diagnostics:v2:')||key.startsWith('more-food:diagnostics:incident:'))throw new DOMException('PRIVATE_QUOTA','QuotaExceededError');return original.call(this,key,value)}
 })
 await open(page)
 await page.evaluate(()=>window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection',{promise:Promise.resolve(),reason:new DOMException('PRIVATE_ABORT','AbortError')})))
 await expect(action(page)).toHaveCount(0)
 await page.evaluate(()=>window.dispatchEvent(new ErrorEvent('error',{error:new Error('PRIVATE_FAILURE')})))
 await expect(action(page)).toBeVisible()
 await action(page).click()
 await expect(modal(page)).toContainText('Журнал может быть неполным')
 const report=await readReport(page)
 expect(report.parsed.storageAvailable).toBe(false)
 expect(report.text).not.toMatch(/PRIVATE_FAILURE|PRIVATE_ABORT|PRIVATE_QUOTA/)
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme)
  await page.addStyleTag({content:'html{font-size:200%}'})
  for(const width of isMobile?[320,360,393,430]:[1024]){
   await page.setViewportSize({width,height:800})
   const geometry=await modal(page).evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,root:document.documentElement.clientWidth,buttons:[...el.querySelectorAll('button,a[href^="mailto:"]')].filter(b=>b.getBoundingClientRect().height>0&&!b.closest('details:not([open])')).map(b=>({h:b.getBoundingClientRect().height,w:b.getBoundingClientRect().width}))}))
   expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1)
   expect(geometry.buttons.filter(b=>b.h>=48).length).toBeGreaterThan(0)
  }
  await info.attach(theme+'.png',{body:await page.screenshot({path:info.outputPath(theme+'.png')}),contentType:'image/png'})
 }
})

test('real unhandled promise rejection and required script load error have separate private incidents',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-12-30T10:00:00Z'))
 await open(page)
 await page.evaluate(()=>{void Promise.reject(new Error('PRIVATE_REJECTION'))})
 await expect(action(page)).toBeVisible()
 await action(page).click()
 const first=await readReport(page)
 expect(first.parsed.primaryError.action).toBe('unhandledRejection')
 expect(first.text).not.toContain('PRIVATE_REJECTION')
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(action(page)).toHaveCount(0)
 await page.clock.setFixedTime(new Date('2026-12-30T10:00:10Z'))
 await page.route('**/assets/PRIVATE_RESOURCE.js',route=>route.abort('failed'))
 await page.evaluate(()=>{const script=document.createElement('script');script.src='/assets/PRIVATE_RESOURCE.js';document.head.append(script)})
 await expect(action(page)).toBeVisible()
 await action(page).click()
 const second=await readReport(page)
 expect(second.parsed.primaryError.action).toBe('resourceError')
 expect(second.parsed.primaryError.eventId).not.toBe(first.parsed.primaryError.eventId)
 expect(second.text).not.toContain('PRIVATE_RESOURCE')
})

test('real catalogue write failure attaches one technical action, while validation stays ordinary and draft survives',async({page})=>{
 await open(page)
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
 await openCatalogueCreate(page,'ingredient')
 const editor=page.getByRole('dialog',{name:'Новый ингредиент',exact:true})
 await editor.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(action(page)).toHaveCount(0)
 await page.locator('[data-notification-host]').getByRole('button',{name:'Закрыть уведомление'}).click()
 await editor.getByLabel('Название',{exact:true}).fill('PRIVATE_INGREDIENT')
 const before=await actualData(page)
 await page.evaluate(()=>{
  const original=IDBObjectStore.prototype.put
  IDBObjectStore.prototype.put=function(...args:Parameters<IDBObjectStore['put']>){if(this.name==='ingredients')throw new DOMException('PRIVATE_QUOTA_FAILURE','QuotaExceededError');return original.apply(this,args)}
  Reflect.set(window,'restoreDiagnosticPut',()=>{IDBObjectStore.prototype.put=original})
 })
 await editor.getByRole('button',{name:'Сохранить',exact:true}).click()
 const host=page.locator('[data-notification-host]')
 await expect(host.locator('[data-notice-id]')).toHaveCount(1)
 await expect(host.getByTestId('shared.notice.action')).toHaveCount(1)
 const frame=await editor.boundingBox()
 if(!await action(page).isVisible()){
  const disclosure=host.getByTestId('shared.notice.expand')
  await expect(disclosure).toHaveAttribute('aria-expanded','false')
  await expect.poll(()=>disclosure.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit)})).toBe(true)
  await disclosure.click()
  await expect(disclosure).toHaveAttribute('aria-expanded','true')
 }
 await expect(action(page)).toHaveCount(1)
 await action(page).scrollIntoViewIfNeeded()
 await expect.poll(()=>action(page).evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit)})).toBe(true)
 expect(Math.max(...Object.entries((await editor.boundingBox())!).map(([key,value])=>Math.abs(value-frame![key as keyof typeof frame]!)))).toBeLessThanOrEqual(1)
 await action(page).click()
 await expect(modal(page)).toBeVisible()
 await expect(action(page)).toHaveCount(0)
 const {text,parsed}=await readReport(page)
 expect(parsed.primaryError.errorCode).toBe('storage_unavailable')
 expect(text).not.toMatch(/PRIVATE_INGREDIENT|PRIVATE_QUOTA_FAILURE/)
 await modal(page).getByRole('button',{name:'Отмена',exact:true}).click()
 await page.evaluate(()=>Reflect.get(window,'restoreDiagnosticPut')())
 await expect(editor.getByLabel('Название',{exact:true})).toHaveValue('PRIVATE_INGREDIENT')
 expect(await actualData(page)).toEqual(before)
})
