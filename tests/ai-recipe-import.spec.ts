import {openAiImport,importShell,startIngredients,confirmIngredient,saveImport} from './recipe-import-helper'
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
 const wizard=await openAiImport(page)
 await wizard.getByRole('button',{name:'Вставить JSON',exact:true}).click()
 const input=wizard.getByLabel('JSON рецептов')
 await input.fill(source)
 await wizard.getByRole('button',{name:'Проверить JSON'}).click()
 const choose=wizard.locator('article').filter({hasText:'Гречка из ИИ'}).getByRole('button',{name:'Проверить',exact:true})
 await expect(choose).toBeVisible()
 await wizard.getByRole('button',{name:'Назад',exact:true}).click()
 await wizard.getByRole('button',{name:'Проверить JSON'}).click()
 const replace=page.getByRole('dialog',{name:'Заменить черновик рецепта?'})
 await expect(replace.getByRole('button',{name:'Оставить прежний'})).toBeFocused()
 await replace.getByRole('button',{name:'Оставить прежний'}).click()
 await expect(input).toHaveValue(source)
 expect(await count(page)).toBe(0)
 await wizard.getByRole('button',{name:'Вернуться к черновику'}).click();await expect(choose).toBeVisible()
 await choose.click()
 await expect(wizard.getByLabel('Название',{exact:true})).toHaveValue('Гречка из ИИ')
 await expect(wizard.getByLabel('Категория')).toHaveValue('lunch')
 await startIngredients(wizard)
 await expect(wizard.getByRole('combobox',{name:'Ингредиент',exact:true})).toHaveValue(/Гречневая крупа сухая/)
 await expect(wizard.getByRole('checkbox',{name:/Подтверждаю данные/})).toHaveCount(0)
 await confirmIngredient(wizard)
 expect(await count(page)).toBe(0)
 await saveImport(wizard,false)
 await expect(wizard.getByText('Сохранён',{exact:true})).toBeVisible()
 expect(await count(page)).toBe(1)
 await wizard.getByRole('button',{name:'К рецептам',exact:true}).click()
 await expect(wizard.locator('article').filter({hasText:'Гречка из ИИ'}).getByText('Сохранён',{exact:true})).toBeVisible()
 await wizard.locator('article').filter({hasText:'Другой рецепт'}).getByRole('button',{name:'Проверить',exact:true}).click()
 await expect(wizard.getByLabel('Порции')).toHaveValue('')
 await startIngredients(wizard)
 await expect(wizard.getByLabel('Количество',{exact:true})).toHaveValue('')
 await importShell(page).getByRole('button',{name:'Закрыть импорт рецепта'}).click()
 await discardChangedDraft(page)
 await expect(page.getByRole('heading',{name:'Гречка из ИИ'})).toBeVisible()
 const filters=page.getByRole('region',{name:'Умные фильтры'})
 await expect(filters.getByText(/Категории — любая выбранная/)).toHaveCount(0)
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
 await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 const wizard=await openAiImport(page),single=JSON.parse(source);single.recipes=single.recipes.slice(0,1)
 await wizard.getByRole('button',{name:'Вставить JSON',exact:true}).click()
 await wizard.getByLabel('JSON рецептов').fill(JSON.stringify(single));await wizard.getByRole('button',{name:'Проверить JSON'}).click()
 await startIngredients(wizard);await confirmIngredient(wizard);await saveImport(wizard,false)
 await expect(wizard.getByText('Сохранён',{exact:true})).toBeVisible();expect(await count(page)).toBe(1)
 await wizard.getByRole('button',{name:'Готово',exact:true}).click();await expect(wizard).toHaveCount(0);await expect(page.getByRole('dialog',{name:'Закрыть без сохранения?'})).toHaveCount(0);expect(await count(page)).toBe(1)
})

