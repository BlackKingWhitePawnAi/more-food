import {openCatalogueCreate} from './catalogue-header-helper'
import {discardChangedDraft} from './question-helper'
import {presentBarcode} from './barcode-camera-helper'
import {expect,test,type Page,type Locator} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

const code='7622202209994'
const normalized='07622202209994'
const modern={status:'success',product:{
  code,product_name_ru:'Choco cookie',brands:'Milka',
  nutrition:{input_sets:[{source:'packaging',preparation:'as_sold',per:'100g',per_quantity:100,per_unit:'g',nutrients:{
    'energy-kcal':{value:496,unit:'kcal'},fat:{value:24,unit:'g'},carbohydrates:{value:63,unit:'g'},proteins:{value:6.9,unit:'g'},
  }}]},
}}
const legacy={status:'success',product:{code,product_name_ru:'Choco cookie',brands:'Milka',
  nutriments:{'energy-kcal_100g':496,proteins_100g:6.9,fat_100g:0},
}}
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}

async function data(page:Page){
  return page.evaluate(()=>new Promise<{products:Array<Record<string,unknown>>,photos:number,recipes:number,stockLots:number,stockOperations:number}>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['products','photos','recipes','stockLots','stockOperations'],'readonly')
      const products=tx.objectStore('products').getAll(),photos=tx.objectStore('photos').count(),recipes=tx.objectStore('recipes').count(),lots=tx.objectStore('stockLots').count(),operations=tx.objectStore('stockOperations').count()
      tx.oncomplete=()=>{db.close();resolve({products:products.result,photos:photos.result,recipes:recipes.result,stockLots:lots.result,stockOperations:operations.result})}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

async function openScanner(page:Page,body:unknown){
  let network=0
  await page.route('https://world.openfoodfacts.org/api/v3.6/product/**',async route=>{
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
    network++
    expect(new URL(route.request().url()).pathname).toBe('/api/v3.6/product/'+code+'.json')
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify(body)})
  })
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  await openCatalogueCreate(screen,'ingredient')
  await screen.getByLabel('Название',{exact:true}).fill('Шоколадное печенье (тест)')
  await screen.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Шоколадное печенье (тест)',{exact:true})).toBeVisible()
  await presentBarcode(page,normalized)
  await screen.getByRole('button',{name:'Сканировать товар',exact:true}).click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар'})
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toBeVisible({timeout:20000})
  expect(network).toBe(0)
  await scanner.getByRole('button',{name:'Найти в Open Food Facts'}).click()
  const preview=scanner.getByRole('region',{name:'Черновик Open Food Facts'})
  await expect(preview.getByText('Choco cookie',{exact:true})).toBeVisible()
  expect(network).toBe(1)
  return {screen,preview}
}
async function transfer(screen:Locator,preview:Locator){
  await preview.getByRole('checkbox').check()
  await preview.getByRole('button',{name:'Открыть черновик с данными OFF'}).click()
  const form=screen.locator('form')
  await expect(form.getByRole('group',{name:'Штрихкод GTIN (необязательно)'})).toContainText(code)
  await expect(form.getByLabel('Размер упаковки',{exact:true})).toHaveValue('')
  await chooseIngredient(form,'Ингредиент','Шоколадное печенье (тест)')
  await form.getByLabel('Размер упаковки',{exact:true}).fill('100')
  return form
}
function nutrients(form:Locator){
  return {
    kcal:form.getByLabel('ккал',{exact:true}),protein:form.getByLabel('Белки, г',{exact:true}),fat:form.getByLabel('Жиры, г',{exact:true}),carbs:form.getByLabel('Углеводы, г',{exact:true}),
    basis:form.getByLabel('На',{exact:true}),
  }
}

test('modern Milka packaging input set shows actual KBJU on 100 g and saves only explicitly',async({page})=>{
  const {screen,preview}=await openScanner(page,modern)
  await expect(preview.getByText('КБЖУ на 100 г',{exact:true})).toBeVisible()
  for(const value of ['496','6,9','24','63'])await expect(preview.getByText(value,{exact:true})).toBeVisible()
  await expect(preview.getByText(/Масса \/ объём: не указаны/)).toBeVisible()
  const before=await data(page)
  const form=await transfer(screen,preview)
  const fields=nutrients(form)
  await expect(fields.basis).toHaveValue('per100g')
  await expect(fields.kcal).toHaveValue('496')
  await expect(fields.protein).toHaveValue('6.9')
  await expect(fields.fat).toHaveValue('24')
  await expect(fields.carbs).toHaveValue('63')
  await expect(form.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})).toHaveCount(0)
  expect(await data(page)).toEqual(before)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Milka · Choco cookie',{exact:true})).toBeVisible()
  const saved=await data(page)
  expect(saved.products).toHaveLength(1)
  expect(saved.products[0]).toMatchObject({gtin14:normalized,packageQty:100000,nutrition:{basis:'per100g',kcal:496,proteinG:6.9,fatG:24,carbsG:63},fieldSources:{basis:'off',kcal:'off',proteinG:'off',fatG:'off',carbsG:'off',package:'manual'}})
  expect(saved.photos).toBe(before.photos);expect(saved.recipes).toBe(before.recipes)
  expect(saved.stockLots).toBe(before.stockLots);expect(saved.stockOperations).toBe(before.stockOperations)
})

