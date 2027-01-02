import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {discardChangedDraft} from './question-helper'
import { scanProductBarcode } from './barcode-camera-helper'
import {expect,test,type Page} from '@playwright/test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chooseIngredient,ingredientTrigger} from './search-select-helper'

const code='4006381333931',normalized='04006381333931'
const imageUrl='https://images.openfoodfacts.org/images/products/400/638/133/3931/front_ru.1.400.png'
const imageBytes=readFileSync(fileURLToPath(new URL('./fixtures/scanner/gs1.png',import.meta.url)))
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}
const found={status:'success',product:{
  code,product_name_ru:'Название OFF',brands:'Бренд OFF',quantity:'500 г',product_quantity:500,product_quantity_unit:'g',
  ingredients_text_ru:'Гречка',image_front_url:imageUrl,
  nutrition:{input_sets:[{source:'packaging',preparation:'as_sold',per:'100g',per_quantity:100,per_unit:'g',nutrients:{
    'energy-kcal':{value:350,unit:'kcal'},proteins:{value:12,unit:'g'},fat:{value:0,unit:'g'},
  }}]},
}}

async function records(page:Page){
  return page.evaluate(()=>new Promise<{products:Array<Record<string,unknown>>,photos:Array<Record<string,unknown>>,stockLots:number,stockOperations:number,recipes:number}>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result, tx=db.transaction(['products','photos','stockLots','stockOperations','recipes'],'readonly')
      const products=tx.objectStore('products').getAll(),photos=tx.objectStore('photos').getAll(),lots=tx.objectStore('stockLots').count(),ops=tx.objectStore('stockOperations').count(),recipes=tx.objectStore('recipes').count()
      tx.oncomplete=()=>{db.close();resolve({products:products.result,photos:photos.result,stockLots:lots.result,stockOperations:ops.result,recipes:recipes.result})}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}
async function openProduct(page:Page){
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const trigger=catalogueCreateTrigger(page)
  await openCatalogueCreate(page,'product')
  const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveJSProperty('open',true)
  expect(await dialog.evaluate(element=>element.matches(':modal'))).toBe(true)
  return {trigger,dialog}
}

test('direct barcode lookup in product modal merges only empty fields and preserves manual draft until explicit save',async({page})=>{
  let requests=0,imageRequests=0
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    requests++;expect(new URL(route.request().url()).pathname).toBe('/api/v3.6/product/'+code+'.json')
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify(found)})
  })
  await page.route('https://images.openfoodfacts.org/**',async route=>{imageRequests++;await route.abort()})
  const {trigger,dialog}=await openProduct(page)
  expect(await dialog.evaluate(element=>element.contains(document.activeElement))).toBe(true)
  await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
  await dialog.getByLabel('Название',{exact:true}).fill('Моё название')
  await dialog.getByLabel('Размер упаковки',{exact:true}).fill('200')
  await dialog.getByLabel('ккал',{exact:true}).fill('330')
  await dialog.getByLabel('Фото этикетки (до 10 МБ)').setInputFiles({name:'manual.png',mimeType:'image/png',buffer:imageBytes})
  await scanProductBarcode(page,normalized,dialog)
  const baseline=await records(page)
  expect(requests).toBe(0)
  const lookup=dialog.getByRole('region',{name:'Поиск товара по штрихкоду'})
  await lookup.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const preview=lookup.getByRole('region',{name:'Найденные данные Open Food Facts'})
  await expect(preview.getByText('Название OFF',{exact:true})).toBeVisible()
  await expect(preview.getByText('КБЖУ на 100 г',{exact:true})).toBeVisible()
  await expect(dialog.getByLabel('Бренд',{exact:true})).toHaveValue('')
  expect(await records(page)).toEqual(baseline)
  expect(requests).toBe(1);expect(imageRequests).toBe(0)
  await preview.getByRole('button',{name:'Перенести найденные данные'}).click()
  await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('Моё название')
  await expect(dialog.getByLabel('Размер упаковки',{exact:true})).toHaveValue('200')
  await expect(dialog.getByLabel('Бренд',{exact:true})).toHaveValue('Бренд OFF')
  await expect(dialog.getByLabel('Состав',{exact:true})).toHaveValue('Гречка')
  await expect(dialog.getByLabel('ккал',{exact:true})).toHaveValue('330')
  await expect(dialog.getByLabel('Белки, г',{exact:true})).toHaveValue('12')
  await expect(dialog.getByLabel('Жиры, г',{exact:true})).toHaveValue('0')
  await expect(dialog.getByLabel('Углеводы, г',{exact:true})).not.toHaveValue('')
  await expect(dialog.getByLabel('Углеводы, г',{exact:true})).toHaveAccessibleDescription(/По ингредиенту/)
  await expect(ingredientTrigger(dialog,'Ингредиент')).toHaveValue(/Гречневая крупа сухая/)
  expect(await dialog.getByLabel('Фото этикетки (до 10 МБ)').evaluate((input:HTMLInputElement)=>input.files?.[0]?.name)).toBe('manual.png')
  const conflicts=dialog.getByRole('region',{name:'Расхождения с Open Food Facts'})
  await expect(conflicts.getByText('Текущее: Моё название',{exact:true})).toBeVisible()
  await conflicts.getByRole('button',{name:'Применить OFF: Фасовка'}).click()
  await expect(dialog.getByLabel('Размер упаковки',{exact:true})).toHaveValue('500')
  await expect(dialog.getByRole('region',{name:'Фото из Open Food Facts'}).getByRole('button',{name:'Загрузить фото OFF'})).toBeVisible()
  expect(await records(page)).toEqual(baseline)
  await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  const saved=await records(page)
  expect(saved.products).toHaveLength(1);expect(saved.photos).toHaveLength(1)
  expect(saved.products[0]).toMatchObject({gtin14:normalized,name:'Моё название',brand:'Бренд OFF',packageQty:500000,source:'off',sourceId:code,
    nutrition:{basis:'per100g',kcal:330,proteinG:12,fatG:0,carbsG:null},
    fieldSources:{name:'manual',brand:'off',package:'off',composition:'off',basis:'manual',kcal:'manual',proteinG:'off',fatG:'off'}})
  expect(saved.photos[0]).toMatchObject({source:'manual'})
  expect(saved.stockLots).toBe(baseline.stockLots);expect(saved.stockOperations).toBe(baseline.stockOperations);expect(saved.recipes).toBe(baseline.recipes)
  expect(imageRequests).toBe(0)
})

