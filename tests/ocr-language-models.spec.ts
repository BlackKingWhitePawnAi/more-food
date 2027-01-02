import {assertRussianOcrUi,useRussianOcrUi} from './ocr-ui-language-helper'
import {expect,test,type Page} from '@playwright/test'

async function openOcr(page:Page,browserLocale:string){
  await useRussianOcrUi(page)
  const nested=new URL(test.info().project.use.baseURL!)
  nested.port=String(Number(nested.port)+1);nested.pathname='/more-food/'
  await page.goto(nested.href)
  await assertRussianOcrUi(page,browserLocale)
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('region',{name:'Каталог продуктов'}).getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  return page.getByRole('region',{name:'Распознавание этикетки'})
}
async function syntheticLabel(page:Page,lines:string[]){
  return Buffer.from(await page.evaluate(lines=>{
    const canvas=document.createElement('canvas');canvas.width=1450;canvas.height=600
    const context=canvas.getContext('2d')!
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height)
    context.fillStyle='#000';context.font='bold 74px Arial, sans-serif'
    lines.forEach((line,index)=>context.fillText(line,50,115+index*115))
    return canvas.toDataURL('image/png').split(',')[1]!
  },lines),'base64')
}

for(const fixture of [
  {locale:'uk-UA',id:'ukr',lines:['МОЛОКО','УКРАЇНСЬКЕ','МАСА 500 Г'],pattern:/МОЛОКО/i},
  {locale:'en-US',id:'eng',lines:['MILK PRODUCT','NET WEIGHT 500 G','FAT 3.2 G'],pattern:/MILK PRODUCT/i},
]){
  test.describe('actual selected OCR '+fixture.id,()=>{
    test.use({locale:fixture.locale})
    test('one locale default model is loaded only on recognition and reused offline',async({page,context})=>{
      test.setTimeout(180000)
      const requests:{url:string;serviceWorker:boolean}[]=[]
      context.on('request',request=>requests.push({url:request.url(),serviceWorker:Boolean(request.serviceWorker())}))
      const dialog=await openOcr(page,fixture.locale)
      await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
      expect(requests.filter(request=>request.url.includes('/ocr/lang/'))).toHaveLength(0)
      const bytes=await syntheticLabel(page,fixture.lines)
      const picker=page.waitForEvent('filechooser')
      await dialog.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
      await (await picker).setFiles({name:'synthetic-language.png',mimeType:'image/png',buffer:bytes})
      await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
      const raw=dialog.getByLabel('Текст лицевой стороны')
      await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
      await expect(raw).toHaveValue(fixture.pattern,{timeout:120000})
      const modelRequests=requests.filter(request=>request.url.includes('/ocr/lang/'))
      // Playwright reports the worker's logical fetch and the controlling
      // service worker's underlying network fetch as separate requests.
      expect(modelRequests.filter(request=>!request.serviceWorker)).toHaveLength(1)
      expect(modelRequests.filter(request=>request.serviceWorker)).toHaveLength(1)
      expect(modelRequests.every(request=>new URL(request.url).pathname==='/more-food/ocr/lang/'+fixture.id+'.traineddata.gz')).toBe(true)
      expect(requests.every(request=>request.url.startsWith(new URL(page.url()).origin+'/')||request.url.startsWith('blob:'))).toBe(true)
      const cachesWithModels=await page.evaluate(async()=>{
        const names=(await caches.keys()).filter(name=>name.startsWith('more-food-verified-ocr:'))
        return (await Promise.all(names.map(async name=>(await (await caches.open(name)).keys()).map(req=>req.url)))).flat()
      })
      expect(cachesWithModels.map(url=>new URL(url).pathname)).toEqual(['/more-food/ocr/lang/'+fixture.id+'.traineddata.gz'])
      await context.setOffline(true);await raw.fill('')
      await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
      await expect(raw).toHaveValue(fixture.pattern,{timeout:120000})
      expect(requests.filter(request=>request.url.includes('/ocr/lang/'))).toHaveLength(modelRequests.length)
      await context.setOffline(false)
    })
  })
}

