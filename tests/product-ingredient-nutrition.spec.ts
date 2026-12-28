import {expect,test,type Page,type Locator} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {discardChangedDraft} from './question-helper'

const nav=(page:Page,name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true})
async function setup(page:Page){
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер',exact:true})).toBeEnabled()
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('ingredients','readwrite'),store=tx.objectStore('ingredients')
  const rows=[{id:'nutri-a',name:'Ингредиент А КБЖУ',baseUnit:'g',defaultNutrition:{basis:'per100g',kcal:100,proteinG:10,fatG:0,carbsG:null}},{id:'nutri-b',name:'Ингредиент Б КБЖУ',baseUnit:'g',defaultNutrition:{basis:'per100g',kcal:200,proteinG:20,fatG:5,carbsG:30}},{id:'nutri-liquid',name:'Ингредиент В КБЖУ',baseUnit:'ml',defaultNutrition:{basis:'per100ml',kcal:50,proteinG:3,fatG:0,carbsG:4}},{id:'nutri-unknown',name:'Ингредиент без КБЖУ',baseUnit:'g'}]
  for(const row of rows)store.add({...row,nameNormalized:row.name.toLowerCase(),aliases:[],source:'manual'});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}}}))
 await page.reload()
}
async function products(page:Page){return page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,tx=db.transaction('products'),all=tx.objectStore('products').getAll();tx.oncomplete=()=>{db.close();resolve(all.result)};tx.onerror=()=>{db.close();reject(tx.error)}}}))}
const fields=(form:Locator)=>({basis:form.getByLabel('На',{exact:true}),kcal:form.getByLabel('ккал',{exact:true}),protein:form.getByLabel('Белки, г',{exact:true}),fat:form.getByLabel('Жиры, г',{exact:true}),carbs:form.getByLabel('Углеводы, г',{exact:true})})

test('ingredient nutrition suggestions are editable reference-only, zero and clear preserved, product card labels estimates',async({page,isMobile})=>{
 await setup(page);await nav(page,'Продукты').click();if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 await page.getByRole('button',{name:'Добавить товар',exact:true}).click();const form=page.getByRole('dialog',{name:'Новый товар',exact:true}),f=fields(form)
 await chooseIngredient(form,'Ингредиент','Ингредиент А КБЖУ');await expect(f.kcal).toHaveValue('100');await expect(f.protein).toHaveValue('10');await expect(f.fat).toHaveValue('0');await expect(f.carbs).toHaveValue('');await expect(f.kcal).toHaveAccessibleDescription(/По ингредиенту/)
 await f.protein.fill('0');await f.fat.fill('');await chooseIngredient(form,'Ингредиент','Ингредиент Б КБЖУ');await expect(f.kcal).toHaveValue('200');await expect(f.protein).toHaveValue('0');await expect(f.fat).toHaveValue('');await expect(f.carbs).toHaveValue('30');await expect(f.protein).toHaveAccessibleDescription(/Введено вручную/)
 await chooseIngredient(form,'Ингредиент','Ингредиент В КБЖУ');await expect(f.basis).toHaveValue('per100g');await expect(f.kcal).toHaveValue('');await expect(f.protein).toHaveValue('0');await expect(f.carbs).toHaveValue('')
 await chooseIngredient(form,'Ингредиент','Ингредиент без КБЖУ');await expect(f.kcal).toHaveValue('');await expect(f.protein).toHaveValue('0');await expect(f.fat).toHaveValue('')
 await chooseIngredient(form,'Ингредиент','Ингредиент Б КБЖУ');await expect(f.kcal).toHaveValue('200');await expect(f.carbs).toHaveValue('30');await form.getByLabel('Название',{exact:true}).fill('Товар с оценкой');await form.getByLabel('Размер упаковки').fill('250');expect(await products(page)).toEqual([])
 await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0);const saved=(await products(page))[0]!
 expect(saved).toMatchObject({nutrition:{basis:'per100g',kcal:null,proteinG:0,fatG:null,carbsG:null},fieldSources:{basis:'manual',proteinG:'manual'}});expect(saved.fieldSources).not.toHaveProperty('kcal');expect(saved.fieldSources).not.toHaveProperty('fatG');expect(saved.fieldSources).not.toHaveProperty('carbsG')
 const card=page.getByRole('listitem').filter({hasText:'Товар с оценкой'});await expect(card.getByText(/По ингредиенту, на 100 г:.*≈ 200/)).toBeVisible();await card.getByText('КБЖУ и источники',{exact:true}).click();await expect(card.getByText(/≈ 200/).last()).toBeVisible();await expect(card.getByText('По ингредиенту',{exact:true})).toHaveCount(3);expect(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 await page.reload();await nav(page,'Продукты').click();await page.getByRole('button',{name:/^Товары \(/}).click();await expect(card.getByText(/По ингредиенту, на 100 г/)).toBeVisible();expect(await products(page)).toEqual([saved])
})

test('liquid ingredient basis and untouched estimates remain reference-only in a preselected product dialog',async({page})=>{
 await setup(page);await nav(page,'Рецепты').click();await page.getByRole('button',{name:'Добавить рецепт'}).click();const recipe=page.getByRole('dialog',{name:'Новый рецепт'});await chooseIngredient(recipe,'Ингредиент 1','Ингредиент В КБЖУ');await recipe.getByRole('button',{name:'Создать товар 1'}).click();const form=page.getByRole('dialog',{name:'Добавить товар в рецепт'}),f=fields(form)
 await expect(form.getByRole('combobox',{name:'Ингредиент',exact:true})).toHaveValue('Ингредиент В КБЖУ');await expect(f.basis).toHaveValue('per100ml');await expect(f.kcal).toHaveValue('50');await expect(f.fat).toHaveValue('0');await expect(f.carbs).toHaveValue('4')
 await form.getByLabel('Название',{exact:true}).fill('Товар жидкий оценка');await form.getByLabel('Размер упаковки').fill('750');await form.getByLabel('Единица фасовки').selectOption('ml');await form.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(form).toHaveCount(0);const saved=(await products(page))[0]!;expect(saved).not.toHaveProperty('nutrition');expect(saved.fieldSources).not.toHaveProperty('basis');expect(saved.fieldSources).not.toHaveProperty('kcal');expect(saved.fieldSources).not.toHaveProperty('fatG')
 await recipe.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
})
