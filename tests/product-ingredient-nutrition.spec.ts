import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {productMenuAction} from './product-menu-helper'
import {expect,test,type Page,type Locator} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {discardChangedDraft} from './question-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
async function setup(page:Page){
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер',exact:true})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('ingredients','readwrite'),store=tx.objectStore('ingredients')
  const rows=[{id:'nutri-a',name:'Ингредиент А КБЖУ',baseUnit:'g',defaultNutrition:{basis:'per100g',kcal:100,proteinG:10,fatG:0,carbsG:null}},{id:'nutri-b',name:'Ингредиент Б КБЖУ',baseUnit:'g',defaultNutrition:{basis:'per100g',kcal:200,proteinG:20,fatG:5,carbsG:30}},{id:'nutri-liquid',name:'Ингредиент В КБЖУ',baseUnit:'ml',defaultNutrition:{basis:'per100ml',kcal:50,proteinG:3,fatG:0,carbsG:4}},{id:'nutri-unknown',name:'Ингредиент без КБЖУ',baseUnit:'g'},{id:'nutri-empty-liquid',name:'Жидкость без КБЖУ',baseUnit:'ml'}]
  for(const row of rows)store.add({...row,nameNormalized:row.name.toLowerCase(),aliases:[],source:'manual'});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}}}))
 await page.reload()
}
async function products(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('products'),all=tx.objectStore('products').getAll();tx.oncomplete=()=>{db.close();resolve(all.result)};tx.onerror=()=>{db.close();reject(tx.error)}}}))}
const fields=(form:Locator)=>({basis:form.getByLabel('На',{exact:true}),kcal:form.getByLabel('ккал',{exact:true}),protein:form.getByLabel('Белки, г',{exact:true}),fat:form.getByLabel('Жиры, г',{exact:true}),carbs:form.getByLabel('Углеводы, г',{exact:true})})

test('ingredient nutrition suggestions are editable reference-only, zero and clear preserved, product card labels estimates',async({page,isMobile})=>{
 await setup(page);await nav(page,'Продукты').click();if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await openCatalogueCreate(page,'product');const form=page.getByRole('dialog',{name:'Новый товар',exact:true}),f=fields(form)
 await chooseIngredient(form,'Ингредиент','Ингредиент А КБЖУ');await expect(f.kcal).toHaveValue('100');await expect(f.protein).toHaveValue('10');await expect(f.fat).toHaveValue('0');await expect(f.carbs).toHaveValue('');await expect(f.kcal).toHaveAccessibleDescription(/По ингредиенту/)
 await f.protein.fill('0');await f.fat.fill('');await chooseIngredient(form,'Ингредиент','Ингредиент Б КБЖУ');await expect(f.kcal).toHaveValue('200');await expect(f.protein).toHaveValue('0');await expect(f.fat).toHaveValue('');await expect(f.carbs).toHaveValue('30');await expect(f.protein).toHaveAccessibleDescription(/Введено вручную/)
 await chooseIngredient(form,'Ингредиент','Ингредиент В КБЖУ');await expect(f.basis).toHaveValue('per100g');await expect(f.kcal).toHaveValue('');await expect(f.protein).toHaveValue('0');await expect(f.carbs).toHaveValue('')
 await chooseIngredient(form,'Ингредиент','Ингредиент без КБЖУ');await expect(f.kcal).toHaveValue('');await expect(f.protein).toHaveValue('0');await expect(f.fat).toHaveValue('')
 await chooseIngredient(form,'Ингредиент','Ингредиент Б КБЖУ');await expect(f.kcal).toHaveValue('200');await expect(f.carbs).toHaveValue('30');await form.getByLabel('Название',{exact:true}).fill('Товар с оценкой');await form.getByLabel('Размер упаковки').fill('250');expect(await products(page)).toEqual([])
 await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0);const saved=(await products(page))[0]!
 expect(saved).toMatchObject({nutrition:{basis:'per100g',kcal:null,proteinG:0,fatG:null,carbsG:null},fieldSources:{basis:'manual',proteinG:'manual'}});expect(saved.fieldSources).not.toHaveProperty('kcal');expect(saved.fieldSources).not.toHaveProperty('fatG');expect(saved.fieldSources).not.toHaveProperty('carbsG')
 const card=page.getByRole('listitem').filter({hasText:'Товар с оценкой'});await card.getByText('КБЖУ и источники',{exact:true}).click();await expect(card.getByRole('definition').first()).toHaveText('≈ 200');await expect(card.getByRole('definition').nth(1)).toHaveText('0 г');await expect(card.getByText('Оценка КБЖУ по ингредиенту',{exact:true})).toBeVisible();expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await page.reload();await nav(page,'Продукты').click();await page.getByRole('button',{name:/^Товары \(/}).click();await card.getByText('КБЖУ и источники',{exact:true}).click();await expect(card.getByText('Оценка КБЖУ по ингредиенту',{exact:true})).toBeVisible();expect(await products(page)).toEqual([saved])
 await productMenuAction(card,'Изменить');const edit=page.getByRole('dialog',{name:'Редактировать товар'}),reopened=fields(edit);await expect(reopened.kcal).toHaveValue('200');await expect(reopened.kcal).toHaveAccessibleDescription(/По ингредиенту/);await expect(reopened.protein).toHaveValue('0');await expect(reopened.protein).toHaveAccessibleDescription(/Введено вручную/);await expect(reopened.fat).toHaveValue('5');await edit.getByRole('button',{name:'Закрыть карточку товара'}).click();await expect(edit).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Закрыть без сохранения?'})).toHaveCount(0);expect(await products(page)).toEqual([saved])
})

