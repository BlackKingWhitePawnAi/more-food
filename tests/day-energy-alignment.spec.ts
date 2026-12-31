import {test,expect,type Page} from '@playwright/test'
import type {MealPlanRecord,PlanSnapshot,PlanningSettingsRecord} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'

const date='2026-12-29'
const known:NutrientTotal={known:731.94,status:'complete',knownItems:1,missingItems:0,estimated:true}
const unknown:NutrientTotal={known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false}
function row(id:string,kcal:NutrientTotal):MealPlanRecord{
 const snapshot:PlanSnapshot={title:'Синтетический факт',servings:1,items:[],perServing:{kcal,proteinG:{...known,known:25},fatG:{...known,known:15},carbsG:{...known,known:53}}}
 return {id,recipeId:'fixture',date,actualDate:date,cookServings:0,eatServings:1,status:'cooked',snapshot}
}
async function seed(page:Page,rows:MealPlanRecord[],kcal?:number){
 await page.evaluate(({rows,kcal})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['settings','mealPlans'],'readwrite'),settings=tx.objectStore('settings')
   const read=settings.get('planning')
   read.onsuccess=()=>{
    const record:PlanningSettingsRecord=read.result??{id:'planning',shoppingWeekdays:[1],horizonDays:7}
    if(kcal===undefined)delete record.nutritionGoals
    else record.nutritionGoals={mode:'manual',targets:{kcal,proteinG:120,fatG:80,carbsG:240}}
    settings.put(record)
   }
   const meals=tx.objectStore('mealPlans');meals.clear();for(const row of rows)meals.put(row)
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{rows,kcal})
 await page.reload()
}
const numbers=['day-kcal-actual','day-kcal-center','day-kcal-target']
async function positions(page:Page){
 return page.evaluate(ids=>ids.map(id=>{
  const node=document.querySelector<HTMLElement>('[data-testid="'+id+'"]')!
  const text=node.querySelector('span:last-child > span')!.firstChild!,range=document.createRange()
  range.setStart(text,0);range.setEnd(text,1)
  const first=range.getBoundingClientRect(),box=node.getBoundingClientRect(),card=node.closest('[data-testid="day-ration-dashboard"]')!.getBoundingClientRect()
  return {firstY:first.y,firstHeight:first.height,left:box.left,right:box.right,top:box.top,bottom:box.bottom,cardLeft:card.left,cardRight:card.right,cardBottom:card.bottom}
 }),numbers)
}
async function contained(page:Page){
 const p=await positions(page)
 for(const box of p){expect(box.left).toBeGreaterThanOrEqual(box.cardLeft);expect(box.right).toBeLessThanOrEqual(box.cardRight);expect(box.bottom).toBeLessThanOrEqual(box.cardBottom)}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy()
 return p
}

