import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {productMenuAction} from './product-menu-helper'
import { chooseIngredient } from './search-select-helper'
import { expect, test } from '@playwright/test'

test('creates a recipe from a real catalogue entry, persists fraction basis, edits and deletes', async ({ page }) => {
  await page.goto('./')
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' })
  await navigation.getByRole('button', { name: 'Продукты', exact: true }).click()
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название', { exact: true }).fill('Гречка тестовая')
  await page.getByLabel('Размер упаковки').fill('800')
  await page.getByLabel('ккал', { exact: true }).fill('100')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Гречка тестовая', { exact: true })).toBeVisible()

  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Тестовый рецепт')
  await page.getByLabel('Порции').fill('2')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая','гречка')
  await chooseIngredient(page,'Товар 1','Гречка тестовая · 800 г')
  await page.getByRole('combobox', { name: 'Единица 1', exact: true }).selectOption('package')
  await page.getByLabel('Количество 1').fill('1/2')
  await expect(page.getByText('Нормализовано: 400 г')).toBeVisible()
  await expect(page.getByRole('region', { name: 'КБЖУ всего блюда' })).toContainText('400')
  await expect(page.getByRole('region', { name: 'КБЖУ на порцию' })).toContainText('200')
  await expect(page.getByRole('region', { name: 'КБЖУ на порцию' })).toContainText('≈')
  await expect(page.getByRole('region', { name: 'КБЖУ на порцию' })).not.toContainText('Ориентировочно')

  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Тестовый рецепт' })).toBeVisible()
  await expect(page.getByText('Зафиксированная фасовка: 800 г')).toBeVisible()
  await page.reload()
  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Тестовый рецепт' })).toBeVisible()

  await navigation.getByRole('button', { name: 'Продукты', exact: true }).click()
  await page.getByRole('button', { name: /^Товары \(/ }).click()
  await productMenuAction(page.getByRole('listitem').filter({hasText:'Гречка тестовая'}),'Изменить')
  await page.getByLabel('Размер упаковки').fill('900')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await page.getByRole('button', { name: 'Редактировать рецепт' }).click()
  await expect(page.getByText('Основа фасовки: 800 г')).toBeVisible()
  await expect(page.getByText('Нормализовано: 400 г')).toBeVisible()
  await page.getByLabel('Название рецепта').fill('Обновлённый рецепт')
  await page.getByLabel('Количество 1').fill('1/4')
  await expect(page.getByText('Нормализовано: 200 г')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Обновлённый рецепт' })).toBeVisible()
  await expect(page.getByText('Зафиксированная фасовка: 800 г')).toBeVisible()
  await page.getByRole('button', { name: 'Редактировать рецепт' }).click()
  await page.getByRole('button', { name: 'Применить текущую фасовку 1' }).click()
  await expect(page.getByText('Нормализовано: 225 г')).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByText('Зафиксированная фасовка: 900 г')).toBeVisible()
  await page.getByRole('button', { name: 'Удалить рецепт', exact: true }).click()
  await page.getByRole('button', { name: 'Да, удалить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Обновлённый рецепт' })).not.toBeVisible()
  await page.reload()
  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await page.getByRole('button',{name:'Мои рецепты (0)',exact:true}).click()
  await expect(page.getByRole('heading', { name: 'Храните свои рецепты' })).toBeVisible()
})