test('liquid ingredient basis and untouched estimates remain reference-only in a preselected product dialog',async({page})=>{
 await setup(page);await nav(page,'Рецепты').click();await openNewRecipe(page);const recipe=page.getByRole('dialog',{name:'Новый рецепт'});await chooseIngredient(recipe,'Ингредиент 1','Ингредиент В КБЖУ');await recipe.getByRole('button',{name:'Добавить товар 1'}).click();const form=page.getByRole('dialog',{name:'Добавить товар в рецепт'}),f=fields(form)
 await expect(form.getByRole('combobox',{name:'Ингредиент',exact:true})).toHaveValue('Ингредиент В КБЖУ');await expect(f.basis).toHaveValue('per100ml');await expect(f.kcal).toHaveValue('50');await expect(f.fat).toHaveValue('0');await expect(f.carbs).toHaveValue('4')
 await expect(form.getByLabel('Единица измерения упаковки')).toHaveValue('ml');await form.getByLabel('Название',{exact:true}).fill('Товар жидкий оценка');await form.getByLabel('Размер упаковки').fill('750');await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0);const saved=(await products(page))[0]!;expect(saved).toMatchObject({packageUnit:'ml',packageQty:750000});expect(saved).not.toHaveProperty('nutrition');expect(saved.fieldSources).not.toHaveProperty('basis');expect(saved.fieldSources).not.toHaveProperty('kcal');expect(saved.fieldSources).not.toHaveProperty('fatG')
 await recipe.getByRole('button',{name:'Добавить товар 1'}).click();await expect(f.basis).toHaveValue('per100ml');for(const field of [f.kcal,f.protein,f.fat,f.carbs])await field.fill('');await expect(f.basis).toHaveValue('per100ml');await expect(f.kcal).toHaveValue('');await expect(f.fat).toHaveValue('');await f.protein.fill('0');await form.getByLabel('Название',{exact:true}).fill('Ручное значение жидкого товара');await form.getByLabel('Размер упаковки').fill('500');await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0);expect((await products(page)).find(p=>p.name==='Ручное значение жидкого товара')).toMatchObject({packageUnit:'ml',nutrition:{basis:'per100ml',kcal:null,proteinG:0,fatG:null,carbsG:null}})
 await recipe.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
})

test('new liquid without reference defaults to 100ml and explicit later 100g remains with conversion hint',async({page,isMobile})=>{
 await setup(page);await nav(page,'Продукты').click()
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await openCatalogueCreate(page,'product')
 const form=page.getByRole('dialog',{name:'Новый товар',exact:true}),f=fields(form)
 await chooseIngredient(form,'Ингредиент','Жидкость без КБЖУ')
 await expect(f.basis).toHaveValue('per100ml');await expect(f.kcal).toHaveValue('')
 await form.getByLabel('Название',{exact:true}).fill('Напиток тест 450 мл');await form.getByLabel('Размер упаковки').fill('450')
 await f.kcal.fill('30');await f.protein.fill('0');await f.fat.fill('0');await f.carbs.fill('7.5')
 await expect(form.getByText(/подтверждённую плотность/)).toHaveCount(0)
 await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0)
 const saved=(await products(page))[0]!
 expect(saved).toMatchObject({packageUnit:'ml',packageQty:450000,nutrition:{basis:'per100ml',kcal:30,proteinG:0,fatG:0,carbsG:7.5}})
 const card=page.getByRole('listitem').filter({hasText:'Напиток тест 450 мл'})
 await productMenuAction(card,'Изменить')
 const edit=page.getByRole('dialog',{name:'Редактировать товар'}),e=fields(edit)
 await e.basis.selectOption('per100g')
 await expect(edit.getByText('Для расчёта в мл укажите КБЖУ на 100 мл или подтверждённую плотность.')).toBeVisible()
 await edit.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(edit).toHaveCount(0)
 await productMenuAction(card,'Изменить')
 await expect(e.basis).toHaveValue('per100g');await expect(e.kcal).toHaveValue('30')
 await expect(edit.getByText('Для расчёта в мл укажите КБЖУ на 100 мл или подтверждённую плотность.')).toBeVisible()
 await edit.getByRole('button',{name:'Закрыть карточку товара'}).click();await expect(edit).toHaveCount(0)
 expect((await products(page))[0]).toMatchObject({nutrition:{basis:'per100g',kcal:30}})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})
