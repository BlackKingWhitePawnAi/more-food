import {test,expect,type Page} from '@playwright/test'
import type {MealPlanRecord,PlanSnapshot} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'

test.use({timezoneId:'Asia/Yekaterinburg'})
const date='2026-12-29',previous='2026-12-28'
const complete:NutrientTotal={known:25,status:'complete',knownItems:1,missingItems:0,estimated:false}
const snapshot:PlanSnapshot={title:'Test',servings:1,items:[],perServing:{kcal:complete,proteinG:complete,fatG:complete,carbsG:complete}}
function row(id:string,title:string,actualTime?:string,extra:Partial<MealPlanRecord>={}):MealPlanRecord{
 return {id,recipeId:'test-recipe',date,status:'cooked',actualDate:date,cookServings:0,eatServings:1,snapshot:{...snapshot,title},...(actualTime===undefined?{}:{actualTime}),...extra} as MealPlanRecord
}
function store(page:Page,rows?:MealPlanRecord[]){
 return page.evaluate(rows=>new Promise<MealPlanRecord[]>((resolve,reject)=>{
  const request=indexedDB.open('more-food')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('mealPlans',rows?'readwrite':'readonly'),table=tx.objectStore('mealPlans')
   for(const row of rows??[])table.add(row)
   const read=table.getAll()
   tx.oncomplete=()=>{db.close();resolve(read.result)}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),rows)
}
test('ration diary dayparts use selected local actual date, hide empty groups and keep history untouched',async({page,isMobile})=>{
 await page.clock.setFixedTime(new Date('2026-12-28T23:30:00Z')) // 04:30 on the next civil day in the device's timezone
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await expect(page.getByLabel('Выбранная дата',{exact:true})).toHaveValue(date)
 const rows=[
  row('morning-a','Утренняя еда','06:00'),row('morning-b','Завтрак поздний','11:59'),
  row('day-a','Дневная еда','12:00'),row('day-b','Дневная еда 2','17:59'),
  row('evening-a','Вечерняя еда','18:00'),row('evening-b','Вечерняя еда 2','22:59'),
  row('night-a','Ночная еда','23:00'),row('night-b','Раннее блюдо','05:59'),
  row('legacy','Старый факт'),row('cook','Только готовка',undefined,{cookServings:4,eatServings:0}),
  row('plan','Запланировано блюдо',undefined,{status:'planned',actualDate:undefined}),
  row('moved','Факт другой даты','06:00',{actualDate:previous}),
  row('previous','Другой день','00:00',{date:previous,actualDate:previous})
 ]
 await store(page,rows)
 await page.reload()
 const day=page.getByRole('region',{name:'Блюда выбранной даты'})
 const groups=day.locator('[data-testid^="daypart-"]')
 await expect(groups).toHaveCount(5)
 await expect(groups.getByRole('heading')).toHaveText(['Утро','День','Вечер','Ночь','Время не указано'])
 await expect(day.getByTestId('daypart-morning')).toContainText('Утренняя еда')
 await expect(day.getByTestId('daypart-morning')).toContainText('Завтрак поздний')
 await expect(day.getByTestId('daypart-day')).toContainText('Дневная еда')
 await expect(day.getByTestId('daypart-evening')).toContainText('Вечерняя еда 2')
 await expect(day.getByTestId('daypart-night')).toContainText('Раннее блюдо')
 await expect(day.getByTestId('daypart-night')).toContainText('Ночная еда')
 await expect(day.getByTestId('daypart-unknown')).toContainText('Старый факт')
 await expect(groups.filter({hasText:'Только готовка'})).toHaveCount(0)
 await expect(groups.filter({hasText:'Запланировано блюдо'})).toHaveCount(0)
 await expect(groups.filter({hasText:'Факт другой даты'})).toHaveCount(0)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('225')
 if(isMobile){
  await page.setViewportSize({width:320,height:760})
  await page.addStyleTag({content:'html{font-size:200%}'})
  await expect(day.getByTestId('daypart-unknown').getByRole('heading')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 }
 await page.getByLabel('Выбранная дата',{exact:true}).fill(previous)
 await expect(groups.getByRole('heading')).toHaveText(['Утро','Ночь'])
 await expect(day.getByTestId('daypart-morning')).toContainText('Факт другой даты')
 await expect(day.getByTestId('daypart-night')).toContainText('Другой день')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('50')
 expect(await store(page)).toEqual([...rows].sort((a,b)=>a.id.localeCompare(b.id)))
})

test('quick ready portion records the device civil date and time without an extra dialog',async({page})=>{
 await page.clock.setFixedTime(new Date('2026-12-28T23:30:00Z')) // 04:30 on Dec 29 in Ekaterinburg
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await page.evaluate(batch=>new Promise<void>((resolve,reject)=>{
  const request=indexedDB.open('more-food')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result,tx=db.transaction('cookedBatches','readwrite')
   tx.objectStore('cookedBatches').add(batch)
   tx.oncomplete=()=>{db.close();resolve()}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{id:'ready-batch',recipeId:'ready-batch',sharedFrom:'test-transfer',snapshot:{...snapshot,title:'Готовое блюдо тест'},producedServings:1,remainingServings:1,cookedDate:previous})
 await page.reload()
 const card=page.getByTestId('ready-food-card').filter({hasText:'Готовое блюдо тест'})
 await expect(card).toBeVisible()
 await card.getByRole('button',{name:'Съесть',exact:true}).click()
 await expect(card).toHaveCount(0)
 await expect(page.getByTestId('daypart-night')).toContainText('Готовое блюдо тест')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('25')
 const saved=await store(page)
 expect(saved).toHaveLength(1)
 expect(saved[0]).toMatchObject({date,actualDate:date,actualTime:'04:30',immediateBatchConsumption:true,eatServings:1})
 await page.reload()
 await expect(page.getByTestId('daypart-night')).toContainText('Готовое блюдо тест')
 expect(await store(page)).toEqual(saved)
})
