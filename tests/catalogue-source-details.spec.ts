import {catalogueCreateTrigger} from './catalogue-header-helper'
import { expect, test, type Page } from '@playwright/test'

async function fixture(page:Page){
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction(['ingredients','products'],'readwrite')
      const ingredients=tx.objectStore('ingredients').getAll()
      const store=tx.objectStore('products')
      ingredients.onsuccess=()=>{
        const ingredient=ingredients.result.find(row=>row.name==='Гречневая крупа сухая')
        const iso='2026-12-27T15:05:13.000Z'
        const base={ingredientId:ingredient.id,packageQty:500000,packageUnit:'g',purchaseMode:'packaged',updatedAt:iso}
        const off={source:'off',sourceId:'4607047610733',sourceUrl:'https://world.openfoodfacts.org/product/4607047610733',retrievedAt:iso,license:'ODbL 1.0 / DbCL 1.0'}
        store.put({...base,...off,id:'source-fixture-mixed',name:'Товар со смешанными источниками',brand:'Проверенная марка',gtin14:'04607047610733',composition:'Пример состава',
          nutrition:{basis:'per100g',kcal:100,proteinG:2,fatG:0,carbsG:20},
          fieldSources:{name:'off',brand:'label',package:'off',composition:'label',basis:'off',kcal:'off',proteinG:'off',fatG:'label',carbsG:'manual'}})
        store.put({...base,...off,id:'source-fixture-legacy',name:'Старая карточка без полей'})
        store.put({...base,source:'manual',id:'source-fixture-manual',name:'Ручная карточка',fieldSources:{name:'manual',package:'manual'}})
        store.put({...base,source:'label',id:'source-fixture-label',name:'Старая карточка этикетки'})
      }
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
      tx.onabort=()=>{db.close();reject(tx.error)}
    }
  }))
}
async function snapshot(page:Page){
  return page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('products','readonly')
      const all=tx.objectStore('products').getAll()
      tx.oncomplete=()=>{db.close();resolve(all.result)}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

test('compact grouped product provenance shows each confirmed field and historical source, without altering saved data',async({page,isMobile},testInfo)=>{
  if(isMobile)await page.setViewportSize({width:320,height:850})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await expect(catalogueCreateTrigger(page)).toBeEnabled()
  await fixture(page)
  // Raw IndexedDB fixture writes do not emit Dexie liveQuery notifications.
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await page.getByRole('button',{name:/^Товары \(/}).click()
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const before=await snapshot(page)
  const card=page.getByRole('listitem').filter({hasText:'Товар со смешанными источниками'})
  await card.getByText('КБЖУ и источники',{exact:true}).click()
  await expect(card.getByText('Оценка КБЖУ по ингредиенту',{exact:true})).toHaveCount(0)
  await expect(card.getByText('КБЖУ: 4/4',{exact:true})).toBeVisible()
  await expect(card.getByRole('definition').filter({hasText:'≈'})).toHaveCount(0)
  const sources=card.locator('dl[aria-label="Источники полей"]')
  await expect(sources.locator('dt')).toHaveText(['Open Food Facts','Этикетка','Вручную'])
  await expect(sources.locator('dd').nth(0).locator('p').first()).toHaveText('Название · Размер упаковки · База КБЖУ · ккал · Белки, г')
  await expect(sources.locator('dd').nth(1)).toHaveText('Бренд · Состав · Жиры, г')
  await expect(sources.locator('dd').nth(2)).toHaveText('Углеводы, г')
  await expect(sources.getByText('Open Food Facts',{exact:true})).toHaveCount(1)
  await expect(sources.getByRole('link',{name:'Open Food Facts',exact:true})).toHaveAttribute('href','https://world.openfoodfacts.org/product/4607047610733')
  await expect(sources.locator('time')).toHaveAttribute('datetime','2026-12-27T15:05:13.000Z')
  const localized=await page.evaluate(()=>new Date('2026-12-27T15:05:13.000Z').toLocaleDateString('ru-RU',{dateStyle:'medium'}))
  await expect(sources.locator('time')).toHaveText(localized)
  await expect(sources).toContainText('Код: 4607047610733')
  await expect(sources).toContainText('Лицензия: ODbL 1.0 / DbCL 1.0')
  const geometry=await sources.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,viewport:window.innerWidth,document:document.documentElement.scrollWidth,
    noCards:Array.from(el.children).every(child=>getComputedStyle(child).boxShadow==='none')}))
  expect(geometry.noCards).toBe(true)
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.width+1)
  expect(geometry.document).toBeLessThanOrEqual(geometry.viewport+1)
  await sources.scrollIntoViewIfNeeded()
  await sources.screenshot({path:testInfo.outputPath('grouped-sources.png')})

  for(const [title,term,description] of [
    ['Старая карточка без полей','Open Food Facts','Оригинальная карточка товара'],
    ['Ручная карточка','Вручную','Название · Размер упаковки'],
    ['Старая карточка этикетки','Этикетка','Оригинальная карточка товара'],
  ]){
    const row=page.getByRole('listitem').filter({has:page.getByText(title!,{exact:true})})
    await row.getByText('КБЖУ и источники',{exact:true}).click()
    const details=row.locator('dl[aria-label="Источники полей"]')
    await expect(details.locator('dt')).toHaveText(term!)
    await expect(details.locator('dd')).toContainText(description!)
    await expect(details.locator('dt')).toHaveCount(1)
  }
  expect(await snapshot(page)).toEqual(before)
})
