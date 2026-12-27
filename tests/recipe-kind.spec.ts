import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

async function rows(page:Page){
  return page.evaluate(()=>new Promise<Array<{title:string,category?:string}>>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{const db=open.result;const request=db.transaction('recipes','readonly').objectStore('recipes').getAll();request.onsuccess=()=>{db.close();resolve(request.result)};request.onerror=()=>{db.close();reject(request.error)}}
  }))
}

test('optional recipe categories persist, clear, and autocomplete selects exact recipes by title or ingredient alias',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:740})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  const categoryGroup=page.getByRole('group',{name:'Категория (необязательно)',exact:true})
  const choice=(label:string)=>categoryGroup.getByRole('button',{name:label,exact:true})
  const add=async(title:string,ingredient:string,category?:string)=>{
    await page.getByRole('button',{name:'Добавить рецепт'}).click()
    await expect(choice('Без категории')).toHaveAttribute('aria-pressed','true')
    await page.getByLabel('Название рецепта').fill(title)
    await chooseIngredient(page,'Ингредиент 1',ingredient)
    await page.getByLabel('Количество 1').fill('100')
    if(category){await choice(category).click();await expect(choice(category)).toHaveAttribute('aria-pressed','true')}
    await page.getByRole('button',{name:'Сохранить рецепт'}).click()
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible()
  }
  await add('Утренняя каша','Гречневая крупа сухая','Завтрак')
  await add('Овощная закуска','Капуста краснокочанная сырая')
  const card=(title:string)=>page.getByRole('article').filter({has:page.getByRole('heading',{name:title,exact:true})})
  await expect(card('Утренняя каша').getByText('Завтрак',{exact:true})).toBeVisible()
  await expect(card('Овощная закуска').getByText('Завтрак',{exact:true})).toHaveCount(0)
  let data=await rows(page)
  expect(data.find(row=>row.title==='Утренняя каша')?.category).toBe('breakfast')
  expect(data.find(row=>row.title==='Овощная закуска')).not.toHaveProperty('category')
  await page.reload()
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(card('Утренняя каша').getByText('Завтрак',{exact:true})).toBeVisible()
  const trigger=page.getByRole('combobox',{name:'Поиск рецептов',exact:true})
  const open=async()=>{await trigger.click();return page.getByRole('combobox',{name:'Поиск рецептов',exact:true})}
  let search=await open()
  await search.fill('гречка')
  await expect(page.getByRole('option',{name:'Утренняя каша',exact:true})).toBeVisible()
  await expect(page.getByRole('option',{name:'Овощная закуска',exact:true})).toHaveCount(0)
  // Typing does not change the selected recipe or hide the other cards.
  await expect(card('Овощная закуска')).toBeVisible()
  await page.getByRole('option',{name:'Утренняя каша',exact:true}).click()
  await expect(card('Утренняя каша')).toBeVisible()
  await expect(card('Овощная закуска')).toHaveCount(0)
  await expect(page.getByText('Найдено: 1',{exact:true})).toBeVisible()
  search=await open()
  await search.fill('овощная')
  await page.getByRole('option',{name:'Овощная закуска',exact:true}).click()
  await expect(card('Овощная закуска')).toBeVisible()
  await expect(card('Утренняя каша')).toHaveCount(0)
  search=await open()
  await search.fill('не существующее блюдо')
  await expect(page.getByText('Ничего не найдено',{exact:true})).toBeVisible()
  await search.press('Escape')
  await expect(card('Овощная закуска')).toBeVisible()
  await open()
  await page.getByRole('option',{name:'Все рецепты',exact:true}).click()
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByText('Найдено: 2',{exact:true})).toBeVisible()
  await card('Утренняя каша').getByRole('button',{name:'Редактировать рецепт'}).click()
  await expect(choice('Завтрак')).toHaveAttribute('aria-pressed','true')
  await choice('Десерт').click()
  await expect(choice('Десерт')).toHaveAttribute('aria-pressed','true')
  await choice('Десерт').click()
  await expect(choice('Без категории')).toHaveAttribute('aria-pressed','true')
  // Verify the complete visible group at the smallest text-scaled viewport.
  await page.setViewportSize({width:320,height:740})
  await page.addStyleTag({content:'html{font-size:200%}'})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  const buttons=await categoryGroup.getByRole('button').evaluateAll(elements=>elements.map(element=>({height:element.getBoundingClientRect().height,scroll:element.scrollWidth,client:element.clientWidth})))
  expect(buttons).toHaveLength(6)
  for(const button of buttons){expect(button.height).toBeGreaterThanOrEqual(48);expect(button.scroll).toBeLessThanOrEqual(button.client+1)}
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(card('Утренняя каша').getByText('Завтрак',{exact:true})).toHaveCount(0)
  data=await rows(page)
  expect(data.find(row=>row.title==='Утренняя каша')).not.toHaveProperty('category')
  await page.reload()
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  await expect(card('Утренняя каша')).toBeVisible()
  await expect(card('Утренняя каша').getByText('Завтрак',{exact:true})).toHaveCount(0)
  // Deleting the selected recipe restores the unfiltered list, not a stale ID.
  await chooseRecipe()
  async function chooseRecipe(){const input=await open();await input.fill('Утренняя каша');await page.getByRole('option',{name:'Утренняя каша',exact:true}).click()}
  await card('Утренняя каша').getByRole('button',{name:'Удалить рецепт'}).click()
  await page.getByRole('dialog',{name:'Удаление рецепта'}).getByRole('button',{name:'Да, удалить рецепт'}).click()
  await expect(card('Овощная закуска')).toBeVisible()
  await expect(trigger).toHaveAttribute('placeholder','Все рецепты')
})
