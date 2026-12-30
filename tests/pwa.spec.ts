import {releaseVersion} from './release-version-helper'
import {discardChangedDraft} from './question-helper'
import { presentBarcode, scanCamera } from './barcode-camera-helper'
import { holdIngredientWrite, holdCookedBatchWrite } from './idb-write-lock'
import { chooseIngredient } from './search-select-helper'
import { expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import type { AddressInfo } from 'node:net'

async function ready(page: Page) {
  await expect(page.getByTestId('pwa-status')).toContainText(/Офлайн-доступ готов|Без сети/,{timeout:30000})
  await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
}
async function addProduct(page:Page,name:string) {
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:'Добавить товар'}).click()
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill(name)
  await page.getByLabel('Размер упаковки').fill('800')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText(name,{exact:true})).toBeVisible()
}
async function cacheNames(page:Page){return page.evaluate(()=>caches.keys())}
async function seedReadyBatchForUpdate(page:Page){
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('cookedBatches','readwrite')
   const now=new Date(),today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')
   const known={known:100,status:'complete',knownItems:1,missingItems:0,estimated:false}
   tx.objectStore('cookedBatches').put({id:'pwa-ready-batch',recipeId:'pwa-ready-batch',sharedFrom:'pwa-test',snapshot:{title:'Готовая партия перед обновлением',servings:1,items:[],perServing:{kcal:known,proteinG:known,fatG:known,carbsG:known}},producedServings:2,remainingServings:2,cookedDate:today})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 await page.reload();await ready(page)
 await expect(page.getByTestId('ready-food-card').filter({hasText:'Готовая партия перед обновлением'})).toBeVisible()
}