test('incompatible quantity does not save, then a valid one saves with unknown nutrition', async ({ page,isMobile }) => {
  await page.goto('./')
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' })
  await navigation.getByRole('button', { name: 'Продукты', exact: true }).click()
  await openCatalogueCreate(page,'ingredient')
  await page.getByLabel('Название', { exact: true }).fill('Неизвестный тестовый ингредиент')
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByText('Неизвестный тестовый ингредиент', { exact: true })).toBeVisible()
  await navigation.getByRole('button', { name: 'Рецепты', exact: true }).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Без выдуманных КБЖУ')
  await chooseIngredient(page,'Ингредиент 1','Неизвестный тестовый ингредиент','Неизвестный тестовый ингредиент')
  await page.getByRole('combobox', { name: 'Единица 1', exact: true }).selectOption('ml')
  await page.getByLabel('Количество 1').fill('100')
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('alert')).toContainText('плотность')
  const count=()=>page.evaluate(()=>new Promise<number>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{const db=open.result,request=db.transaction('recipes','readonly').objectStore('recipes').count();request.onsuccess=()=>{db.close();resolve(request.result)};request.onerror=()=>{db.close();reject(request.error)}}
  }))
  expect(await count()).toBe(0)
  if(isMobile){
    await page.setViewportSize({width:320,height:760})
    await page.evaluate(()=>document.documentElement.style.fontSize='200%')
    const host=page.getByRole('dialog',{name:'Новый рецепт'}).locator('[data-notification-host]')
    // The fixed notice stays in the native dialog top layer and within
    // the visible viewport, including after a text resize.
    await host.scrollIntoViewIfNeeded()
    const samples=await host.evaluate(async el=>{
      const result:number[][]=[]
      for(let i=0;i<12;i++){
        await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
        const b=el.getBoundingClientRect();result.push([b.x,b.y,b.width,b.height])
      }
      return result
    })
    expect(Math.max(...samples.flatMap(row=>row.map((value,index)=>Math.abs(value-samples[0]![index]!))))).toBeLessThanOrEqual(1)
    const compact=host.locator('[data-notice-more]')
    if(!await host.locator('[data-notice-visible=true]').count())await compact.click()
    const geometry=await host.evaluate(el=>{const dialog=el.closest('dialog')!
      return {top:el.getBoundingClientRect().top,bottom:el.getBoundingClientRect().bottom,modal:dialog.matches(':modal'),viewportHeight:window.visualViewport?.height??window.innerHeight,
      bodyPointer:getComputedStyle(el.querySelector<HTMLElement>('[data-notice-visible=true]')!).pointerEvents,dismissPointer:getComputedStyle(el.querySelector<HTMLElement>('[data-notice-visible=true] button')!).pointerEvents}})
    expect(geometry.modal).toBe(true)
    expect(geometry.top).toBeGreaterThanOrEqual(0)
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight+1)
    expect(geometry.bodyPointer).toBe('auto')
    expect(geometry.dismissPointer).toBe('auto')
    if(await compact.count()&&await compact.getAttribute('aria-expanded')==='true')await compact.click()
  }
  await page.getByRole('combobox', { name: 'Единица 1', exact: true }).selectOption('g')
  // Persistent notice remains while the corrected form is available by pointer.
  await expect(page.getByRole('alert')).toContainText('плотность')
  expect(await count()).toBe(0)
  await page.getByRole('button', { name: 'Сохранить рецепт' }).click()
  await expect(page.getByRole('heading', { name: 'Без выдуманных КБЖУ' })).toBeVisible()
  expect(await count()).toBe(1)
  await expect(page.getByRole('alert')).toContainText('плотность')
  await page.locator('[data-notice-visible=true]').filter({hasText:'плотность'}).getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(page.getByRole('alert').filter({hasText:'плотность'})).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'КБЖУ всего блюда' })).toContainText('Неизвестно')
})

test('saved recipe sort keeps unknown calories last in either direction',async({page,isMobile})=>{
 await page.goto('./')
 const nav=page.getByRole('navigation',{name:'Основная навигация'})
 await nav.getByRole('button',{name:'Продукты',exact:true}).click()
 await openCatalogueCreate(page,'ingredient')
 await page.getByLabel('Название',{exact:true}).fill('Неизвестный сортировочный ингредиент')
 await page.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(page.getByText('Неизвестный сортировочный ингредиент',{exact:true})).toBeVisible()
 await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
 for(const [name,ingredient,amount] of [['Я Маленький','Гречневая крупа сухая','50'],['Б Большой','Гречневая крупа сухая','150'],['А Неизвестный','Неизвестный сортировочный ингредиент','10']]){
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill(name!)
  await chooseIngredient(page,'Ингредиент 1',ingredient!)
  await page.getByLabel('Количество 1').fill(amount!)
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:name!,exact:true})).toBeVisible()
 }
 const sorting=page.getByLabel('Сортировка моих рецептов',{exact:true})
 const titles=()=>page.getByRole('heading',{name:/^(Я Маленький|Б Большой|А Неизвестный)$/}).allTextContents()
 await sorting.selectOption('kcal:asc')
 await expect.poll(titles).toEqual(['Я Маленький','Б Большой','А Неизвестный'])
 await sorting.selectOption('kcal:desc')
 await expect.poll(titles).toEqual(['Б Большой','Я Маленький','А Неизвестный'])
 await sorting.selectOption('title:asc')
 await expect.poll(titles).toEqual(['А Неизвестный','Б Большой','Я Маленький'])
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)}
})
