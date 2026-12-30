import {openNewRecipe} from './recipe-header-helper'
import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

async function rows(page:Page){
  return page.evaluate(()=>new Promise<Array<{title:string,category?:string}>>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{const db=open.result;const request=db.transaction('recipes','readonly').objectStore('recipes').getAll();request.onsuccess=()=>{db.close();resolve(request.result)};request.onerror=()=>{db.close();reject(request.error)}}
  }))
}

test('optional recipe categories persist, clear, and live search filters recipes by title or ingredient alias',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:740})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
  const categoryGroup=page.getByRole('group',{name:'Категория (необязательно)',exact:true})
  const choice=(label:string)=>categoryGroup.getByRole('button',{name:label,exact:true})
  const add=async(title:string,ingredient:string,category?:string)=>{
    await openNewRecipe(page)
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
  const trigger=page.getByRole('searchbox',{name:'Поиск рецептов',exact:true})
  await trigger.fill('гречка')
  await expect(card('Утренняя каша')).toBeVisible()
  await expect(card('Овощная закуска')).toHaveCount(0)
  await expect(page.getByText('Найдено: 1',{exact:true})).toBeVisible()
  await trigger.fill('овощная')
  await expect(card('Овощная закуска')).toBeVisible()
  await expect(card('Утренняя каша')).toHaveCount(0)
  await trigger.fill('не существующее блюдо')
  await expect(page.getByText('Нет совпадений',{exact:true})).toBeVisible()
  await expect(page.getByText('Найдено: 0',{exact:true})).toBeVisible()
  await trigger.clear()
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
  const dims=await page.evaluate(()=>({inner:innerWidth,root:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll<HTMLElement>('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.right>innerWidth+1&&getComputedStyle(el).position!=='absolute'&&!el.closest('[data-no-swipe-start]')}).slice(0,25).map(el=>({name:el.tagName,class:el.className,right:el.getBoundingClientRect().right,text:el.textContent?.slice(0,30)}))}))
  expect(dims.root,JSON.stringify(dims)).toBeLessThanOrEqual(dims.inner+1)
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
  await trigger.fill('Утренняя каша')
  await card('Утренняя каша').getByRole('button',{name:'Удалить рецепт'}).click()
  await page.getByRole('dialog',{name:'Удаление рецепта'}).getByRole('button',{name:'Да, удалить рецепт'}).click()
  await expect(page.getByText('Найдено: 0',{exact:true})).toBeVisible()
  await trigger.clear()
  await expect(card('Овощная закуска')).toBeVisible()
})
