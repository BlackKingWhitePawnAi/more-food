import {expect,test,type Page} from '@playwright/test'
import type {MealPlanRecord,PlanningSettingsRecord} from '../src/infrastructure/planning/types'
import type {NutrientTotal,NutritionTotals} from '../src/domain/nutrition'
import type {NutritionGoals} from '../src/domain/nutrition/targets'

const long='2026-09-30',estimate='2027-01-03',today='2026-12-28',rest='2026-12-29',over='2026-12-30',zero='2026-12-31',complete='2027-01-01',empty='2027-01-02'
const known=(known:number,estimated=false):NutrientTotal=>({known,status:'complete',knownItems:1,missingItems:0,estimated})
const unknown:NutrientTotal={known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false}
const unknowns:NutritionTotals={kcal:unknown,proteinG:unknown,fatG:unknown,carbsG:unknown}
const row=(id:string,date:string,perServing:NutritionTotals):MealPlanRecord=>({id,date,actualDate:date,status:'cooked',recipeId:'summary-fixture',cookServings:0,eatServings:1,snapshot:{title:id,items:[],servings:1,perServing}})
const rows=[
 row('Частичные КБЖУ',today,{kcal:known(731.945,true),proteinG:known(0),fatG:known(1.15),carbsG:unknown}),
 row('Типичные дробные КБЖУ','2026-12-27',{kcal:known(453.57),proteinG:known(25.91,true),fatG:known(17.45),carbsG:known(49.21,true)}),
 row('Неизвестное дополнение к дробным КБЖУ','2026-12-27',unknowns),
 row('Неизвестное дополнение',today,unknowns),
 row('Всё неизвестно',rest,unknowns),
 row('Выше цели',over,{kcal:known(3000.019),proteinG:known(150.129),fatG:known(90),carbsG:known(350)}),
 row('Неизвестное дополнение к избытку',over,unknowns),
 row('Известный ноль',zero,{kcal:known(0),proteinG:known(0),fatG:known(0),carbsG:known(0)}),
 row('Полный факт',complete,{kcal:known(2500),proteinG:known(120),fatG:known(80),carbsG:known(300)}),
 row('Полная оценка',estimate,{kcal:known(1340.32,true),proteinG:known(25,true),fatG:known(30,true),carbsG:known(100,true)}),
 row('Длинные числа',long,{kcal:known(98765432101234.56,true),proteinG:known(98765432101234.56),fatG:known(98765432101234.56),carbsG:known(98765432101234.56)})
]
const goal:NutritionGoals={mode:'auto',algorithm:'mifflin-st-jeor-v1',targets:{kcal:2447.5,proteinG:122.375,fatG:2447.5*.3/9,carbsG:2447.5*.5/4},profile:{sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true,training:{weekdays:[1],activity:'high'}}}
async function seed(page:Page,goals?:NutritionGoals,includeRows=false){
 await page.evaluate(({rows,goals,includeRows})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['settings','mealPlans'],'readwrite'),table=tx.objectStore('settings'),get=table.get('planning')
   get.onsuccess=()=>{
    const value:PlanningSettingsRecord=get.result??{id:'planning',shoppingWeekdays:[1],horizonDays:7}
    if(goals)value.nutritionGoals=goals;else delete value.nutritionGoals
    table.put(value)
   }
   if(includeRows)for(const record of rows)tx.objectStore('mealPlans').put(record)
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{rows,goals,includeRows})
 await page.reload()
}
async function records(page:Page){
 return page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,names=['mealPlans','stockLots','stockOperations','cookedBatches','settings'],tx=db.transaction(names,'readonly')
   const gets=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(gets.map(get=>get.result))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
test('main summary removes question suffix without misreporting incomplete, approximate, zero or training-day facts',async({page,isMobile},info)=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date(empty+'T12:00:00Z'))
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));if(!localStorage.getItem('more-food:theme:v1'))localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))})
 await page.goto('./')
 const dash=page.getByTestId('day-ration-dashboard'),actual=dash.getByTestId('day-kcal-actual'),center=dash.getByTestId('day-kcal-center'),target=dash.getByTestId('day-kcal-target')
 await expect(actual).toHaveText('0',{timeout:20000})
 await seed(page,undefined,true)
 await page.getByLabel('Выбранная дата').fill(today)
 await expect(actual).toHaveText('≈ ≥ 731,94')
 await expect(center).toHaveText('?')
 await expect(target).toHaveText('—')
 await expect(dash.getByRole('group',{name:/Калории: известная часть: оценочный минимум 731,94 ккал.*цель не задана/})).toBeVisible()
 await expect(dash.getByRole('group',{name:/Белки: известная часть: не менее 0 г/})).toBeVisible()
 await expect(dash).not.toContainText('+ ?')
 await expect(dash).toHaveAccessibleDescription(/≥ — известная часть/)
 await page.getByLabel('Выбранная дата').fill(rest)
 await expect(actual).toHaveText('—')
 await expect(center).toHaveText('?')
 await expect(target).toHaveText('—')
 await expect(dash.getByRole('group',{name:/Калории: неизвестно ккал.*цель не задана.*данные неполные/})).toBeVisible()
 await seed(page,goal)
 await page.getByLabel('Выбранная дата').fill(today)
 const before=await records(page)
 const macro=(name:string)=>dash.getByRole('progressbar',{name,exact:true})
 await expect(actual).toHaveText('≈ ≥ 731,94')
 // Monday training: (10*80+6.25*180-5*30+5)*1.725=3070.5.
 await expect(target).toHaveText(/3\s070,5/)
 await expect(center).toHaveText(/≤\u00a02\s338,56/)
 await expect(macro('Калории')).toHaveAttribute('aria-valuetext',/известная часть: оценочный минимум 731,94 ккал.*данные неполные.*Осталось: не более 2\s338,56 ккал \(по оценочным данным\)/)
 await expect(macro('Белки')).toContainText('≥ 0')
 await expect(macro('Жиры')).toContainText('≥ 1,15')
 await expect(macro('Углеводы')).toContainText('—')
 await expect(macro('Углеводы')).not.toHaveAttribute('aria-valuenow',/./)
 await expect(dash).toHaveAccessibleDescription(/остаток по оценочным данным/)
 await expect(page.getByRole('region',{name:'Блюда выбранной даты'})).toContainText('+ ?')
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload()
  await page.getByLabel('Выбранная дата').fill(today)
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  await expect(actual).toHaveText('≈ ≥ 731,94')
  for(const width of isMobile?[393,320]:[1280,393,320])for(const scale of [100,200]){
   await page.setViewportSize({width,height:844})
   await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale+'%'},scale)
   expect(await dash.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
   await expect(dash).not.toContainText('+ ?')
   if(width<=393)await dash.screenshot({path:info.outputPath('summary-'+theme+'-'+width+'-'+scale+'.png'),style:'a[href="#main-content"]{visibility:hidden}'})
  }
  await page.locator('html').evaluate(el=>{el.style.fontSize=''})
 }
 const date=page.getByLabel('Выбранная дата')
 await date.fill(rest)
 await expect(actual).toHaveText('—')
 await expect(target).toHaveText(/2\s447,5/)
 await expect(center).toHaveText(/≤\u00a02\s447,5/)
 await expect(macro('Калории')).toHaveAttribute('aria-valuetext',/неизвестно.*данные неполные.*Осталось: не более 2\s447,5 ккал/)
 await expect(macro('Белки')).toContainText('—')
 await date.fill(over)
 await expect(actual).toHaveText(/≥\u00a03\s000,01/)
 await expect(center).toHaveText('≥ 552,51')
 await expect(dash).toContainText('Сверх цели')
 await expect(dash).toHaveAccessibleDescription(/избыток по известным данным/)
 await expect(macro('Белки')).toContainText('≥ 150,12')
 await expect(macro('Калории')).toHaveAttribute('aria-valuenow','100')
 await expect(macro('Калории')).toHaveAttribute('aria-valuetext',/Сверх цели: не менее 552,51 ккал/)
 await date.fill(zero)
 await expect(actual).toHaveText('0')
 await expect(center).toHaveText(/2\s447,5/)
 await expect(macro('Белки')).toContainText('0 /')
 await expect(dash).not.toHaveAccessibleDescription(/КБЖУ неполные/)
 await date.fill(complete)
 await expect(actual).toHaveText(/2\s500/)
 await expect(center).toHaveText('52,5')
 await expect(dash).toContainText('Сверх цели')
 await expect(dash).not.toContainText('+ ?')
 await date.fill(long)
 await page.setViewportSize({width:320,height:844})
 await page.locator('html').evaluate(el=>{el.style.fontSize='200%'})
 await expect(actual).toHaveText(/≈\u00a098\s765\s432\s101\s234,56/)
 for(const label of ['Белки','Жиры','Углеводы'])await expect(macro(label)).toContainText(/98\s765\s432\s101\s234,56/)
 expect(await dash.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 await dash.screenshot({path:info.outputPath('summary-dark-long-320-200.png'),style:'a[href="#main-content"]{visibility:hidden}'})
 await date.fill(empty);await expect(actual).toHaveText('0')
 expect(await records(page)).toEqual(before)
})

