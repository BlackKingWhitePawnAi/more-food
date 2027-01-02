import {expect,type Page,type Locator} from '@playwright/test'
import {chooseRecipe} from './search-select-helper'
import type {RestaurantRecipeRecord,VenueRecord} from '../src/domain/venues'
import type {MealPlanRecord} from '../src/infrastructure/planning/types'

export const restaurantCopy={
 ru:{eat:'Добавить употребление',restaurants:'Рестораны',dish:'Ресторанное блюдо',plus:'Добавить ресторанное блюдо',editor:'Карточка ресторанного блюда',venue:'Заведение',allVenues:'Заведение (необязательно)',createVenue:'Добавить заведение',venueName:'Название',venueKind:'Тип заведения',latitude:'Широта',longitude:'Долгота',saveVenue:'Сохранить заведение',title:'Название блюда',save:'Сохранить блюдо',cancel:'Отмена',question:'Закрыть без сохранения?',continue:'Продолжить редактирование',discard:'Не сохранять',date:'Дата',time:'Время употребления',servings:'Порций',slot:'Приём пищи (необязательно)',manual:'Ручное уточнение КБЖУ на порцию',kcal:'ккал',record:'Записать в дневник',closeToast:'Закрыть уведомление',dishSaved:'Блюдо сохранено.',planSwitch:'Запланировать съесть',plan:'Запланировать употребление',addPlan:'Добавить в рацион',duplicate:'Такое блюдо уже есть; выберите вариант или обновление.'},
 en:{eat:'Add consumption',restaurants:'Restaurants',dish:'Restaurant dish',plus:'Add restaurant dish',editor:'Restaurant dish',venue:'Venue',allVenues:'Venue (optional)',createVenue:'Add venue',venueName:'Name',venueKind:'Venue type',latitude:'Latitude',longitude:'Longitude',saveVenue:'Save venue',title:'Dish name',save:'Save dish',cancel:'Cancel',question:'Close without saving?',continue:'Continue editing',discard:"Don't save",date:'Date',time:'Consumption time',servings:'Servings',slot:'Meal (optional)',manual:'Manual nutrition adjustment per serving',kcal:'kcal',record:'Record in diary',closeToast:'Close notification',dishSaved:'Dish saved.',planSwitch:'Plan a meal',plan:'Schedule consumption',addPlan:'Add to meal plan',duplicate:'This dish already exists; choose a variant or update.'},
} as const

type State={venues:VenueRecord[];recipes:RestaurantRecipeRecord[];recipeItems:unknown[];menuImports:unknown[];mealPlans:MealPlanRecord[];stockLots:unknown[];cookedBatches:unknown[];stockOperations:unknown[]}
export async function state(page:Page):Promise<State>{return page.evaluate(()=>new Promise<State>((resolve,reject)=>{
 const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error)
 request.onsuccess=()=>{const db=request.result,names=['venues','recipes','recipeItems','menuImports','mealPlans','stockLots','cookedBatches','stockOperations'],tx=db.transaction(names,'readonly'),rows=names.map(n=>[n,tx.objectStore(n).getAll()] as const)
 tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,r])=>[n,r.result])) as State)};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}
export function unchangedIntake(before:State,after:State){for(const key of ['mealPlans','stockLots','cookedBatches','stockOperations','menuImports'] as const)expect(after[key]).toEqual(before[key])}
export async function prepare(page:Page,isMobile:boolean,lang:'ru'|'en'){
 await page.clock.setFixedTime(new Date('2026-12-29T10:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.addInitScript(language=>{
  localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale:language}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:language==='en'?'dark':'light',start:'20:00',end:'07:00'}))
 },lang)
 await page.goto('./');await expect(page.locator('html')).toHaveAttribute('lang',lang)
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const l=restaurantCopy[lang]
 await page.getByTestId('tour-plan-eat').click()
 const eat=page.getByTestId('meal.eating.dialog').and(page.getByRole('dialog',{name:l.eat,exact:true}))
 await eat.getByRole('button',{name:l.restaurants,exact:true}).click()
 await expect(eat.getByTestId('restaurant-eating-dish').and(eat.getByRole('combobox',{name:l.dish,exact:true}))).toBeVisible()
 const trigger=eat.getByTestId('restaurant-eating-create-dish').and(eat.getByRole('button',{name:l.plus,exact:true}))
 await trigger.scrollIntoViewIfNeeded()
 expect(await trigger.evaluate(button=>{
  const box=button.getBoundingClientRect(),field=button.closest('[data-create]')?.querySelector('input')?.getBoundingClientRect()
  return !!field&&box.width>=48&&box.height>=48&&Math.abs(box.top+box.height/2-field.top-field.height/2)<=2&&box.left>=field.right-1&&box.right<=innerWidth+1
 })).toBe(true)
 return {eat,trigger,l}
}
export async function dismiss(page:Page,label:string){
 const close=page.getByRole('button',{name:label}).first()
 for(let i=0;i<6&&await close.isVisible();i++)await close.click()
}
export async function checkDishValue(eat:Locator,label:string,title:string,venue:string){await expect(eat.getByTestId('restaurant-eating-dish').and(eat.getByRole('combobox',{name:label,exact:true}))).toHaveValue(title+' · '+venue)}