test.describe('verified OCR without a controlling service worker',()=>{
  test.use({locale:'uk-UA',serviceWorkers:'block'})
  test('wrong model bytes never reach recognition; user can enter text manually',async({page,context})=>{
    test.setTimeout(150000)
    let calls=0
    await context.route('**/ocr/lang/ukr.traineddata.gz',async route=>{
      calls++
      await route.fulfill({status:200,contentType:'application/gzip',body:Buffer.from('wrong model content')})
    })
    const dialog=await openOcr(page,'uk-UA')
    const bytes=await syntheticLabel(page,['МОЛОКО','МАСА 500 Г'])
    const picker=page.waitForEvent('filechooser')
    await dialog.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
    await (await picker).setFiles({name:'synthetic-unverified.png',mimeType:'image/png',buffer:bytes})
    await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
    await dialog.getByRole('button',{name:'Распознать текст',exact:true}).click()
    await expect(dialog.getByText(/Не удалось запустить распознавание|Распознавание не удалось/).first()).toBeVisible({timeout:120000})
    await expect(dialog.getByRole('button',{name:'Распознать текст',exact:true})).toBeEnabled()
    expect(calls).toBe(2)
    await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue('')
    await dialog.getByLabel('Текст лицевой стороны').fill('Наименование: Мой продукт')
    await expect(dialog.getByLabel('Текст лицевой стороны')).toHaveValue('Наименование: Мой продукт')
    expect(await page.evaluate(async()=> (await Promise.all((await caches.keys()).filter(n=>n.startsWith('more-food-verified-ocr:')).map(async n=>(await (await caches.open(n)).keys()).length))).reduce((a,b)=>a+b,0))).toBe(0)
  })
})

test.describe('corrupt model cache recovery',()=>{
  test.use({locale:'uk-UA'})
  test('a corrupt verified cache and PWA optional cache recover by one fresh pinned request, then work offline',async({page,context})=>{
    test.setTimeout(180000)
    const requests:{url:string;serviceWorker:boolean}[]=[]
    context.on('request',request=>requests.push({url:request.url(),serviceWorker:Boolean(request.serviceWorker())}))
    const dialog=await openOcr(page,'uk-UA')
    await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
    const bytes=await syntheticLabel(page,['МОЛОКО','УКРАЇНСЬКЕ','МАСА 500 Г'])
    const picker=page.waitForEvent('filechooser')
    await dialog.getByRole('group',{name:'Лицевая сторона'}).getByRole('button',{name:'Выбрать файл'}).click()
    await (await picker).setFiles({name:'synthetic-cache-recovery.png',mimeType:'image/png',buffer:bytes})
    await page.getByRole('dialog',{name:'Обрезать фото'}).getByRole('button',{name:'Без обрезки',exact:true}).click()
    const raw=dialog.getByLabel('Текст лицевой стороны')
    const recognize=dialog.getByRole('button',{name:'Распознать текст',exact:true})
    await recognize.click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    const modelPath='/more-food/ocr/lang/ukr.traineddata.gz'
    const url=new URL(modelPath,page.url()).href
    const corrupted=await page.evaluate(async url=>{
      const poisoned:string[]=[]
      for(const name of await caches.keys()){
        if(!name.startsWith('more-food-verified-ocr:')&&!(name.startsWith('more-food:')&&name.endsWith(':optional')))continue
        const cache=await caches.open(name)
        if(await cache.match(url)){
          await cache.put(url,new Response('corrupt model bytes'))
          poisoned.push(name)
        }
      }
      return poisoned
    },url)
    expect(corrupted).toHaveLength(2)
    expect(corrupted.some(name=>name.startsWith('more-food-verified-ocr:'))).toBe(true)
    expect(corrupted.some(name=>name.endsWith(':optional'))).toBe(true)
    const networkBefore=requests.filter(request=>request.serviceWorker&&request.url.includes('/ocr/lang/')).length

    await raw.fill('')
    await recognize.click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    const models=requests.filter(request=>request.url.includes('/ocr/lang/'))
    expect(models.every(request=>new URL(request.url).pathname===modelPath)).toBe(true)
    // Cache lookup and explicit reload are different logical fetches, but
    // only the latter reaches the same-origin server.
    expect(models.filter(request=>request.serviceWorker)).toHaveLength(networkBefore+1)
    const sizes=await page.evaluate(async ({url,names})=>Promise.all(names.map(async name=>{
      const cached=await (await caches.open(name)).match(url)
      return (await cached?.arrayBuffer())?.byteLength??0
    })),{url,names:corrupted})
    expect(sizes.every(size=>size>100000)).toBe(true)
    await context.setOffline(true)
    await raw.fill('')
    await recognize.click()
    await expect(raw).toHaveValue(/МОЛОКО/i,{timeout:120000})
    expect(requests.filter(request=>request.serviceWorker&&request.url.includes('/ocr/lang/'))).toHaveLength(networkBefore+1)
    await context.setOffline(false)
  })
})
