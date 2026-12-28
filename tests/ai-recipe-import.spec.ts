import {discardChangedDraft} from './question-helper'
import {test,expect,type Page} from '@playwright/test'
async function count(page:Page){return page.evaluate(()=>new Promise<number>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{
 const db=req.result,request=db.transaction('recipes','readonly').objectStore('recipes').count()
 request.onsuccess=()=>{db.close();resolve(request.result)};request.onerror=()=>{db.close();reject(request.error)}
 }
}))}
const source=JSON.stringify({schemaVersion:1,recipes:[
 {title:'Гречка из ИИ',servings:2,category:'lunch',instructions:'Сварить',items:[{name:'Гречка',amount:160,unit:'g',rawText:'Гречка 160 г'}]},
 {title:'Другой рецепт',servings:null,category:null,instructions:null,items:[{name:'Соль',amount:null,unit:null,rawText:'Соль по вкусу'}]}
]})
test('AI JSON preview, explicit per-recipe save, source guard and smart filters',async({page})=>{
 await page.goto('./')
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 await page.getByRole('button',{name:'Импорт с ИИ'}).click()
 const importer=page.getByRole('dialog',{name:'Импорт рецептов с ИИ'})
 await importer.getByLabel('JSON рецептов').fill(source)
 await importer.getByRole('button',{name:'Проверить JSON'}).click()
 const choose=importer.getByRole('button',{name:'Проверить рецепт «Гречка из ИИ»'})
 await expect(choose).toBeVisible()
 await importer.getByRole('button',{name:'Проверить JSON'}).click()
 const replace=page.getByRole('dialog',{name:'Заменить черновик рецептов?'})
 await expect(replace.getByRole('button',{name:'Оставить прежний'})).toBeFocused()
 await replace.getByRole('button',{name:'Оставить прежний'}).click()
 await expect(choose).toBeVisible()
 expect(await count(page)).toBe(0)
 await importer.getByLabel('JSON рецептов').fill(source+' ')
 await expect(choose).toBeDisabled()
 await importer.getByRole('button',{name:'Вернуть прежний JSON'}).click()
 await choose.click()
 const review=page.getByRole('dialog',{name:'Проверка рецепта'})
 await expect(review.getByLabel('Название из текста')).toHaveValue('Гречка из ИИ')
 await expect(review.getByRole('combobox',{name:'Ингредиент строки 1'})).toHaveValue(/Гречневая крупа сухая/)
 await expect(review.getByLabel('Подтверждаю данные строки 1')).toHaveCount(0)
 await review.getByRole('button',{name:'Перенести в форму рецепта'}).click()
 const editor=page.getByRole('dialog',{name:'Новый рецепт'})
 await expect(editor.getByRole('button',{name:'Обед',exact:true})).toHaveAttribute('aria-pressed','true')
 expect(await count(page)).toBe(0)
 await editor.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(importer.getByText('Сохранён',{exact:true})).toBeVisible()
 expect(await count(page)).toBe(1)
 await importer.getByRole('button',{name:'Проверить рецепт «Другой рецепт»'}).click()
 await expect(review.getByLabel('Порции из текста')).toHaveValue('')
 await expect(review.getByLabel('Количество строки 1')).toHaveValue('')
 await review.getByRole('button',{name:'Отмена импорта'}).click();await discardChangedDraft(page)
 await importer.getByRole('button',{name:'Закрыть импорт',exact:true}).click();await discardChangedDraft(page)
 await expect(page.getByRole('heading',{name:'Гречка из ИИ'})).toBeVisible()
 const filters=page.getByRole('region',{name:'Умные фильтры'})
 await filters.getByRole('button',{name:'Завтрак',exact:true}).click()
 await expect(page.getByRole('heading',{name:'Гречка из ИИ'})).toHaveCount(0)
 await filters.getByRole('button',{name:'Обед',exact:true}).click()
 await expect(page.getByRole('heading',{name:'Гречка из ИИ'})).toBeVisible()
 await filters.getByRole('button',{name:'Без мяса',exact:true}).click()
 await expect(page.getByRole('heading',{name:'Нет совпадений'})).toBeVisible()
 await filters.getByRole('button',{name:/Сбросить/}).click()
 await expect(page.getByRole('heading',{name:'Гречка из ИИ'})).toBeVisible()
 expect(await count(page)).toBe(1)
})

 test('fully saved AI batch closes via Done without discard question',async({page})=>{
 await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click();await page.getByRole('button',{name:'Импорт с ИИ'}).click()
 const importer=page.getByRole('dialog',{name:'Импорт рецептов с ИИ'}),single=JSON.parse(source);single.recipes=single.recipes.slice(0,1)
 await importer.getByLabel('JSON рецептов').fill(JSON.stringify(single));await importer.getByRole('button',{name:'Проверить JSON'}).click();await importer.getByRole('button',{name:'Проверить рецепт «Гречка из ИИ»'}).click()
 await page.getByRole('dialog',{name:'Проверка рецепта'}).getByRole('button',{name:'Перенести в форму рецепта'}).click();await page.getByRole('dialog',{name:'Новый рецепт'}).getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(importer.getByText('Сохранён',{exact:true})).toBeVisible();expect(await count(page)).toBe(1)
 await importer.getByRole('button',{name:'Готово',exact:true}).click();await expect(importer).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Закрыть без сохранения?'})).toHaveCount(0);expect(await count(page)).toBe(1)
})
