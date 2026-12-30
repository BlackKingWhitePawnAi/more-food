import {openCatalogueCreate} from './catalogue-header-helper'
import {productMenuAction} from './product-menu-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {discardChangedDraft} from './question-helper'

async function saved(page:Page){
  return page.evaluate(()=>new Promise<Array<{id:string;name:string;brand?:string;fieldSources?:Record<string,string>}>>((resolve,reject)=>{
    const req=indexedDB.open('more-food')
    req.onerror=()=>reject(req.error)
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('products','readonly'),all=tx.objectStore('products').getAll()
      tx.oncomplete=()=>{db.close();resolve(all.result)}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
}

test('brand autocomplete suggests committed names, keeps free input and edits only the current product',async({page,isMobile},info)=>{
  await page.setViewportSize({width:isMobile?320:1024,height:800})
  await page.addInitScript(()=>{
    const viewport=Object.assign(new EventTarget(),{offsetLeft:0,offsetTop:0,width:innerWidth,height:innerHeight,scale:1})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    Object.assign(window,{resizeBrandViewport:(height:number)=>{viewport.height=height;viewport.dispatchEvent(new Event('resize'))}})
  })
  let external=0
  await page.route('https://world.openfoodfacts.org/**',route=>{external++;return route.abort()})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  const screen=page.getByRole('region',{name:'Каталог продуктов'})
  async function open(name:string){
    await openCatalogueCreate(screen,'product')
    const dialog=page.getByRole('dialog',{name:'Новый товар',exact:true})
    await chooseIngredient(dialog,'Ингредиент','Гречневая крупа сухая')
    await dialog.getByLabel('Название',{exact:true}).fill(name)
    await dialog.getByLabel('Размер упаковки',{exact:true}).fill('250')
    return dialog
  }
  for(const [name,brand] of [['Первый тест','ВкусВилл тест'],['Второй тест','вкусвилл тест'],['Третий тест','Супер Вкус тест'],['Четвёртый тест','Milka test']] as const){
    const dialog=await open(name)
    await dialog.getByRole('combobox',{name:'Бренд',exact:true}).fill(brand)
    await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
    await expect(dialog).toHaveCount(0)
  }
  const baseline=await saved(page)
  const dialog=await open('Предложение тест')
  const brand=dialog.getByRole('combobox',{name:'Бренд',exact:true})
  const list=dialog.getByRole('listbox',{name:'Бренд',exact:true})
  await expect(list).toHaveCount(0)
  await brand.fill('ВКУС')
 const clear=dialog.getByRole('button',{name:'Очистить поле: Бренд',exact:true})
 const clearBox=await clear.boundingBox();expect(clearBox!.width).toBeGreaterThanOrEqual(48);expect(clearBox!.height).toBeGreaterThanOrEqual(48)
 await clear.click();await expect(brand).toHaveValue('');await expect(brand).toBeFocused();expect(await saved(page)).toEqual(baseline)
 await brand.fill('ВКУС')
  await expect(brand).toHaveValue('ВКУС')
  await expect(list.getByRole('option')).toHaveCount(2)
  await expect(list.getByRole('option').first()).toHaveText(/вкусвилл/i)
  await expect(list.getByRole('option').last()).toHaveText('Супер Вкус тест')
  expect(await saved(page)).toEqual(baseline)
  await brand.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(brand).toHaveValue('ВКУС')
  await expect(list).toHaveCount(0)
  await brand.press('ArrowDown')
  await expect(brand).toHaveAttribute('aria-activedescendant',/.+/)
  await brand.press('Enter')
  await expect(brand).toHaveValue(/вкусвилл тест/i)
  await expect(list).toHaveCount(0)
  await expect(brand).toHaveAccessibleDescription('Источник: Введено вручную')
  await brand.fill('MIL')
  await expect(list.getByRole('option',{name:'Milka test'})).toBeVisible()
  if(isMobile){
    await page.locator('html').evaluate(el=>el.style.fontSize='200%')
    await page.evaluate(()=> (window as Window&{resizeBrandViewport?:(height:number)=>void}).resizeBrandViewport!(450))
    const option=list.getByRole('option',{name:'Milka test',exact:true})
    await expect.poll(()=>option.evaluate(el=>{
      const r=el.getBoundingClientRect(),box=el.closest('[role=listbox]')!.getBoundingClientRect()
      return box.top>=0&&box.bottom<=451&&box.left>=0&&box.right<=innerWidth+1&&document.elementFromPoint(r.left+8,Math.max(r.top,box.top)+Math.min(8,box.height/2))?.closest('[role=option]')===el
    })).toBe(true)
    const panel=list.locator('..')
    if(await panel.getAttribute('data-side')==='above'){
      const caption=await brand.locator('..').locator('[data-mf-floating-caption]').boundingBox()
      const menu=await panel.boundingBox()
      expect(menu!.y+menu!.height).toBeLessThanOrEqual(caption!.y+1)
    }
    await page.screenshot({path:info.outputPath('brand-keyboard-320.png')})
    await option.tap()
    await page.evaluate(()=> (window as Window&{resizeBrandViewport?:(height:number)=>void}).resizeBrandViewport!(800))
    await page.locator('html').evaluate(el=>el.style.fontSize='')
  }else await list.getByRole('option',{name:'Milka test',exact:true}).click()
  await expect(brand).toHaveValue('Milka test')
  await expect(list).toHaveCount(0)
  await brand.fill('Новая марка 125')
  await expect(list).toHaveCount(0)
  expect(await saved(page)).toEqual(baseline)
  await dialog.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  const after=await saved(page)
  expect(after).toHaveLength(baseline.length+1)
  expect(after.find(item=>item.name==='Предложение тест')).toMatchObject({brand:'Новая марка 125',fieldSources:{brand:'manual'}})
  const row=screen.getByRole('listitem').filter({hasText:'Новая марка 125 · Предложение тест'})
  await productMenuAction(row,'Изменить')
  const edit=page.getByRole('dialog',{name:'Редактировать товар',exact:true})
  const editBrand=edit.getByRole('combobox',{name:'Бренд',exact:true})
  await expect(editBrand).toHaveValue('Новая марка 125')
  await expect(edit.getByRole('listbox',{name:'Бренд',exact:true})).toHaveCount(0)
  await editBrand.fill('мил')
  await expect(edit.getByRole('listbox',{name:'Бренд',exact:true})).toHaveCount(0)
  await editBrand.fill('mil')
  await expect(edit.getByRole('option',{name:'Milka test'})).toBeVisible()
  await edit.getByRole('option',{name:'Milka test'}).click()
  await expect(editBrand).toHaveValue('Milka test')
  await editBrand.clear()
  await expect(edit.getByRole('listbox',{name:'Бренд',exact:true})).toHaveCount(0)
  await edit.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(edit).toHaveCount(0)
  const final=await saved(page)
  const changed=final.find(item=>item.name==='Предложение тест')
  expect(changed?.brand).toBeUndefined()
  expect(changed?.fieldSources?.brand).toBeUndefined()
  expect(final.filter(item=>item.id!==changed?.id)).toEqual(baseline)
  expect(external).toBe(0)

  // Closing an edited draft after a suggestion must not create a new entry.
  const cancelled=await open('Отменённый товар')
  await cancelled.getByRole('combobox',{name:'Бренд',exact:true}).fill('mil')
  await cancelled.getByRole('option',{name:'Milka test'}).click()
  await cancelled.getByRole('button',{name:'Закрыть карточку товара'}).click()
  await discardChangedDraft(page)
  await expect(cancelled).toHaveCount(0)
  expect(await saved(page)).toEqual(final)
})