test('unconfirmed legacy numbers wait for explicit basis, preserve manual value and zero, and do not mix OCR conflict',async({page})=>{
  const {screen,preview}=await openScanner(page,legacy)
  await expect(preview.getByText('КБЖУ · база не подтверждена',{exact:true})).toBeVisible()
  await expect(preview.getByText('496',{exact:true})).toBeVisible()
  await expect(preview.getByText('6,9',{exact:true})).toBeVisible()
  await expect(preview.getByText('0',{exact:true})).toBeVisible()
  await expect(preview.getByText('Нет данных',{exact:true})).toBeVisible()
  const before=await data(page)
  const form=await transfer(screen,preview)
  const fields=nutrients(form)
  const candidate=form.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})
  const apply=candidate.getByRole('button',{name:'Подтвердить базу и перенести КБЖУ OFF'})
  await expect(apply).toBeDisabled()
  for(const field of [fields.kcal,fields.protein,fields.fat,fields.carbs])await expect(field).toHaveValue('')
  await fields.kcal.fill('500')
  await candidate.getByRole('button',{name:'На 100 г',exact:true}).click()
  await expect(fields.protein).toHaveValue('')
  await apply.click()
  await expect(candidate).toHaveCount(0)
  await expect(fields.kcal).toHaveValue('500')
  await expect(fields.protein).toHaveValue('6.9')
  await expect(fields.fat).toHaveValue('0')
  await expect(fields.carbs).toHaveValue('')
  await expect(fields.basis).toHaveValue('per100g')
  // OCR on the same basis fills only the missing carb value; existing numeric
  // differences are reviewed separately rather than overwritten.
  await form.getByRole('button',{name:'Распознать этикетку по фото'}).click()
  const ocr=screen.getByRole('region',{name:'Распознавание этикетки'})
  await ocr.getByLabel('Текст лицевой стороны').fill('Наименование: Choco cookie\nМасса нетто: 100 г')
  await ocr.getByLabel('Текст оборотной стороны').fill('Пищевая ценность на 100 г\nЭнергия: 490 ккал\nБелки: 7 г\nЖиры: 4 г\nУглеводы: 60 г')
  await ocr.getByRole('button',{name:'Извлечь поля из текста'}).click()
  await ocr.getByLabel(/Я проверил название/).check()
  await ocr.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  await ocr.getByRole('checkbox',{name:/Подтверждаю необычные значения/}).check()
  await ocr.getByRole('button',{name:'Подтвердить и открыть карточку товара'}).click()
  await expect(form.getByRole('region',{name:'Расхождения с этикеткой'})).toBeVisible()
  await expect(fields.kcal).toHaveValue('500');await expect(fields.protein).toHaveValue('6.9')
  await expect(fields.fat).toHaveValue('0');await expect(fields.carbs).toHaveValue('60')
  expect(await data(page)).toEqual(before)
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Milka · Choco cookie',{exact:true})).toBeVisible()
  const saved=await data(page)
  expect(saved.products[0]).toMatchObject({nutrition:{basis:'per100g',kcal:500,proteinG:6.9,fatG:0,carbsG:60},fieldSources:{basis:'manual',kcal:'manual',proteinG:'off',fatG:'off',carbsG:'label'}})
  expect(saved.stockLots).toBe(before.stockLots);expect(saved.stockOperations).toBe(before.stockOperations)
})

test('selecting basis without confirmation never transfers raw numbers; cancel writes nothing',async({page})=>{
  const {screen,preview}=await openScanner(page,legacy)
  const before=await data(page)
  const form=await transfer(screen,preview)
  const candidate=form.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})
  await candidate.getByRole('button',{name:'На 100 мл',exact:true}).click()
  await expect(candidate.getByRole('button',{name:'На 100 мл',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect(nutrients(form).kcal).toHaveValue('')
  await expect(nutrients(form).protein).toHaveValue('')
  await form.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
  expect(await data(page)).toEqual(before)
})

test('declining unconfirmed nutrition permits a product with no fabricated values',async({page})=>{
  const {screen,preview}=await openScanner(page,legacy)
  const form=await transfer(screen,preview)
  const candidate=form.getByRole('region',{name:'КБЖУ OFF без подтверждённой базы'})
  await candidate.getByRole('button',{name:'Не переносить КБЖУ OFF'}).click()
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(screen.getByText('Milka · Choco cookie',{exact:true})).toBeVisible()
  const saved=await data(page)
  expect(saved.products[0]).not.toHaveProperty('nutrition')
  expect(saved.products[0]?.fieldSources).not.toHaveProperty('basis')
  expect(saved.products[0]?.fieldSources).not.toHaveProperty('kcal')
})