test('existing barcode is checked in catalogue before any OFF request, modal cancel restores focus',async({page})=>{
  let requests=0
  await page.route('https://world.openfoodfacts.org/api/**',async route=>{requests++;await route.abort()})
  const {trigger,dialog}=await openProduct(page)
  await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
  await dialog.getByLabel('Название',{exact:true}).fill('Существующий товар')
  await dialog.getByLabel('Размер упаковки',{exact:true}).fill('200')
  await scanProductBarcode(page,code,dialog)
  await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  const before=await records(page)
  await openCatalogueCreate(page,'product')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('textbox',{name:'Штрихкод GTIN (необязательно)',exact:true})).toHaveCount(0)
  await scanProductBarcode(page,normalized,dialog)
  const lookup=dialog.getByRole('region',{name:'Поиск товара по штрихкоду'})
  await lookup.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  await expect(lookup.getByText(/Товар уже есть в каталоге: Существующий товар/)).toBeVisible()
  expect(requests).toBe(0)
  await expect(lookup.getByRole('region',{name:'Найденные данные Open Food Facts'})).toHaveCount(0)
  await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(await records(page)).toEqual(before)
})

test('barcode change cancels a pending direct lookup and busy dialog cannot close accidentally',async({page})=>{
  let release!:()=>void
  let notifyRequest!:()=>void
  const requestStarted=new Promise<void>(resolve=>{notifyRequest=resolve})
  const held=new Promise<void>(resolve=>{release=resolve})
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    notifyRequest();await held
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify(found)}).catch(()=>{})
  })
  const {trigger,dialog}=await openProduct(page)
  const before=await records(page)
  await scanProductBarcode(page,code,dialog)
  await dialog.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  await requestStarted
  await expect(dialog.getByText('Поиск товара…',{exact:true})).toBeVisible()
  await dialog.getByRole('button',{name:'Закрыть карточку товара'}).click()
  await expect(dialog).toBeVisible()
  // Changing barcode cancels the old component/controller without applying late data.
  await scanProductBarcode(page,'4607047610733',dialog)
  release()
  await expect(dialog.getByRole('region',{name:'Найденные данные Open Food Facts'})).toHaveCount(0)
  await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('')
  await expect(dialog.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText('4607047610733')
  await expect(dialog.getByRole('button',{name:'Найти в Open Food Facts'})).toBeEnabled()
  await dialog.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused()
  expect(await records(page)).toEqual(before)
})

