import {presentBarcode} from './barcode-camera-helper'
import { chooseIngredient } from './search-select-helper'
import { expect, test, type Page, type Locator, type Route } from '@playwright/test'

const gtin='04006381333931'
const shownGtin='4006381333931'
const serial='TESTSERIAL'
const api='https://world.openfoodfacts.org/api/v3.6/product/**'
const source='https://world.openfoodfacts.org/product/4006381333931'
const found={status:'success',result:{id:'product_found'},product:{
  code:'4006381333931',product_name_ru:'Тестовое пюре',product_quantity:500,product_quantity_unit:'g',
  quantity:'500 г',nutrition_data_per:'100g',ingredients_text_ru:'Яблоки',
  nutriments:{'energy-kcal_100g':0,proteins_100g:3,fat_100g:4},
}}
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}

async function reply(route:Route,status:number,body:unknown,headers:Record<string,string>={}) {
  if(route.request().method()==='OPTIONS'){
    await route.fulfill({status:204,headers:cors});return
  }
  await route.fulfill({status,headers:{...cors,...headers},contentType:'application/json',body:JSON.stringify(body)})
}

async function openScanner(page:Page,code=gtin) {
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await presentBarcode(page,code.startsWith('(01)')?'gs1.png':code)
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  return page.getByRole('dialog',{name:'Сканировать товар'})
}
async function localMiss(scanner:Locator) {
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(result).toContainText('Товар не найден в каталоге')
  return result
}
async function counts(page:Page) {
  return page.evaluate(()=>new Promise<number[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const names=['products','photos','stockLots','stockOperations']
      const tx=db.transaction(names,'readonly')
      const requests=names.map(name=>tx.objectStore(name).count())
      tx.oncomplete=()=>{resolve(requests.map(req=>req.result));db.close()}
      tx.onerror=()=>{reject(tx.error);db.close()}
    }
  }))
}

/** Compare actual wrapped text rectangles with the painted rounded surface,
 * not just the outer button box (a tall pill can expose white corner text). */
async function checkPaintedButton(button:Locator) {
  const visual=await button.evaluate(el=>{
    const style=getComputedStyle(el),paint=getComputedStyle(el,'::before')
    const box=el.getBoundingClientRect()
    const l=box.left+parseFloat(paint.left),r=box.right-parseFloat(paint.right)
    const t=box.top+parseFloat(paint.top),b=box.bottom-parseFloat(paint.bottom)
    const radius=Math.min(parseFloat(paint.borderTopLeftRadius),(r-l)/2,(b-t)/2)
    const label=el.querySelector('span > span')!
    const range=document.createRange();range.selectNodeContents(label)
    const inside=(x:number,y:number)=>{
      if(x<l-.75||x>r+.75||y<t-.75||y>b+.75)return false
      const dx=x-Math.max(l+radius,Math.min(x,r-radius))
      const dy=y-Math.max(t+radius,Math.min(y,b-radius))
      return Math.hypot(dx,dy)<=radius+.75
    }
    const rectangles=[...range.getClientRects(),...Array.from(el.querySelectorAll('svg'),icon=>icon.getBoundingClientRect())]
    const labelPainted=rectangles.length>0&&rectangles.every(rect=>
      inside(rect.left,rect.top)&&inside(rect.right,rect.top)&&inside(rect.left,rect.bottom)&&inside(rect.right,rect.bottom))
    const luminance=(color:string)=>{
      const values=color.match(/[\d.]+/g)!.slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
      return .2126*values[0]!+.7152*values[1]!+.0722*values[2]!
    }
    const foreground=luminance(style.color),background=luminance(paint.backgroundColor)
    return {labelPainted,ratio:(Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05),
      height:b-t,radius,lines:range.getClientRects().length,buttonHeight:box.height,painted:{l,r,t,b},textRects:rectangles.map(rect=>({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom})),label:label.textContent}
  })
  expect(visual.labelPainted,JSON.stringify(visual)).toBe(true)
  expect(visual.ratio).toBeGreaterThanOrEqual(4.5)
  expect(visual.buttonHeight).toBeGreaterThanOrEqual(48)
  return visual
}