test('real day switching keeps summary, ring, macros, calendar and actions anchored in both themes',async({page,isMobile})=>{
 test.setTimeout(180000)
 await page.clock.setFixedTime(new Date('2027-01-04T12:00:00Z'))
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./')
 const dash=page.getByTestId('day-ration-dashboard'),actual=dash.getByTestId('day-kcal-actual'),date=page.getByLabel('Выбранная дата')
 await expect(actual).toHaveText('0')
 await seed(page,goal,true)
 const initial=await records(page)
 const action=page.getByTestId('meal-composer-actions')
 const macros=dash.getByRole('group',{name:'Прогресс БЖУ'})
 const boxes=()=>page.evaluate(()=>{
  const ids=['day-ration-dashboard','day-energy','day-energy-ring','day-kcal-actual','day-kcal-center','day-kcal-target','day-macro-proteinG','day-macro-fatG','day-macro-carbsG','meal-composer-actions']
  const elements=ids.map(id=>document.querySelector('[data-testid="'+id+'"]')!).concat(document.querySelector('[aria-label="Выбор дня"]')!)
  return elements.map(el=>{const r=el.getBoundingClientRect();return [r.x+scrollX,r.y+scrollY,r.width,r.height]})
 })
 const cases=[
  [empty,/^0$/],['2026-12-27',/^≥\u00a0453,57$/],[today,/^≈ ≥\u00a0731,94$/],[rest,/^—$/],[over,/^≥\u00a03\s000,01$/],
  [zero,/^0$/],[complete,/^2\s500$/],[estimate,/^≈\u00a01\s340,32$/],[long,/^≈\u00a098\s765\s432\s101\s234,56$/],['2027-09-30',/^0$/]
 ] as const
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload();await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  for(const width of isMobile?[320,360,393,430]:[1280,360])for(const scale of [100,200]){
   await page.setViewportSize({width,height:844})
   await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale+'%'},scale)
   await date.fill(empty);await date.blur();await expect(actual).toHaveText('0')
   const reference=await boxes()
   for(const [day,expected] of cases){
    await date.fill(day);await date.blur();await expect(date).toHaveValue(day);await expect(actual).toHaveText(expected)
    await expect(dash.getByRole('progressbar',{name:'Калории',exact:true})).toHaveAttribute('aria-valuetext',/ккал/)
    const current=await boxes()
    // Ordinary values share compact tracks. Extreme magnitudes and large
    // accessibility fonts must reflow instead of inflating EVERY normal day.
    if(scale===100&&day!==long){
     for(let i=0;i<current.length;i++)for(let j=0;j<4;j++)expect(Math.abs(current[i]![j]!-reference[i]![j]!),theme+' '+width+' '+scale+' '+day+' box '+i+' coordinate '+j).toBeLessThanOrEqual(1)
     if(width<=430){
      expect(current[0]![3]).toBeLessThanOrEqual(300)
      const gaps=await dash.evaluate(el=>{
       const energy=el.querySelector('[data-testid="day-energy"]')!.getBoundingClientRect()
       const macros=Array.from(el.querySelectorAll('[data-testid^="day-macro-"]'))
       const metrics=macros.map(m=>{const box=m.getBoundingClientRect(),value=m.querySelector('strong')!.getBoundingClientRect(),bar=m.querySelector(':scope > [aria-hidden="true"]')!.getBoundingClientRect();return {height:box.height,top:box.top,bottom:box.bottom,valueBottom:value.bottom,barTop:bar.top}})
       const date=el.querySelector('[aria-label="Выбор дня"]')!.getBoundingClientRect()
       return {energyHeight:energy.height,energyToMacros:metrics[0]!.top-energy.bottom,macrosToCalendar:date.top-metrics.at(-1)!.bottom,metrics}
      })
      expect(gaps.energyHeight).toBeLessThanOrEqual(140)
      expect(gaps.energyToMacros).toBeLessThanOrEqual(8)
      expect(gaps.macrosToCalendar).toBeLessThanOrEqual(8)
      for(const metric of gaps.metrics){expect(metric.height).toBeLessThanOrEqual(44);expect(metric.barTop-metric.valueBottom).toBeLessThanOrEqual(6);expect(metric.barTop-metric.valueBottom).toBeGreaterThanOrEqual(0)}
      for(let i=1;i<gaps.metrics.length;i++)expect(gaps.metrics[i]!.top-gaps.metrics[i-1]!.bottom).toBeLessThanOrEqual(8)
     }
    }
    // Assert actual visible text, not just the box of its containing card.
    const overflow=await dash.evaluate(el=>{
     const card=el.getBoundingClientRect(),walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
     const errors:string[]=[];let node:Node|null
     while((node=walker.nextNode())){
      const parent=node.parentElement;if(!parent||!node.textContent?.trim()||parent.closest('[popover],[role="status"],svg'))continue
      const range=document.createRange();range.selectNodeContents(node)
      for(const r of range.getClientRects())if(r.width>0&&(r.left<card.left-1||r.right>card.right+1||r.top<card.top-1||r.bottom>card.bottom+1))errors.push(node.textContent)
     }
     return errors
    })
    expect(overflow).toEqual([])
    expect(await dash.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBeTruthy()
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy()
    await expect(dash.getByRole('button',{name:'КБЖУ — пояснение'})).toHaveCount(0)
    await expect(macros.getByRole('button')).toHaveCount(0)
    await expect(action).toBeVisible()
    // The progress group and tracks use the full content width; removing
    // the question must not leave the old 48px reserved column behind.
    const fullWidth=await macros.evaluate(el=>{
     const group=el.getBoundingClientRect(),energy=el.parentElement!.querySelector('[data-testid="day-energy"]')!.getBoundingClientRect()
     const rows=Array.from(el.querySelectorAll('[data-testid^="day-macro-"]')).map(row=>{
      const box=row.getBoundingClientRect(),bar=row.querySelector(':scope > [aria-hidden="true"]')!.getBoundingClientRect()
      return Math.max(Math.abs(box.left-bar.left),Math.abs(box.right-bar.right))
     })
     return Math.max(Math.abs(group.left-energy.left),Math.abs(group.right-energy.right),...rows)
    })
    expect(fullWidth).toBeLessThanOrEqual(1)
   }
   await date.fill(today);await date.blur();await expect(actual).toHaveText('≈ ≥ 731,94')
   // No visible legend or focusable trigger; the labelled region still
   // exposes the full explanation to assistive technologies.
   await expect(dash).toHaveAccessibleDescription(/остаток по оценочным данным.*≈ — оценка; ≥ — не менее; ≤ — не более; ↑ — сверх цели; — нет данных\. 0 — известный ноль\./)
   const descriptionId=await dash.getAttribute('aria-describedby')
   expect(descriptionId).toBeTruthy()
   const description=dash.locator('[hidden]').filter({hasText:'≈ — оценка; ≥ — не менее'})
   await expect(description).toHaveAttribute('id',descriptionId!)
   await expect(description).toBeHidden()
   await expect(dash.getByRole('button',{name:'КБЖУ — пояснение'})).toHaveCount(0)
  }
 }
 const track=dash.getByTestId('day-macro-proteinG').locator('[aria-hidden="true"] > div')
 expect(await track.evaluate(el=>getComputedStyle(el).transitionProperty)).toContain('width')
 expect(await track.evaluate(el=>{
  const style=getComputedStyle(el),properties=style.transitionProperty.split(',').map(value=>value.trim()),durations=style.transitionDuration.split(',')
  const index=properties.indexOf('width')
  return index<0?0:parseFloat(durations[index%durations.length]!)
 })).toBeGreaterThan(0)
 await page.emulateMedia({reducedMotion:'reduce'})
 // The global reduced-motion token intentionally uses .01ms, but this track
 // disables its transition entirely (no interpolating property).
 expect(await track.evaluate(el=>getComputedStyle(el).transitionProperty)).toBe('none')
 expect(await track.evaluate(el=>parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThanOrEqual(.00001)
 expect(await records(page)).toEqual(initial)
})