test('pasted escaped Markdown JSON previews missing quantities without writing recipes',async({page})=>{
 await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 const wizard=await openAiImport(page)
 await wizard.getByRole('button',{name:'Вставить JSON',exact:true}).click()
 const input=wizard.getByLabel('JSON рецептов')
 const raw=JSON.stringify({schemaVersion:1,recipes:[{title:'Салат тест',servings:null,category:null,instructions:null,items:[{name:'Укроп',amount:null,unit:null,rawText:'укроп'}]}]})
 await input.fill(raw.slice(0,-1));await wizard.getByRole('button',{name:'Проверить JSON'}).click()
 await expect(wizard.getByRole('alert')).toBeVisible()
 await wizard.getByText('Подробности ошибки',{exact:true}).click()
 await expect(wizard.getByRole('alert')).toContainText('Не удалось прочитать JSON')
 await expect(page.locator('[data-notification-host]')).toContainText('Не удалось прочитать JSON')
 expect(await count(page)).toBe(0)
 await input.fill('```json\n'+raw.slice(0,-4)+String.raw`\]\}\]\}`+'\n```')
 await wizard.getByRole('button',{name:'Проверить JSON'}).click()
 await expect(wizard.getByRole('heading',{name:'О рецепте'})).toBeVisible()
 await expect(wizard.getByLabel('Порции')).toHaveValue('')
 await startIngredients(wizard)
 await expect(wizard.getByLabel('Количество',{exact:true})).toHaveValue('')
 expect(await count(page)).toBe(0)
})