test('explicit OFF search sends only normalized GTIN and offers confirmed editable draft without writes',async({page,isMobile},testInfo)=>{
  if(isMobile) await page.setViewportSize({width:320,height:800})
  const requests:string[]=[]
  await page.route(api,async route=>{
    if(route.request().method()==='GET'){
      requests.push(route.request().url())
      expect(route.request().postData()).toBeNull()
      expect(route.request().headers()['x-user-agent']).toContain('MoreFood')
    }
    await reply(route,200,found)
  })
  const external:string[]=[]
  page.on('request',req=>{if(!req.url().startsWith('http://127.0.0.1:'))external.push(req.url())})
  const scanner=await openScanner(page,`(01)${gtin}(21)${serial}`)
  await page.evaluate(size=>{document.documentElement.style.fontSize=size}, isMobile?'200%':'150%')
  const before=await counts(page)
  await localMiss(scanner)
  expect(requests).toEqual([])
  expect(external).toEqual([])
  await expect(scanner.getByRole('textbox',{name:'Штрихкод'})).toHaveCount(0)
  await expect(scanner.getByText(/По нажатию отправим в Open Food Facts только штрихкод/)).toContainText(shownGtin)
  await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const draft=scanner.getByRole('region',{name:'Черновик Open Food Facts'})
  await expect(draft).toContainText('Тестовое пюре')
  await expect(draft).toContainText('500 г')
  await expect(draft).toContainText('КБЖУ на 100 г')
  await expect(draft.locator('dd')).toContainText(['0','3','4','Нет данных'])
  await expect(draft).toContainText('Яблоки')
  await expect(draft).toContainText('Не заполнено')
  await expect(draft).toContainText('Бренд')
  await expect(draft.getByRole('link',{name:'Open Food Facts (открыть источник)'})).toHaveAttribute('href',source)
  expect(requests).toHaveLength(1)
  const url=new URL(requests[0]!)
  expect(url.pathname).toBe('/api/v3.6/product/4006381333931.json')
  expect(url.searchParams.get('fields')?.split(',').filter(field=>field.includes('image')).sort()).toEqual(['image_front_url','image_url'])
  expect(requests.join()).not.toContain(serial)
  expect(external.every(url=>url.startsWith('https://world.openfoodfacts.org/api/v3.6/product/'))).toBe(true)
  expect(await counts(page)).toEqual(before)
  const confirm=draft.getByRole('button',{name:'Открыть черновик с данными OFF'})
  await expect(confirm).toBeDisabled()
  await draft.getByRole('checkbox').check()
  await expect(confirm).toBeEnabled()
  expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await confirm.scrollIntoViewIfNeeded()
  await page.screenshot({path:testInfo.outputPath('off-review.png')})
  await checkPaintedButton(confirm)
  await checkPaintedButton(scanner.getByRole('button',{name:'Создать карточку товара'}))
  await page.evaluate(()=>{document.documentElement.style.fontSize='100%'})
  const regular=await checkPaintedButton(scanner.getByRole('button',{name:'Создать карточку товара'}))
  if(!isMobile)expect(regular.lines).toBe(1)
  expect(regular.radius).toBe(8)
  await confirm.click()
  await expect(scanner).not.toBeVisible()
  await expect(page.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(shownGtin)
  expect(await counts(page)).toEqual(before)
})

test('local match never offers OFF search or overwrites existing data',async({page})=>{
  let calls=0
  await page.route(api,async route=>{calls++;await reply(route,200,found)})
  let scanner=await openScanner(page)
  await localMiss(scanner)
  await scanner.getByRole('button',{name:'Создать карточку товара'}).click()
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill('Мой локальный товар')
  await page.getByLabel('Размер упаковки').fill('500')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('Мой локальный товар',{exact:true})).toBeVisible()
  await presentBarcode(page,gtin)
  await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  scanner=page.getByRole('dialog',{name:'Сканировать товар'})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  const result=scanner.getByRole('region',{name:'Результат сканирования'})
  await expect(result).toContainText('Мой локальный товар')
  await expect(result).toContainText('Источник: Ввести вручную')
  await expect(result).toContainText('Состав: не указан')
  await expect(result.getByRole('button',{name:'Найти в Open Food Facts'})).toHaveCount(0)
  await result.getByRole('button',{name:'Выбрать найденный товар'}).click()
  await expect(page.getByLabel('Название',{exact:true})).toHaveValue('Мой локальный товар')
  expect(calls).toBe(0)
})

