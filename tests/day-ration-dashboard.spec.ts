import {openPlannedEating} from './meal-action-helper'
import {openShoppingSections} from './stock-group-helper'
import {expect,test} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

test('ration dashboard uses selected-day confirmed intake and current saved goal, not purchases or plans',async({page,isMobile})=>{
  test.setTimeout(90000)
  await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
  if(isMobile)await page.setViewportSize({width:360,height:820})
  await page.goto('./')
  const dashboard=page.getByTestId('day-ration-dashboard')
  const actual=dashboard.getByTestId('day-kcal-actual'),center=dashboard.getByTestId('day-kcal-center'),target=dashboard.getByTestId('day-kcal-target')
  const picker=page.getByRole('group',{name:'Выбор дня'})
  const go=(name:string)=>page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name,exact:true}).click()
  await expect(actual).toHaveText('0')
  await expect(target).toHaveText('—')
  await expect(dashboard.getByRole('progressbar')).toHaveCount(0)
  if(isMobile)expect((await dashboard.boundingBox())!.height).toBeLessThanOrEqual(420)
  await dashboard.getByRole('button',{name:'Задать цель'}).click()
  const settings=page.getByRole('dialog',{name:'Настройки'})
  await settings.getByRole('region',{name:'Нормы КБЖУ'}).getByRole('button',{name:'Задать вручную'}).click()
  const goals=page.getByRole('dialog',{name:'Ручная настройка нормы КБЖУ'})
  for(const [name,value] of [['Калории, ккал/сут','2000'],['Белки, г/сут','120'],['Жиры, г/сут','60'],['Углеводы, г/сут','300']])await goals.getByLabel(name!).fill(value!)
  await goals.getByRole('button',{name:'Сохранить нормы'}).click()
  await expect(goals).toHaveCount(0)
  await settings.getByRole('button',{name:'Закрыть настройки'}).click()
  await expect(target).toHaveText(/2\s?000/);await expect(center).toHaveText(/2\s?000/)
  await expect(dashboard.getByRole('progressbar')).toHaveCount(4)
  await expect(dashboard.getByRole('progressbar',{name:'Калории',exact:true})).toHaveAttribute('aria-valuenow','0')
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
      const db=request.result,tx=db.transaction(['ingredients','products'],'readwrite')
      tx.objectStore('ingredients').add({id:'day-dash-ing',name:'Сырьё тестовое',nameNormalized:'сырьё тестовое',aliases:[],baseUnit:'g',source:'manual'})
      tx.objectStore('products').add({id:'day-dash-prod',name:'Продукт тестовый',ingredientId:'day-dash-ing',source:'manual',purchaseMode:'packaged',packageUnit:'g',packageQty:3000000,updatedAt:'2026-12-28T12:00:00.000Z',nutrition:{basis:'per100g',kcal:100,proteinG:2,fatG:3,carbsG:16}})
      tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  await page.reload()
  await go('Закупки');await openShoppingSections(page)
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  const buy=page.getByRole('dialog',{name:'Добавить покупку'})
  await chooseIngredient(buy,'Товар','Продукт тестовый')
  await buy.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(buy).toHaveCount(0)
  await go('Рацион');await expect(actual).toHaveText('0')
  const day=page.getByRole('region',{name:'Блюда выбранной даты'})
  async function planEating(quantity:string){
    await openPlannedEating(page)
    const form=page.getByRole('dialog',{name:'Запланировать употребление'})
    await form.getByRole('button',{name:'Товар из запасов'}).click()
    const lot=form.getByRole('combobox',{name:'Партия товара',exact:true})
    await lot.click();await lot.fill('Продукт тестовый');await form.getByRole('option',{name:/Продукт тестовый/}).click()
    await form.getByLabel(/Количество товара/).fill(quantity)
    await form.getByRole('button',{name:'Запланировать употребление товара'}).click()
    await expect(form).toHaveCount(0)
  }
  await planEating('1350')
  await expect(actual).toHaveText('0')
  await day.getByRole('button',{name:'Съедено',exact:true}).click()
  await expect(actual).toHaveText(/1\s?350/)
  await expect(center).toHaveText('650')
  await expect(dashboard.getByRole('progressbar',{name:'Калории',exact:true})).toHaveAttribute('aria-valuenow','67.5')
  await expect(dashboard.getByRole('progressbar',{name:'Белки',exact:true})).toHaveAttribute('aria-valuetext',/27 г \/ 120/)
  await planEating('950');await expect(actual).toHaveText(/1\s?350/)
  await day.getByRole('button',{name:'Съедено',exact:true}).click()
  await expect(actual).toHaveText(/2\s?300/)
  await expect(center).toHaveText('300');await expect(dashboard).toContainText('Сверх цели')
  await expect(dashboard.getByRole('progressbar',{name:'Калории',exact:true})).toHaveAttribute('aria-valuenow','100')
  const persisted=()=>page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
    const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
      const db=request.result,stores=['mealPlans','stockLots','stockOperations'],tx=db.transaction(stores)
      const records=stores.map(name=>tx.objectStore(name).getAll())
      tx.oncomplete=()=>{db.close();resolve(records.map(record=>record.result))};tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  const beforeDateChange=await persisted()
  await picker.getByRole('button',{name:'Следующий день'}).click();await expect(actual).toHaveText('0')
  await expect(page.getByLabel('Выбранная дата')).toHaveValue('2026-12-29')
  await go('Закупки');await openShoppingSections(page);await go('Рацион');await expect(page.getByLabel('Выбранная дата')).toHaveValue('2026-12-29')
  await picker.getByRole('button',{name:'Предыдущий день'}).click();await expect(actual).toHaveText(/2\s?300/)
  expect(await persisted()).toEqual(beforeDateChange)
  if(isMobile){
    expect((await dashboard.boundingBox())!.height).toBeLessThanOrEqual(420)
    await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})
  }
  expect(await dashboard.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  const targets=await picker.locator('button,input').evaluateAll(nodes=>nodes.map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})))
  expect(targets.every(rect=>rect.width>=48&&rect.height>=48)).toBe(true)
})