test('native product dialog at 320px/200% keeps draft when Escape closes OCR, and ignores backdrop',async({page})=>{
  const {trigger,dialog}=await openProduct(page)
  await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
  await dialog.getByLabel('Название',{exact:true}).fill('Черновик')
  await dialog.getByLabel('Размер упаковки',{exact:true}).fill('200')
  await page.setViewportSize({width:320,height:740})
  await page.addStyleTag({content:'html{font-size:200%}'})
  const box=await dialog.evaluate(element=>({scroll:element.scrollWidth,client:element.clientWidth,width:element.getBoundingClientRect().width,viewport:innerWidth,document:document.documentElement.scrollWidth}))
  expect(box.scroll).toBeLessThanOrEqual(box.client+1);expect(box.width).toBeLessThanOrEqual(box.viewport);expect(box.document).toBeLessThanOrEqual(box.viewport+1)
  await page.mouse.click(2,2)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button',{name:'Распознать этикетку по фото'}).click()
  await expect(dialog.getByRole('region',{name:'Распознавание этикетки'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('region',{name:'Распознавание этикетки'})).toHaveCount(0)
  await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('Черновик')
  await expect(dialog.getByLabel('Размер упаковки',{exact:true})).toHaveValue('200')
  await page.keyboard.press('Escape')
  await discardChangedDraft(page)
  await expect(dialog).toHaveCount(0);await expect(trigger).toBeFocused()
  expect((await records(page)).products).toHaveLength(0)
})

test('partial direct lookup with unconfirmed nutrition requires explicit basis choice before saving',async({page})=>{
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({
      status:'success',product:{code,product_name_ru:'Неполные данные',nutriments:{'energy-kcal_100g':350,proteins_100g:12,fat_100g:0}},
    })})
  })
  const {dialog}=await openProduct(page)
  await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
  await scanProductBarcode(page,code,dialog)
  await dialog.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const preview=dialog.getByRole('region',{name:'Найденные данные Open Food Facts'})
  await expect(preview.getByText('КБЖУ · база не подтверждена',{exact:true})).toBeVisible()
  await preview.getByRole('button',{name:'Перенести найденные данные'}).click()
  await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('Неполные данные')
  await expect(dialog.getByLabel('Размер упаковки',{exact:true})).toHaveValue('')
  await expect(dialog.getByLabel('ккал',{exact:true})).toHaveValue('')
  const candidate=dialog.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})
  const apply=candidate.getByRole('button',{name:'Подтвердить базу и перенести КБЖУ OFF'})
  await expect(apply).toBeDisabled()
  await candidate.getByRole('button',{name:'На 100 г',exact:true}).click()
  await expect(dialog.getByLabel('Жиры, г',{exact:true})).toHaveValue('')
  await apply.click()
  await expect(dialog.getByLabel('Жиры, г',{exact:true})).toHaveValue('0')
  await expect(dialog.getByLabel('Углеводы, г',{exact:true})).not.toHaveValue('')
  await expect(dialog.getByLabel('Углеводы, г',{exact:true})).toHaveAccessibleDescription(/По ингредиенту/)
  expect((await records(page)).products).toHaveLength(0)
  await dialog.getByLabel('Размер упаковки',{exact:true}).fill('100')
  await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  expect((await records(page)).products[0]).toMatchObject({nutrition:{basis:'per100g',kcal:350,proteinG:12,fatG:0,carbsG:null},fieldSources:{basis:'manual',kcal:'off',proteinG:'off',fatG:'off'}})
})