for(const fixture of [
  {name:'not found',status:404,body:{status:'failure'},text:'Товар не найден'},
  {name:'invalid response',status:200,body:{...found,product:{...found.product,code:'96385074'}},text:'непонятный или несовместимый ответ'},
  {name:'rate limit',status:429,body:{},text:'ограничил запросы',headers:{'retry-after':'30'}},
] as const){
  test('OFF '+fixture.name+' leaves the manual fallback available',async({page})=>{
    await page.route(api,route=>reply(route,fixture.status,fixture.body,'headers' in fixture?fixture.headers:{}))
    const scanner=await openScanner(page)
    await localMiss(scanner)
    await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
    await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(fixture.text)
    await expect(scanner.getByRole('button',{name:'Создать карточку товара'})).toBeEnabled()
    await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toHaveCount(0)
    await scanner.getByRole('button',{name:'Создать карточку товара'}).click()
    await expect(page.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(shownGtin)
    expect(await counts(page)).toEqual([0,0,0,0])
  })
}

for(const action of ['cancel','rescan','close'] as const){
  test('OFF pending request is discarded on '+action,async({page})=>{
    let release!:()=>void
    const gate=new Promise<void>(resolve=>{release=resolve})
    let finish!:()=>void
    const responded=new Promise<void>(resolve=>{finish=resolve})
    let requested=false
    let requestCount=0
    const nextCode='96385074'
    await page.route(api,async route=>{
      if(route.request().method()==='OPTIONS') {await reply(route,204,null);return}
      requested=true
      requestCount++
      await gate
      await reply(route,200,found).catch(()=>undefined)
      finish()
    })
    const scanner=await openScanner(page)
    await localMiss(scanner)
    await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
    await expect.poll(()=>requested).toBe(true)
    await expect(scanner.getByRole('button',{name:'Отменить онлайн-поиск'})).toBeVisible()
    await expect(scanner.getByRole('button',{name:'Найти в Open Food Facts'})).toHaveCount(0)
    if(action==='cancel') await scanner.getByRole('button',{name:'Отменить онлайн-поиск'}).click()
    if(action==='rescan') {
      // A continuously active camera would otherwise immediately re-read the
      // same fixture. Present a new real code and let the production decoder
      // accept it while the old OFF response is still held at the network gate.
      await presentBarcode(page,nextCode)
      // Wait for the new pixels to actually reach the video element, not just
      // the canvas backing the stream. This removes the stale-frame race at
      // the rescan click without waiting a fixed amount of time.
      await expect.poll(()=>scanner.getByTestId('scanner-preview').locator('video').evaluate(video=>{
        const scene=Reflect.get(window,'testBarcodeScene') as {canvas:HTMLCanvasElement}|undefined
        if(!scene||!(video instanceof HTMLVideoElement)||video.readyState<2||video.videoWidth!==scene.canvas.width||video.videoHeight!==scene.canvas.height)return false
        const width=video.videoWidth,middle=Math.floor(video.videoHeight/2),probe=document.createElement('canvas')
        probe.width=width;probe.height=1
        const ctx=probe.getContext('2d')!
        ctx.drawImage(video,0,middle,width,1,0,0,width,1)
        const visible=ctx.getImageData(0,0,width,1).data
        const expected=scene.canvas.getContext('2d')!.getImageData(0,middle,width,1).data
        let mismatches=0
        for(let x=0;x<width;x++)if((visible[x*4]!<128)!==(expected[x*4]!<128))mismatches++
        return mismatches/width<.01
      })).toBe(true)
      await scanner.getByRole('button',{name:'Сканировать другой код'}).click()
      await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: '+nextCode)
    }
    if(action==='close') await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
    release()
    await responded
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toHaveCount(0)
    if(action==='cancel') await expect(scanner.getByTestId('scanner-off-outcome')).toContainText('Поиск отменён')
    if(action==='rescan') {
      const result=scanner.getByRole('region',{name:'Результат сканирования'})
      await expect(result).toContainText('GTIN: '+nextCode)
      await expect(result).not.toContainText(shownGtin)
      await expect(result.getByRole('button',{name:'Найти в Open Food Facts'})).toBeVisible()
    }
    if(action==='close') {
      await expect(scanner).toHaveCount(0)
      await presentBarcode(page,nextCode)
      await page.getByRole('button',{name:'Сканировать товар',exact:true}).click()
      await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: '+nextCode)
      await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toHaveCount(0)
    }
    expect(requestCount).toBe(1)
    expect(await counts(page)).toEqual([0,0,0,0])
  })
}

test('OFF conflicting package data remains visibly unconfirmed; nothing is inferred',async({page})=>{
  await page.route(api,route=>reply(route,200,{...found,product:{...found.product,quantity:'400 г'}}))
  const scanner=await openScanner(page)
  await localMiss(scanner)
  await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const draft=scanner.getByRole('region',{name:'Черновик Open Food Facts'})
  await expect(draft).toContainText('Масса / объём: не указаны')
  await expect(draft).toContainText('КБЖУ · база не подтверждена')
  await expect(draft.getByText('0',{exact:true})).toBeVisible()
  await expect(draft.getByText(/КБЖУ на 100/)).toHaveCount(0)
  await expect(draft).toContainText('Требует уточнения')
  const open=draft.getByRole('button',{name:'Открыть черновик с данными OFF'})
  await expect(open).toBeDisabled()
  expect(await counts(page)).toEqual([0,0,0,0])
  await draft.getByRole('checkbox').check()
  await open.click()
  const form=page.getByRole('region',{name:'Каталог продуктов'}).locator('form')
  await expect(form.getByLabel('Размер упаковки',{exact:true})).toHaveValue('')
  for(const label of ['ккал','Белки, г','Жиры, г','Углеводы, г']){
    await expect(form.getByLabel(label,{exact:true})).toHaveValue('')
  }
  await expect(form.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})).toBeVisible()
  expect(await counts(page)).toEqual([0,0,0,0])
})

test('OFF network failure leaves manual creation available without data writes',async({page})=>{
  await page.route(api,route=>route.abort('failed'))
  const scanner=await openScanner(page)
  await localMiss(scanner)
  await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  await expect(scanner.getByTestId('scanner-off-outcome')).toContainText('Не удалось связаться с Open Food Facts')
  await expect(scanner.getByRole('alert')).toContainText('Не удалось связаться')
  await expect(scanner.getByRole('button',{name:'Создать карточку товара'})).toBeEnabled()
  expect(await counts(page)).toEqual([0,0,0,0])
})