for(const base of ['http://127.0.0.1:4173/','http://127.0.0.1:4174/more-food/']) {
  test('PWA cold offline CRUD, manifest, licenses and lazy cache boundary '+base,async({page,context})=>{
    await page.goto(base);await ready(page)
    const metadata=await page.evaluate(async()=>{
      const manifest=await (await fetch('manifest.webmanifest')).json()
      const registration=await navigator.serviceWorker.getRegistration()
      return {manifest,scope:registration?.scope}
    })
    expect(metadata.scope).toBe(base)
    expect(metadata.manifest.start_url).toBe('./')
    expect(metadata.manifest.scope).toBe('./')
    expect(metadata.manifest.display).toBe('standalone')
    expect(metadata.manifest.icons.map((x:{sizes:string})=>x.sizes)).toEqual(['192x192','512x512','512x512'])
    await addProduct(page,'PWA before offline')
    const cacheBefore=await page.evaluate(async()=>{
      const names=await caches.keys()
      const keys=(await Promise.all(names.map(async name=>(await (await caches.open(name)).keys()).map(r=>r.url)))).flat()
      const config=JSON.parse((await(await fetch('sw.js')).text()).split('\n')[0]!.slice('const BUILD = '.length,-1))
      const wasm=Object.keys(config.lazy).find((p:string)=>p.endsWith('.wasm'))!
      return {names,keys,wasm}
    })
    expect(cacheBefore.keys.some(x=>x.includes('.wasm')||x.includes('/ocr/lang/'))).toBe(false)
    expect(cacheBefore.keys.some(x=>x.endsWith('/licenses/index.html'))).toBe(true)
    // First-use binary fetch is permitted and cached; an arbitrary URL is not.
    const warm=await page.evaluate(async ({wasm})=>{
      const res=await fetch(wasm);await res.arrayBuffer()
      await fetch('not-an-application-asset?x=1').catch(()=>undefined)
      return {ok:res.ok,keys:(await Promise.all((await caches.keys()).map(async n=>(await (await caches.open(n)).keys()).map(r=>r.url)))).flat()}
    },cacheBefore)
    expect(warm.ok).toBe(true)
    expect(warm.keys).toContain(base+cacheBefore.wasm)
    expect(warm.keys.some(x=>x.includes('not-an-application-asset'))).toBe(false)
    await context.setOffline(true);await page.close()
    const reopened=await context.newPage()
    await reopened.goto(base);await ready(reopened)
    await expect(reopened.getByTestId('pwa-status')).toContainText('Без сети')
    await reopened.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await reopened.getByRole('button',{name:/^Товары \(/}).click()
    await expect(reopened.getByText('PWA before offline',{exact:true})).toBeVisible()
    await addProduct(reopened,'PWA offline create')
    const warmed=await reopened.evaluate(async wasm=>(await fetch(wasm)).ok,cacheBefore.wasm)
    expect(warmed).toBe(true)
    const missing=await reopened.evaluate(async()=> (await fetch('ocr/lang/rus.traineddata.gz')).status)
    expect(missing).toBe(503)
    await reopened.goto(base+'licenses/index.html')
    await expect(reopened.locator('body')).toContainText('Independent JPEG Group')
    await reopened.goto(base);await ready(reopened)
    await reopened.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await reopened.getByRole('button',{name:/^Товары \(/}).click()
    await expect(reopened.getByText('PWA offline create',{exact:true})).toBeVisible()
  })
}

test('PWA verified update waits across two clients, failed integrity update preserves old shell and data',async({page,context})=>{
  const dist=resolve('dist')
  const worker=await readFile(resolve(dist,'sw.js'),'utf8')
  let version='v1',poison=false
  const types:Record<string,string>={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.wasm':'application/wasm','.gz':'application/gzip','.md':'text/plain'}
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url??'/', 'http://127.0.0.1')
    const path=url.pathname
    const nested=path.startsWith('/more-food/')
    const file=(nested?path.slice('/more-food/'.length):path.slice(1))||'index.html'
    if(file.includes('..')){res.writeHead(400).end();return}
    try{
      if(file==='sw.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'}).end(worker.replace(/"version":"[^"]+"/,'"version":"'+(nested?version:'root')+'"'));return}
      if(nested&&poison&&file==='index.html'){res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'}).end('<h1>wrong release</h1>');return}
      const bytes=await readFile(resolve(dist,file));res.writeHead(200,{'content-type':types[extname(file)]??'application/octet-stream','cache-control':'no-store'}).end(bytes)
    }catch{res.writeHead(404).end()}
  })
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
  const base='http://127.0.0.1:'+((server.address() as AddressInfo).port)+'/more-food/'
  try {
    const rootPage=await context.newPage();await rootPage.goto(new URL('/',base).href);await ready(rootPage)
    await page.goto(base);await ready(page);await addProduct(page,'Persist through update')
    const independentRoot='more-food:'+new URL('/',base).href+':root:core'
    expect(await cacheNames(page)).toContain(independentRoot)
    expect(await cacheNames(page)).toContain('more-food:'+base+':v1:core')
    await page.evaluate(()=>caches.open('unrelated-app-cache'))
    const second=await context.newPage();await second.goto(base);await ready(second)
    await second.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await second.getByRole('button',{name:'Добавить товар'}).click()
    await second.getByLabel('Название',{exact:true}).fill('Unsaved draft survives')
    // Rejected mixed release can't remove the active v1 shell.
    poison=true;version='bad'
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r?.update()})
    await expect.poll(async()=>page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();return !!r?.installing||!!r?.waiting})).toBe(false)
    expect((await cacheNames(page)).some(n=>n.includes(':v1:core'))).toBe(true)
    expect((await cacheNames(page)).some(n=>n.includes(':bad:core'))).toBe(false)
    // Happy update installs and waits; neither tab reloads.
    poison=false;version='v2'
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r?.update()})
    await expect(page.getByText('Доступно обновление.',{exact:false})).toBeVisible({timeout:30000})
    await expect(second.getByLabel('Название',{exact:true})).toHaveValue('Unsaved draft survives')
    expect((await cacheNames(page)).some(n=>n.includes(':v1:core'))).toBe(true)
    expect((await cacheNames(page)).some(n=>n.includes(':v2:core'))).toBe(true)
    await page.close();await expect(second.getByLabel('Название',{exact:true})).toHaveValue('Unsaved draft survives')
    expect((await cacheNames(second)).some(n=>n.includes(':v1:core'))).toBe(true)
    await second.close()
    // Wait until the waiting version activates naturally, before reopening the
    // nested app. The independent root page is not a nested worker client.
    await expect.poll(async()=> (await cacheNames(rootPage)).some(n=>n.includes(':v1:core')),{timeout:30000}).toBe(false)
    const after=await context.newPage();await after.goto(base);await ready(after)
    expect(await cacheNames(after)).toContain('unrelated-app-cache')
    expect(await cacheNames(after)).toContain(independentRoot)
    await expect(rootPage.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов')
    await after.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await after.getByRole('button',{name:/^Товары \(/}).click()
    await expect(after.getByText('Persist through update',{exact:true})).toBeVisible()
  } finally { await new Promise<void>(r=>server.close(()=>r())) }
})

test('uncached local scanner recovers in the same tab online, then decodes offline',async({page,context})=>{
  const requests:string[]=[];context.on('request',r=>requests.push(r.url()))
  await page.goto('./');await ready(page)
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  // Open the lazy scanner online; auto-start is denied once, so the following
  // explicit retry exercises an uncached decoder while offline.
  await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  await context.setOffline(true)
  await presentBarcode(page,'gs1.png')
  await scanner.getByRole('button',{name:'Включить камеру',exact:true}).click()
  await expect(scanner.getByTestId('scanner-error')).toContainText(/не удалось|недоступна|интернет/i)
  await expect(scanner.getByRole('alert')).toContainText(/не удалось|недоступна|интернет/i)
  await context.setOffline(false)
  await scanCamera(page,'gs1.png',scanner)
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 4006381333931')
  await presentBarcode(page,'upce.png')
  await context.setOffline(true)
  await scanner.getByRole('button',{name:'Сканировать другой код'}).click()
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: 042100005264')
  expect(requests.filter(url=>!url.startsWith('http://127.0.0.1:')&&!url.startsWith('blob:'))).toEqual([])
})

