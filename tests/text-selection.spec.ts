import {openNewRecipe,newRecipeTrigger} from './recipe-header-helper'
import {expect,test,type Locator} from '@playwright/test'
const selection=(el:Locator)=>el.evaluate(e=>({standard:getComputedStyle(e).userSelect,webkit:getComputedStyle(e).getPropertyValue('-webkit-user-select')}))

test('UI taps are not text selection, while form input and copyable recipe content remain selectable',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:393,height:820})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  const heading=page.locator('main > header h1'),add=newRecipeTrigger(page)
  for(const chrome of [heading,add,nav.getByRole('button',{name:'Рецепты',exact:true}),page.getByRole('button',{name:'Карта',exact:true})]){
    await expect(chrome).toBeVisible()
    expect(await selection(chrome)).toEqual({standard:'none',webkit:'none'})
  }
  if(!isMobile){
    const box=(await heading.boundingBox())!
    await page.mouse.move(box.x+3,box.y+box.height/2)
    await page.mouse.down()
    await page.mouse.move(box.x+box.width-3,box.y+box.height/2,{steps:6})
    await page.mouse.up()
  }else await heading.tap()
  expect(await page.evaluate(()=>window.getSelection()?.toString()??'')).toBe('')
  await openNewRecipe(page)
  const recipe=page.getByRole('dialog',{name:'Новый рецепт'})
  const field=recipe.getByLabel('Название рецепта',{exact:true})
  expect(await selection(field)).toEqual({standard:'text',webkit:'text'})
  await field.fill('Проверка копирования')
  await field.selectText()
  expect(await field.evaluate(el=>((el as HTMLInputElement).selectionEnd??0)-((el as HTMLInputElement).selectionStart??0))).toBe('Проверка копирования'.length)
  await recipe.getByLabel('Приготовление (необязательно)').fill('Инструкция')
  expect(await selection(recipe.getByLabel('Приготовление (необязательно)'))).toEqual({standard:'text',webkit:'text'})
  await recipe.getByRole('button',{name:'Отмена',exact:true}).click()
  await page.getByRole('button',{name:'Не сохранять',exact:true}).click()
  await expect(recipe).toHaveCount(0)
  await page.getByRole('button',{name:'Импорт с ИИ',exact:true}).click()
  await page.getByText('Посмотреть инструкцию',{exact:true}).click()
  const prompt=page.getByRole('textbox',{name:'Промпт для ИИ',exact:true})
  await expect(prompt).toBeVisible()
  expect(await selection(prompt)).toEqual({standard:'text',webkit:'text'})
  await prompt.selectText()
  expect(await prompt.evaluate(el=>(el as HTMLTextAreaElement).selectionEnd-(el as HTMLTextAreaElement).selectionStart)).toBeGreaterThan(0)
})