test('day energy numbers share one text baseline in standard layouts and reflow without losing uncertainty',async({page,isMobile},info)=>{
 await page.clock.setFixedTime(new Date(date+'T12:00:00Z'))
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await seed(page,[row('known',known),row('unknown',unknown)],2402.81)
 const actual=page.getByTestId(numbers[0]!),center=page.getByTestId(numbers[1]!),goal=page.getByTestId(numbers[2]!)
 await expect(actual).toHaveText(/≈ ≥ 731,94/)
 await expect(center).toHaveText(/≤ 1\s670,87/)
 await expect(goal).toHaveText(/2\s402,81/)
 const widths=isMobile?[360,393,430]:[1280,393]
 // CI's Linux system font has wider Cyrillic and tabular numeral metrics
 // than some local Chromium builds. Preserve every geometric assertion.
 for(const fontCase of ['default','wide'] as const){
 const fontStyle=fontCase==='wide'?await page.addStyleTag({content:'[data-testid="day-ration-dashboard"]{font-family:"DejaVu Sans",system-ui,sans-serif}'}):undefined
 for(const width of widths){
  await page.setViewportSize({width,height:844})
  const p=await contained(page)
  // Equal font metrics and top of the first text range imply equal baselines.
  expect(Math.max(...p.map(b=>b.firstY))-Math.min(...p.map(b=>b.firstY))).toBeLessThanOrEqual(1)
  expect(Math.max(...p.map(b=>b.firstHeight))-Math.min(...p.map(b=>b.firstHeight))).toBeLessThanOrEqual(1)
  // The ring must surround the shared center value, not be squashed by subgrid.
  const geometry=await center.evaluate(el=>{
   const svg=el.parentElement!.parentElement!.querySelector('svg')!.getBoundingClientRect()
   const number=document.createRange();number.selectNodeContents(el.querySelector('span:last-child > span')!);const n=number.getBoundingClientRect()
   const diameter=Math.min(svg.width,svg.height),mid=svg.left+svg.width/2
   return {diameter,left:n.left,right:n.right,innerLeft:mid-diameter*.4,innerRight:mid+diameter*.4}
  })
  expect(geometry.diameter).toBeGreaterThanOrEqual(90)
  expect(geometry.left).toBeGreaterThanOrEqual(geometry.innerLeft-2)
  expect(geometry.right).toBeLessThanOrEqual(geometry.innerRight+2)
  const quiet=await center.evaluate(el=>{
   const ring=el.parentElement!.parentElement!.querySelector('svg')!.getBoundingClientRect(),diameter=Math.min(ring.width,ring.height)
   const midX=ring.left+ring.width/2,midY=ring.top+ring.height/2,inside=diameter*.4
   const rects=(node:Element)=>Array.from(node.querySelectorAll('span > span')).flatMap(span=>{const range=document.createRange();range.selectNodeContents(span);return Array.from(range.getClientRects())})
   const marker=el.querySelector('span')!,range=document.createRange();range.selectNodeContents(marker)
   const sign=range.getBoundingClientRect(),number=rects(el)[0]!
   const label=el.parentElement!.querySelector('small')!,labelRange=document.createRange();labelRange.selectNodeContents(label)
   const labelRect=labelRange.getBoundingClientRect()
   return {signBottom:sign.bottom,numberBottom:number.bottom,labelBottom:labelRect.bottom,labelTop:labelRect.top,insideBottom:midY+inside,labelLeft:labelRect.left,labelRight:labelRect.right,insideLeft:midX-inside,insideRight:midX+inside}
  })
  expect(Math.abs(quiet.signBottom-quiet.numberBottom)).toBeLessThanOrEqual(6)
  expect(quiet.labelTop).toBeGreaterThanOrEqual(quiet.numberBottom-2)
  expect(quiet.labelBottom).toBeLessThanOrEqual(quiet.insideBottom+2)
  expect(quiet.labelLeft).toBeGreaterThanOrEqual(quiet.insideLeft-2)
  expect(quiet.labelRight).toBeLessThanOrEqual(quiet.insideRight+2)
  if(width===393)await page.getByTestId('day-ration-dashboard').screenshot({path:info.outputPath(fontCase==='wide'?'energy-393-wide.png':'energy-393.png')})
 }
 await fontStyle?.evaluate(el=>{if(el instanceof Element)el.remove()})
 }
 await page.setViewportSize({width:320,height:760})
 await page.addStyleTag({content:'html{font-size:200%}'})
 const p=await contained(page)
 expect(Math.abs(p[0]!.firstY-p[2]!.firstY)).toBeLessThanOrEqual(1)
 expect(p[1]!.firstY).toBeLessThan(p[0]!.firstY)
 await expect(actual).toHaveText(/≈ ≥ 731,94/)
 await expect(center).toHaveText(/≤ 1\s670,87/)
 await expect(goal).toHaveText(/2\s402,81/)
 await page.getByTestId('day-ration-dashboard').screenshot({path:info.outputPath('energy-320-large.png'),style:'a[href="#main-content"]{visibility:hidden}'})
})

test('day energy alignment keeps large values, unknowns, target action and dark theme readable',async({page},info)=>{
 await page.clock.setFixedTime(new Date(date+'T12:00:00Z'))
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'dark',start:'20:00',end:'07:00'}))
 })
 await page.emulateMedia({reducedMotion:'reduce'});await page.setViewportSize({width:393,height:844})
 await page.goto('./');await expect(page.getByTestId(numbers[0]!)).toHaveText('0')
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
 const goalAction=page.getByRole('button',{name:'Задать цель'})
 await expect(goalAction).toBeVisible()
 await page.setViewportSize({width:360,height:844})
 for(const fontCase of ['default','wide'] as const){
  const fontStyle=fontCase==='wide'?await page.addStyleTag({content:'[data-testid="day-ration-dashboard"]{font-family:"DejaVu Sans",system-ui,sans-serif}'}):undefined
  const missing=await contained(page);expect(Math.max(...missing.map(b=>b.firstY))-Math.min(...missing.map(b=>b.firstY))).toBeLessThanOrEqual(1)
  expect((await page.getByTestId('day-ration-dashboard').boundingBox())!.height).toBeLessThanOrEqual(300)
  const action=(await goalAction.boundingBox())!;expect(action.width).toBeGreaterThanOrEqual(48);expect(action.height).toBeGreaterThanOrEqual(48)
  await fontStyle?.evaluate(el=>{if(el instanceof Element)el.remove()})
 }
 await page.setViewportSize({width:393,height:844})
 await seed(page,[row('large',{...known,known:98765432101234.56})],2402.81)
 await expect(page.getByTestId(numbers[0]!)).toHaveText(/≈ 98\s765\s432\s101\s234,56/)
 await expect(page.getByText('Сверх цели',{exact:true})).toBeVisible()
 await contained(page)
 await page.getByTestId('day-ration-dashboard').screenshot({path:info.outputPath('energy-large-dark.png')})
 await seed(page,[row('only-unknown',unknown)],2402.81)
 await expect(page.getByTestId(numbers[0]!)).toHaveText('—')
 await expect(page.getByTestId(numbers[1]!)).toHaveText(/≤ 2\s402,81/)
 await contained(page)
})
