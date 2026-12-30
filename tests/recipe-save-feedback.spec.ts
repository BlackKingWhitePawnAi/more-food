import {openNewRecipe} from './recipe-header-helper'
import { chooseIngredient, ingredientTrigger, openIngredient } from './search-select-helper'
import { expect, test, type Page } from '@playwright/test'

async function openForm(page: Page) {
  await page.goto('./')
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Рецепты', exact: true }).click()
  await openNewRecipe(page)
}
async function countRecipes(page: Page) {
  return page.evaluate(() => new Promise<number>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const request=db.transaction('recipes','readonly').objectStore('recipes').count()
      request.onsuccess=()=>{db.close();resolve(request.result)}
      request.onerror=()=>{db.close();reject(request.error)}
    }
  }))
}

test('manual save gives explicit validation, focuses missing field, preserves and confirms recipe',async({page,isMobile})=>{
  await openForm(page)
  const save=page.getByRole('button',{name:'Сохранить рецепт'})
  const press=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'}).first();if(await close.isVisible())await close.click();if(isMobile)await save.tap();else await save.click()}
  await press()
  await expect(page.getByRole('alert')).toContainText('название рецепта')
  await expect(page.getByLabel('Название рецепта')).toBeFocused()
  await expect(page.getByLabel('Название рецепта')).toHaveAttribute('aria-invalid','true')
  await expect(page.getByLabel('Название рецепта')).toHaveAccessibleDescription('Укажите название рецепта.')
  await page.getByLabel('Название рецепта').fill('Рецепт после исправления')
  await page.getByLabel('Порции').fill('')
  await press()
  await expect(page.getByRole('alert')).toContainText('число порций')
  await expect(page.getByLabel('Порции')).toBeFocused()
  await page.getByLabel('Порции').fill('2')
  await (await openIngredient(page,'Ингредиент 1')).fill('гречка')
  await page.getByLabel('Количество 1').fill('125')
  await press()
  await expect(page.getByRole('alert')).toContainText('Выберите ингредиент')
  await expect(ingredientTrigger(page,'Ингредиент 1')).toBeFocused()
  await expect(page.getByLabel('Название рецепта')).toHaveValue('Рецепт после исправления')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая')
  await expect(page.getByLabel('Количество 1')).toHaveValue('125')
  await page.getByLabel('Количество 1').fill('')
  await press()
  await expect(page.getByRole('alert')).toContainText('Позиция 1')
  await expect(page.getByLabel('Количество 1')).toBeFocused()
  await page.getByLabel('Количество 1').fill('125')
  await page.getByLabel('Масса готового блюда, г (необязательно)').fill('0')
  await press()
  await expect(page.getByRole('alert')).toContainText('массу готового блюда')
  await expect(page.getByLabel('Масса готового блюда, г (необязательно)')).toBeFocused()
  await page.getByLabel('Масса готового блюда, г (необязательно)').fill('')
  expect(await countRecipes(page)).toBe(0)
  await press()
  await expect(page.getByRole('status').filter({hasText:'Рецепт «Рецепт после исправления» сохранён.'})).toHaveText('Рецепт «Рецепт после исправления» сохранён.')
  await expect(page.getByRole('heading',{name:'Рецепт после исправления'})).toBeVisible()
  expect(await countRecipes(page)).toBe(1)
  await page.reload()
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Рецепт после исправления'})).toBeVisible()
})

test('storage failure preserves draft and retry double-submit records only one recipe',async({page})=>{
  await openForm(page)
  await page.getByLabel('Название рецепта').fill('Повторная попытка')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая')
  await page.getByLabel('Количество 1').fill('100')
  await page.evaluate(()=>{
    const original=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value:unknown,key?:IDBValidKey) {
      if(this.name==='recipes') throw new DOMException('Тестовый сбой','QuotaExceededError')
      return key===undefined?original.call(this,value):original.call(this,value,key)
    }
    Object.defineProperty(window,'restoreTestPut',{value:()=>{IDBObjectStore.prototype.put=original},configurable:true})
  })
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('alert')).toContainText('Рецепт не сохранён')
  await page.getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(page.locator('form').getByText('Рецепт не сохранён.',{exact:false})).toHaveCount(0)
  await expect(page.getByLabel('Название рецепта')).toHaveValue('Повторная попытка')
  await expect(page.getByLabel('Количество 1')).toHaveValue('100')
  expect(await countRecipes(page)).toBe(0)
  await page.evaluate(()=>{(window as Window & {restoreTestPut?:()=>void}).restoreTestPut?.()})
  await page.getByRole('button',{name:'Сохранить рецепт'}).evaluate(button=>{
    const form=(button as HTMLButtonElement).form!
    form.requestSubmit()
    form.requestSubmit()
  })
  await expect(page.getByRole('status').filter({hasText:'Рецепт «Повторная попытка» сохранён.'})).toHaveText('Рецепт «Повторная попытка» сохранён.')
  await expect(page.getByRole('heading',{name:'Повторная попытка'})).toBeVisible()
  expect(await countRecipes(page)).toBe(1)
})
