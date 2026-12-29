import {test,expect} from '@playwright/test'
import type {MealPlanRecord,PlanSnapshot} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'

const date='2026-12-28'
const complete:NutrientTotal={known:25,status:'complete',knownItems:1,missingItems:0,estimated:false}
const snapshot:PlanSnapshot={title:'Тестовая готовка',servings:4,items:[],perServing:{kcal:complete,proteinG:complete,fatG:complete,carbsG:complete}}
const legacy={id:'legacy-combined',recipeId:'test-recipe',date,status:'cooked',actualDate:date,snapshot,cookServings:4,eatServings:2} satisfies MealPlanRecord

test('legacy ration cards distinguish cooked and eaten portions without rewriting history',async({page,isMobile})=>{
  await page.clock.setFixedTime(new Date(date+'T12:00:00Z'))
  await page.goto('./')
  await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
  const rows:MealPlanRecord[]=[
    legacy,
    {...legacy,id:'cook-only',snapshot:{...snapshot,title:'Только готовка'},eatServings:0},
    {...legacy,id:'portion',cookServings:0,eatServings:1,snapshot:{...snapshot,title:'Готовая порция'}},
    {...legacy,id:'plan',status:'planned',actualDate:undefined,snapshot:{...snapshot,title:'Запланированная готовка'}},
    {...legacy,id:'skipped',status:'skipped',cookServings:0,eatServings:1,actualDate:undefined,snapshot:{...snapshot,title:'Пропущенная порция'}}
  ]
  await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open('more-food')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mealPlans','readwrite')
      for(const row of rows)tx.objectStore('mealPlans').add(row)
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }),rows)
  await page.reload()
  const day=page.getByRole('region',{name:'Блюда выбранной даты'})
  const card=(name:string)=>day.getByRole('listitem').filter({has:page.getByText(name,{exact:true})})
  await expect(card('Тестовая готовка').getByText('Приготовлено',{exact:true})).toBeVisible()
  await expect(card('Тестовая готовка').getByTestId('meal-card-metadata')).toHaveText('4 порц. · Съедено: 2 порц.')
  await expect(card('Только готовка').getByText('Приготовлено',{exact:true})).toBeVisible()
  await expect(card('Только готовка').getByTestId('meal-card-metadata')).toHaveText('4 порц.')
  await expect(card('Только готовка')).not.toContainText('Съедено:')
  await expect(card('Готовая порция').getByText('Съедено',{exact:true})).toBeVisible()
  await expect(card('Готовая порция').getByTestId('meal-card-metadata')).toHaveText('1 порц.')
  await expect(card('Запланированная готовка')).toContainText('Приготовить: 4')
  await expect(card('Запланированная готовка')).not.toContainText('Съедено:')
  await day.getByText('Пропущенные (1)',{exact:true}).click()
  await expect(card('Пропущенная порция')).toContainText('Съесть: 1 порц.')
  await expect(card('Пропущенная порция')).not.toContainText('Съедено:')
  await expect(page.getByTestId('day-kcal-actual')).toHaveText('75')
  if(isMobile){
    await page.setViewportSize({width:320,height:760})
    await page.addStyleTag({content:'html{font-size:200%}'})
    await expect(card('Тестовая готовка').getByText('4 порц. · Съедено: 2 порц.',{exact:true})).toBeVisible()
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  const persisted=await page.evaluate(()=>new Promise<MealPlanRecord[]>((resolve,reject)=>{
    const request=indexedDB.open('more-food')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result,read=db.transaction('mealPlans').objectStore('mealPlans').getAll()
      read.onsuccess=()=>{db.close();resolve(read.result)}
      read.onerror=()=>{db.close();reject(read.error)}
    }
  }))
  expect(persisted).toEqual([...rows].sort((a,b)=>a.id.localeCompare(b.id)))
})