export async function emptyRestaurantFlow(page:Page,isMobile:boolean,lang:'ru'|'en'){
 const {eat,trigger,l}=await prepare(page,isMobile,lang),before=await state(page)
 const eatGeometry=()=>eat.evaluate(el=>{const r=el.getBoundingClientRect(),h=el.querySelector('header')!.getBoundingClientRect()
  return [r.x,r.y,r.width,r.height,el.clientWidth,el.clientHeight,h.x-r.x,h.y-r.y+el.scrollTop,h.width,h.height]
 })
 const initialGeometry=await eatGeometry()
 const unchangedFrame=async()=>expect.poll(async()=>Math.max(...(await eatGeometry()).map((value,index)=>Math.abs(value-initialGeometry[index]!)))).toBeLessThanOrEqual(1)
 await eat.getByTestId('meal.restaurant.date').and(eat.getByLabel(l.date,{exact:true})).fill('2026-12-28')
 await eat.getByTestId('meal.actual.time').and(eat.getByLabel(l.time,{exact:true})).fill('14:35')
 await eat.getByTestId('meal.restaurant.quantity').and(eat.getByLabel(l.servings,{exact:true})).fill('2')
 await eat.getByTestId('meal.restaurant.slot').and(eat.getByLabel(l.slot,{exact:true})).fill('Lunch test')
 await trigger.click()
 const editor=page.getByTestId('restaurant.dish.editor').and(page.getByRole('dialog',{name:l.editor,exact:true}))
 await editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true})).fill('Temporary dish')
 await editor.getByTestId('restaurant.dish.save').and(editor.getByRole('button',{name:l.save,exact:true})).click()
 await expect(editor.getByTestId('restaurant-dish-venue').and(editor.getByRole('combobox',{name:l.venue,exact:true}))).toHaveAttribute('aria-invalid','true')
 expect(await state(page)).toEqual(before)
 await dismiss(page,l.closeToast)
 await editor.getByRole('button',{name:l.cancel,exact:true}).click()
 const question=page.getByTestId('shared.question.dialog').and(page.getByRole('dialog',{name:l.question,exact:true}))
 await question.getByTestId('shared.question.cancel').and(question.getByRole('button',{name:l.continue,exact:true})).click()
 await expect(editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true}))).toHaveValue('Temporary dish')
 await editor.getByRole('button',{name:l.cancel,exact:true}).click()
 await question.getByTestId('shared.question.confirm').and(question.getByRole('button',{name:l.discard,exact:true})).click()
 await expect(editor).toHaveCount(0);await expect(trigger).toBeFocused()
 expect(await state(page)).toEqual(before)
 await trigger.click()
 await editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true})).fill('New bowl test')
 await editor.getByTestId('restaurant-dish-create-venue').and(editor.getByRole('button',{name:l.createVenue,exact:true})).click()
 const venue=page.getByTestId('map.venue.editor').and(page.getByRole('dialog',{name:l.createVenue,exact:true}))
 await venue.getByRole('button',{name:l.cancel,exact:true}).click()
 await expect(venue).toHaveCount(0)
 await expect(editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true}))).toHaveValue('New bowl test')
 expect(await state(page)).toEqual(before)
 await editor.getByTestId('restaurant-dish-create-venue').and(editor.getByRole('button',{name:l.createVenue,exact:true})).click()
 await venue.getByTestId('map.venue.name').and(venue.getByLabel(l.venueName,{exact:true})).fill('Cafe test')
 await venue.getByTestId('map.venue.kind').and(venue.getByLabel(l.venueKind,{exact:true})).selectOption('cafe')
 await venue.getByTestId('map.venue.latitude').and(venue.getByLabel(l.latitude,{exact:true})).fill('56.835')
 await venue.getByTestId('map.venue.longitude').and(venue.getByLabel(l.longitude,{exact:true})).fill('60.603')
 await venue.getByTestId('map.venue.save').and(venue.getByRole('button',{name:l.saveVenue,exact:true})).click()
 await expect(venue).toHaveCount(0)
 await expect(editor.getByTestId('restaurant-dish-venue').and(editor.getByRole('combobox',{name:l.venue,exact:true}))).toHaveValue('Cafe test')
 await expect(editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true}))).toHaveValue('New bowl test')
 const afterVenue=await state(page);expect(afterVenue.venues).toHaveLength(before.venues.length+1);expect(afterVenue.recipes).toEqual(before.recipes);unchangedIntake(before,afterVenue)
 await dismiss(page,l.closeToast)
 // ExpansionItem is a native details/summary disclosure, not an ARIA button.
 const nutritionSummary=editor.getByTestId('restaurant.dish.manualNutrition').locator('summary').and(editor.locator('[data-expansion-item] > summary').filter({hasText:l.manual}))
 await expect(nutritionSummary).toHaveText(l.manual)
 const kcal=editor.locator('input[name="manual-kcal"]')
 await expect(kcal).toBeHidden()
 await nutritionSummary.click()
 await expect.poll(()=>nutritionSummary.evaluate(summary=>(summary.parentElement as HTMLDetailsElement).open)).toBe(true)
 await expect(kcal).toBeVisible()
 await kcal.fill('240')
 await editor.getByTestId('restaurant.dish.save').and(editor.getByRole('button',{name:l.save,exact:true})).click()
 await expect(editor).toHaveCount(0);await checkDishValue(eat,l.dish,'New bowl test','Cafe test')
 await expect(eat.getByTestId('meal.restaurant.date').and(eat.getByLabel(l.date,{exact:true}))).toHaveValue('2026-12-28')
 await expect(eat.getByTestId('meal.actual.time').and(eat.getByLabel(l.time,{exact:true}))).toHaveValue('14:35')
 await expect(eat.getByTestId('meal.restaurant.quantity').and(eat.getByLabel(l.servings,{exact:true}))).toHaveValue('2')
 await expect(eat.getByTestId('meal.restaurant.slot').and(eat.getByLabel(l.slot,{exact:true}))).toHaveValue('Lunch test')
 const afterDish=await state(page);expect(afterDish.recipes).toHaveLength(before.recipes.length+1);unchangedIntake(before,afterDish)
 const created=afterDish.recipes.find(d=>d.title==='New bowl test')!
 expect(created).toMatchObject({sourceKind:'restaurant',venueId:afterVenue.venues.find(v=>v.name==='Cafe test')!.id,nutritionOverrides:{kcal:240}})
 expect(created.nutritionOverrides).not.toHaveProperty('proteinG')
 // Actual nested save emits a success notification in its parent fullscreen
 // dialog. Both EN/RU must retain the same frame and accessible real action.
 const host=eat.locator('[data-notification-host]')
 await expect(host).toBeVisible()
 await unchangedFrame()
 const queued=host.locator('[data-notice-id]')
 const saved=queued.filter({hasText:l.dishSaved})
 await expect(saved).toHaveCount(1)
 const hit=async(button:Locator)=>{
  await expect(button).toBeVisible()
  await button.scrollIntoViewIfNeeded()
  await expect.poll(()=>button.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit)})).toBe(true)
 }
 const closeQueued=async(card:Locator)=>{
  const close=card.getByRole('button',{name:l.closeToast,exact:true})
  if(!await close.isVisible()){
   // A dense dialog can offer only the real compact disclosure. Open it
   // explicitly, as a user would, without moving/resizing the parent form.
   const disclosure=host.getByTestId('shared.notice.expand')
   await expect(disclosure).toHaveAttribute('aria-expanded','false')
   await hit(disclosure);await disclosure.click()
   await expect(disclosure).toHaveAttribute('aria-expanded','true')
   await unchangedFrame()
  }
  await hit(close);await unchangedFrame()
  await close.click()
  await expect(card).toHaveCount(0)
  await unchangedFrame()
 }
 await closeQueued(saved)
 // Previously queued errors/success remain independently dismissible.
 // Use each actual card ID so a different notice cannot satisfy removal.
 for(let i=0;i<6&&await queued.count();i++){
  const id=await queued.first().getAttribute('data-notice-id')
  await closeQueued(host.locator(`[data-notice-id="${id}"]`))
 }
 await expect(queued).toHaveCount(0)
 await expect(host).toBeHidden()
 await unchangedFrame()
 await eat.getByTestId('meal.restaurant.submit').and(eat.getByRole('button',{name:l.record,exact:true})).click()
 await expect(eat).toHaveCount(0)
 const afterEat=await state(page)
 expect(afterEat.mealPlans).toHaveLength(before.mealPlans.length+1)
 expect(afterEat.mealPlans.find(m=>m.recipeId===created.id)).toMatchObject({date:'2026-12-28',actualDate:'2026-12-28',actualTime:'14:35',eatServings:2,slot:'Lunch test',cookServings:0,status:'cooked',snapshot:{restaurant:{venueName:'Cafe test'},perServing:{kcal:{known:240,status:'complete'},proteinG:{status:'unknown'}}}})
 for(const key of ['stockLots','cookedBatches','stockOperations','menuImports'] as const)expect(afterEat[key]).toEqual(before[key])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 return {l,created,afterEat}
}
export async function selectedVenuePlanFlow(page:Page,isMobile:boolean){
 const {l,afterEat}=await emptyRestaurantFlow(page,isMobile,'ru')
 await dismiss(page,l.closeToast)
 await page.getByTestId('tour-plan-eat').click()
 const actual=page.getByTestId('meal.eating.dialog').and(page.getByRole('dialog',{name:l.eat,exact:true}))
 await actual.getByRole('button',{name:l.planSwitch,exact:true}).click()
 const plan=page.getByTestId('meal.eating.dialog').and(page.getByRole('dialog',{name:l.plan,exact:true}))
 await plan.getByRole('button',{name:l.restaurants,exact:true}).click()
 await chooseRecipe(plan,l.allVenues,'Cafe test')
 await plan.getByTestId('meal.restaurant.date').and(plan.getByLabel(l.date,{exact:true})).fill('2026-12-30')
 await plan.getByTestId('meal.restaurant.quantity').and(plan.getByLabel(l.servings,{exact:true})).fill('3')
 await plan.getByTestId('meal.restaurant.slot').and(plan.getByLabel(l.slot,{exact:true})).fill('Dinner test')
 await plan.getByTestId('restaurant-eating-create-dish').and(plan.getByRole('button',{name:l.plus,exact:true})).click()
 const editor=page.getByTestId('restaurant.dish.editor').and(page.getByRole('dialog',{name:l.editor,exact:true}))
 await expect(editor.getByTestId('restaurant-dish-venue').and(editor.getByRole('combobox',{name:l.venue,exact:true}))).toHaveCount(0)
 await editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true})).fill('New bowl test')
 await editor.getByTestId('restaurant.dish.save').and(editor.getByRole('button',{name:l.save,exact:true})).click()
 await expect(page.getByRole('alert').filter({hasText:l.duplicate})).toBeVisible()
 expect(await state(page)).toEqual(afterEat)
 await expect(editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true}))).toHaveValue('New bowl test')
 await dismiss(page,l.closeToast)
 await editor.getByTestId('restaurant.dish.name').and(editor.getByLabel(l.title,{exact:true})).fill('Soup test')
 await editor.getByTestId('restaurant.dish.save').and(editor.getByRole('button',{name:l.save,exact:true})).click()
 await expect(editor).toHaveCount(0)
 await checkDishValue(plan,l.dish,'Soup test','Cafe test')
 await expect(plan.getByTestId('restaurant-eating-venue').and(plan.getByRole('combobox',{name:l.allVenues,exact:true}))).toHaveValue('Cafe test')
 await expect(plan.getByTestId('meal.restaurant.date').and(plan.getByLabel(l.date,{exact:true}))).toHaveValue('2026-12-30')
 await expect(plan.getByTestId('meal.restaurant.quantity').and(plan.getByLabel(l.servings,{exact:true}))).toHaveValue('3')
 await expect(plan.getByTestId('meal.restaurant.slot').and(plan.getByLabel(l.slot,{exact:true}))).toHaveValue('Dinner test')
 const afterDish=await state(page);unchangedIntake(afterEat,afterDish);expect(afterDish.venues).toEqual(afterEat.venues)
 const dish=afterDish.recipes.find(r=>r.title==='Soup test')!
 expect(dish.venueId).toBe(afterEat.venues.find(v=>v.name==='Cafe test')!.id)
 await dismiss(page,l.closeToast)
 await plan.getByTestId('meal.restaurant.submit').and(plan.getByRole('button',{name:l.addPlan,exact:true})).click()
 await expect(plan).toHaveCount(0)
 const afterPlan=await state(page)
 expect(afterPlan.mealPlans).toHaveLength(afterEat.mealPlans.length+1)
 expect(afterPlan.mealPlans.find(m=>m.recipeId===dish.id)).toMatchObject({status:'planned',date:'2026-12-30',eatServings:3,cookServings:0,slot:'Dinner test'})
 for(const key of ['stockLots','cookedBatches','stockOperations','menuImports'] as const)expect(afterPlan[key]).toEqual(afterEat[key])
}