async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
    const db=open.result,names=['recipes','recipeItems','ingredients','products','stockLots','stockOperations','mealPlans','consumptions'].filter(name=>db.objectStoreNames.contains(name)),tx=db.transaction(names,'readonly')
    const requests=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
    tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(requests.map(([name,result])=>[name,result.result])))}
    tx.onerror=()=>{db.close();reject(tx.error)}
  }
}))}
const recipeV2={schemaVersion:2,recipes:[{title:'Частичный рецепт v2',servings:null,category:'breakfast',instructions:'Перемешать и приготовить.',items:[
  {name:'Гречка',quantity:{kind:'range',value:null,min:580,max:585,approximate:false},unit:'g',unitText:'г',rawText:'Гречка 580–585 г',section:'Основа',note:null,sourceLine:1,componentIndex:0},
  {name:'Соль',quantity:{kind:'to_taste',value:null,min:null,max:null,approximate:false},unit:null,unitText:null,rawText:'Соль по вкусу',section:'Основа',note:null,sourceLine:2,componentIndex:0},
  {name:'Корица',quantity:{kind:'exact',value:0.5,min:null,max:null,approximate:false},unit:'tsp',unitText:'ч. л.',rawText:'Корица ½ ч. л.',section:'Добавки',note:null,sourceLine:3,componentIndex:0}
]}]}
test('v2 file import preserves range, taste and culinary unit, no fabricated normalized amounts or servings; partial save is explicit',async({page})=>{
 await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 const before=await records(page)
 const wizard=await openAiImport(page)
 await wizard.getByRole('button',{name:'Открыть JSON-файл'}).click()
 await wizard.locator('input[type=file]').setInputFiles({name:'recipes.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(recipeV2))})
 await expect(wizard.getByLabel('Название',{exact:true})).toHaveValue('Частичный рецепт v2')
 await expect(wizard.getByLabel('Порции')).toHaveValue('')
 await expect(wizard.getByLabel('Категория')).toHaveValue('breakfast')
 await startIngredients(wizard)
 await expect(wizard.getByText('Гречка 580–585 г',{exact:true})).toBeVisible()
 await expect(wizard.getByLabel('Количество',{exact:true})).toHaveValue('582.5')
 await wizard.getByRole('button',{name:'585 г',exact:true}).click()
 await expect(wizard.getByLabel('Количество',{exact:true})).toHaveValue('585')
 await confirmIngredient(wizard)
 await expect(wizard.getByText('Соль по вкусу',{exact:true})).toBeVisible()
 await wizard.getByRole('button',{name:'Оставить «по вкусу»',exact:true}).click()
 await confirmIngredient(wizard)
 await expect(wizard.getByText('Корица ½ ч. л.',{exact:true})).toBeVisible()
 await expect(wizard.getByLabel('Единица',{exact:true})).toHaveValue('tsp')
 await wizard.getByRole('button',{name:'Оставить без расчёта',exact:true}).click()
 await confirmIngredient(wizard)
 await expect(wizard.getByRole('heading',{name:'Рецепт готов к сохранению'})).toBeVisible()
 await expect(wizard.getByText(/Порции неизвестны/)).toBeVisible()
 await expect(wizard.getByText(/КБЖУ: неполные данные/)).toBeVisible()
 await expect(wizard.getByText(/Закупки: 2 ингредиентов без расчёта/)).toBeVisible()
 expect(await records(page)).toEqual(before)
 await wizard.getByRole('button',{name:'Сохранить рецепт',exact:true}).click()
 const question=page.getByRole('dialog',{name:'Сохранить как есть?'})
 await expect(question.getByRole('button',{name:'Вернуться к уточнениям'})).toBeFocused()
 await question.getByRole('button',{name:'Вернуться к уточнениям'}).click()
 await expect(wizard.getByRole('heading',{name:'Рецепт готов к сохранению'})).toBeVisible()
 expect(await records(page)).toEqual(before)
 await wizard.getByRole('button',{name:'Сохранить рецепт',exact:true}).click()
 await question.getByRole('button',{name:'Сохранить рецепт',exact:true}).click()
 await expect(wizard.getByRole('heading',{name:'Рецепт сохранён'})).toBeVisible()
 await wizard.getByRole('button',{name:'Готово',exact:true}).click()
 const card=page.getByRole('article').filter({has:page.getByRole('heading',{name:'Частичный рецепт v2',exact:true})})
 await expect(card.getByText('Неполные КБЖУ',{exact:true})).toBeVisible()
 await expect(card.getByText('Порции: Неизвестно',{exact:true})).toBeVisible()
 const after=await records(page)
 expect(after.recipes).toHaveLength(1)
 expect(after.recipes![0]).toMatchObject({title:'Частичный рецепт v2',servings:null,category:'breakfast',instructions:'Перемешать и приготовить.',ingredientIntents:[
  {status:'resolved',rawText:'Гречка 580–585 г',sourceQuantity:{kind:'range',min:580,max:585},selectedAmount:'585',selectedUnit:'g',provenance:'estimate',section:'Основа'},
  {status:'kept_unresolved',rawText:'Соль по вкусу',sourceQuantity:{kind:'to_taste',value:null},section:'Основа'},
  {status:'kept_unresolved',rawText:'Корица ½ ч. л.',sourceQuantity:{kind:'exact',value:0.5},sourceUnit:'tsp',section:'Добавки'}
 ]})
 expect(after.recipeItems).toHaveLength(1)
 expect(after.recipeItems![0]).toMatchObject({normalizedQty:{milli:585000,unit:'g'}})
 for(const name of Object.keys(before).filter(key=>key!=='recipes'&&key!=='recipeItems'))expect(after[name]).toEqual(before[name])
 await page.reload()
 await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 await expect(card.getByRole('heading',{name:'Частичный рецепт v2',exact:true})).toBeVisible()
 await expect(card.getByRole('button',{name:'Поделиться',exact:true})).toBeDisabled()
 expect(await records(page)).toEqual(after)
})

test('public JSON loading is cancellable; late response cannot replace source or write a recipe',async({page})=>{
 await page.goto('./');await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Рецепты',exact:true}).click()
 let release!:()=>void
 const pending=new Promise<void>(resolve=>{release=resolve})
 await page.route('https://recipes.example.org/v2.json',async route=>{await pending;try{await route.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(recipeV2)})}catch{/* aborted by cancellation */}})
 const wizard=await openAiImport(page)
 await wizard.getByRole('button',{name:'По публичной ссылке'}).click()
 await wizard.getByLabel('Публичная ссылка JSON').fill('https://recipes.example.org/v2.json')
 await wizard.getByRole('button',{name:'Загрузить JSON',exact:true}).click()
 await expect(wizard.getByRole('progressbar',{name:'Загрузка рецепта'})).toBeVisible()
 await wizard.getByRole('button',{name:'Отменить загрузку'}).click()
 release()
 await expect(wizard.getByRole('progressbar',{name:'Загрузка рецепта'})).toHaveCount(0)
 await expect(wizard.getByLabel('Публичная ссылка JSON')).toHaveValue('https://recipes.example.org/v2.json')
 await expect(wizard.getByRole('heading',{name:'О рецепте'})).toHaveCount(0)
 expect(await count(page)).toBe(0)
})