test('product barcode camera denial, retry, remove and Escape preserve the unsaved draft at large text',async({page})=>{
  const {dialog}=await openProduct(page)
  const before=await records(page)
  await dialog.getByLabel('Название',{exact:true}).fill('Черновик после камеры')
  await page.setViewportSize({width:320,height:740})
  await page.addStyleTag({content:'html{font-size:200%}'})
  const barcode=dialog.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})
  expect(await barcode.locator('input:not([type=hidden])').count()).toBe(0)
  const trigger=barcode.getByRole('button',{name:'Сканировать штрихкод'})
  await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
  await trigger.click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
  await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
  expect(await scanner.locator('input').count()).toBe(0)
  expect(await scanner.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(scanner).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(trigger).toBeFocused()
  await scanProductBarcode(page,code,dialog)
  await expect(barcode).toContainText(code)
  await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('Черновик после камеры')
  await barcode.getByRole('button',{name:'Удалить штрихкод'}).click()
  await expect(barcode).toContainText('Штрихкод не указан')
  expect(await records(page)).toEqual(before)
})

test('compact OFF draft source and OCR disclosures remain accessible at phone widths without writes',async({page,isMobile},info)=>{
  test.setTimeout(120_000)
  await page.addInitScript(mode=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'})),isMobile?'dark':'light')
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({status:'success',product:{code,product_name_ru:'Тестовое печенье',quantity:'400 г',product_quantity:500,product_quantity_unit:'g'}})})
  })
  const {dialog}=await openProduct(page)
  await scanProductBarcode(page,normalized,dialog)
  const before=await records(page)
  await dialog.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  await dialog.getByRole('button',{name:'Перенести найденные данные'}).click()
  const source=dialog.getByRole('button',{name:'Источник карточки — пояснение'})
  const check=dialog.getByRole('button',{name:'Проверка данных OFF — пояснение'})
  const ocr=dialog.getByRole('button',{name:'Заполнение по этикетке — пояснение'})
  await expect(dialog.getByRole('link',{name:'Open Food Facts',exact:true})).toHaveAttribute('href','https://world.openfoodfacts.org/product/'+code)
  await expect(dialog.getByText('Проверьте данные по упаковке',{exact:true})).toBeVisible()
  await expect(dialog.getByText(/^Нет данных:/)).toBeVisible()
  await expect(dialog.getByText('Уточнить: 1',{exact:true})).toBeVisible()
  await expect(dialog.getByText(/Этикетка заполнит только пустые поля/)).not.toBeVisible()
  for(const width of [320,360,393,430]){
    await page.setViewportSize({width,height:850})
    for(const scale of ['100%','200%']){
      await page.evaluate(scale=>document.documentElement.style.fontSize=scale,scale)
      for(const [button,label,detail] of [[source,'Источник карточки',/Лицензия: ODbL/],[check,'Проверка данных OFF',/Не найдено:/],[ocr,'Заполнение по этикетке',/Этикетка заполнит/]] as const){
        await button.scrollIntoViewIfNeeded()
        await button.focus()
        await page.keyboard.press('Enter')
        const panel=dialog.getByRole('note',{name:label+' — пояснение'})
        await expect(panel).toBeVisible()
        await expect(panel).toContainText(detail)
        if(label==='Проверка данных OFF')await expect(panel).toContainText('Фасовка: размер или единица требуют проверки по упаковке.')
        const r=await panel.boundingBox()
        expect(r!.x).toBeGreaterThanOrEqual(0);expect(r!.x+r!.width).toBeLessThanOrEqual(width+1)
        await page.keyboard.press('Escape')
        await expect(panel).not.toBeVisible()
        await expect(dialog).toBeVisible()
      }
      expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true)
    }
  }
  await page.evaluate(()=>document.documentElement.style.fontSize='100%')
  await source.scrollIntoViewIfNeeded()
  await page.screenshot({path:info.outputPath('compact-off-form.png')})
  expect(await records(page)).toEqual(before)
})