test('explicit PWA update blocks drafts and all peers, then reloads once into verified v2 offline',async({page,context})=>{
  // Multiple native dialogs, two clients and overlapping IDB writes now
  // include a real ready-food write; keep every assertion's normal timeout.
  test.setTimeout(120000)
  const dist=resolve('dist')
  const worker=await readFile(resolve(dist,'sw.js'),'utf8')
  const html=await readFile(resolve(dist,'index.html'),'utf8')
  const {createHash}=await import('node:crypto')
  let version='v1'
  const types:Record<string,string>={'.js':'text/javascript','.html':'text/html','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.wasm':'application/wasm','.gz':'application/gzip','.md':'text/plain'}
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url??'/', 'http://127.0.0.1').pathname
    const nested=path.startsWith('/more-food/')
    const file=(nested?path.slice('/more-food/'.length):path.slice(1))||'index.html'
    const release=nested?version:'root'
    const releaseHtml=html.replace('</head>', '<meta name="test-release" content="'+release+'"></head>')
    if(file.includes('..')){res.writeHead(400).end();return}
    try{
      if(file==='sw.js'){
        const end=worker.indexOf('\n')
        const config=JSON.parse(worker.slice('const BUILD = '.length,end-1))
        config.version=release
        config.core['index.html']=createHash('sha256').update(releaseHtml).digest('hex')
        res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'}).end('const BUILD = '+JSON.stringify(config)+';'+worker.slice(end))
        return
      }
      const bytes=file==='index.html'?releaseHtml:await readFile(resolve(dist,file))
      res.writeHead(200,{'content-type':types[extname(file)]??'application/octet-stream','cache-control':'no-store'}).end(bytes)
    }catch{res.writeHead(404).end()}
  })
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
  const base='http://127.0.0.1:'+((server.address() as AddressInfo).port)+'/more-food/'
  try{
    const independent=await context.newPage()
    await independent.goto(new URL('/',base).href);await ready(independent)
    await page.goto(base);await ready(page);await addProduct(page,'Saved before explicit update')
    // Seed persistent ready food before the monitored update; reload once
    // before counting update-related navigations, then resume catalog flow.
    await seedReadyBatchForUpdate(page)
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.getByRole('button',{name:/^Товары \(/}).click()
    await expect(page.getByText('Saved before explicit update',{exact:true})).toBeVisible()
    let reloads=0
    page.on('framenavigated',frame=>{if(frame===page.mainFrame())reloads++})
    const second=await context.newPage();await second.goto(base);await ready(second)
    await second.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await second.getByRole('button',{name:'Добавить товар'}).click()
    await second.getByLabel('Название',{exact:true}).fill('Unsaved peer draft')
    await page.getByRole('button',{name:'Добавить товар'}).click()
    await page.getByLabel('Название',{exact:true}).fill('Unsaved own draft')
    version='v2'
    await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r?.update()})
    const update=page.getByRole('button',{name:'Обновить сейчас'})
    await expect(update).toBeVisible({timeout:30000})
    await expect(page.locator('meta[name=test-release]')).toHaveAttribute('content','v1')
    expect(reloads).toBe(0)
    // Product editor is now a native modal. Its background update
    // action is inert, rather than showing the older inline-form warning.
    const productDialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
    await expect(productDialog).toBeVisible()
    expect(await productDialog.evaluate(element=>element.matches(':modal'))).toBe(true)
    await expect(update.click({trial:true,timeout:1000})).rejects.toThrow()
    expect(reloads).toBe(0)
    await expect(productDialog.getByLabel('Название',{exact:true})).toHaveValue('Unsaved own draft')
    // A minimized draft must still block explicit update from another section.
    await productDialog.getByRole('button',{name:'Свернуть',exact:true}).click()
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
    await update.click()
    await expect(page.getByText('Сначала сохраните или отмените открытые формы',{exact:false})).toBeVisible()
    expect(reloads).toBe(0)
    // A waiting cache build is not the running page's SemVer.
    await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
    const versionSettings=page.getByRole('dialog',{name:'Настройки'})
    await expect(versionSettings.getByTestId('app-version')).toHaveText('Версия '+releaseVersion)
    await versionSettings.getByRole('button',{name:'Закрыть настройки'}).click()
    await page.getByRole('button',{name:'Незавершённые операции: 1'}).click()
    await page.getByRole('region',{name:'Незавершённые операции'}).getByRole('button',{name:'Продолжить'}).click()
    await expect(productDialog.getByLabel('Название',{exact:true})).toHaveValue('Unsaved own draft')
    await productDialog.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
    await update.click()
    await expect(page.getByText('Открыто окон и вкладок More Food: 2.',{exact:false})).toBeVisible()
    await expect(second.getByLabel('Название',{exact:true})).toHaveValue('Unsaved peer draft')
    expect(reloads).toBe(0)
    await expect(page.locator('meta[name=test-release]')).toHaveAttribute('content','v1')
    // Save/cancel the second tab ourselves; the app never reloads it.
    await second.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(second)
    await second.close()
    const favorite=page.getByRole('button',{name:'Любимый ☆'})
    await expect(favorite).toBeVisible()
    const releaseWrite=await holdIngredientWrite(page)
    try{
      await favorite.click()
      await expect(page.getByRole('region',{name:'Каталог продуктов'})).toHaveAttribute('aria-busy','true')
      const recipesNav=page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true})
      await recipesNav.click()
      await expect(page.getByRole('heading',{name:'Продукты',exact:true,level:1})).toBeVisible()
      await expect(page.locator('[data-notification-host]')).toContainText('Дождитесь завершения текущей операции')
      await update.click()
      await expect(page.getByText('Сначала сохраните или отмените открытые формы',{exact:false})).toBeVisible()
      expect(reloads).toBe(0)
    }finally{await releaseWrite()}
    await expect(page.getByRole('button',{name:'Любимый ★'})).toBeVisible()
    await expect(page.getByRole('region',{name:'Каталог продуктов'})).toHaveAttribute('aria-busy','false')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
    await expect(page.getByRole('heading',{name:'Рецепты',exact:true,level:1})).toBeVisible()
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рацион',exact:true}).click()
    const shelf=page.getByRole('region',{name:'Готовая еда'}),batch=shelf.getByTestId('ready-food-card').filter({hasText:'Готовая партия перед обновлением'})
    await expect(batch).toBeVisible()
    // The shelf itself is passive, but the actual pending cooked-batch
    // write (and the live-query debit gap) must still block update/navigation.
    const releaseBatch=await holdCookedBatchWrite(page)
    try{
      await batch.getByRole('button',{name:'Съесть',exact:true}).click()
      await expect(shelf).toHaveAttribute('aria-busy','true')
      await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Закупки',exact:true}).click()
      await expect(page.getByRole('heading',{name:'Рацион',exact:true,level:1})).toBeVisible()
      await update.click()
      await expect(page.getByText('Сначала сохраните или отмените открытые формы',{exact:false})).toBeVisible()
      expect(reloads).toBe(0)
    }finally{await releaseBatch()}
    await expect(batch.getByTestId('ready-food-available')).toHaveText('1 порция')
    await expect(shelf).not.toHaveAttribute('aria-busy','true')
    await page.setViewportSize({width:320,height:900})
    await page.addStyleTag({content:'html{font-size:200%}'})
    const geometry=await update.evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,scroll:document.documentElement.scrollWidth,viewport:window.innerWidth}))
    expect(geometry.height).toBeGreaterThanOrEqual(48)
    expect(geometry.scroll).toBeLessThanOrEqual(geometry.viewport+1)
    await context.setOffline(true)
    await update.click()
    await expect(page.locator('meta[name=test-release]')).toHaveAttribute('content','v2',{timeout:30000})
    await ready(page)
    expect(reloads).toBe(1)
    await expect(update).toHaveCount(0)
    await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
    await expect(versionSettings.getByTestId('app-version')).toHaveText('Версия '+releaseVersion)
    await versionSettings.getByRole('button',{name:'Закрыть настройки'}).click()
    // An idle, still-visible ready-food shelf must not block the real
    // explicit update, and its committed remaining portions survive.
    await expect(page.getByTestId('ready-food-card').filter({hasText:'Готовая партия перед обновлением'}).getByTestId('ready-food-available')).toHaveText('1 порция')
    await expect(independent.locator('meta[name=test-release]')).toHaveAttribute('content','root')
    expect(await cacheNames(page)).toContain('more-food:'+new URL('/',base).href+':root:core')
    expect(await cacheNames(page)).toContain('more-food:'+base+':v2:core')
    await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
    await page.getByRole('button',{name:/^Товары \(/}).click()
    await expect(page.getByText('Saved before explicit update',{exact:true})).toBeVisible()
    await expect(page.getByRole('button',{name:'Любимый ★'})).toBeVisible()
    await addProduct(page,'Saved after explicit update offline')
  }finally{await new Promise<void>(r=>server.close(()=>r()))}
})
