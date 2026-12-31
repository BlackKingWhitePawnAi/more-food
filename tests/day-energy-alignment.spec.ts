// The marker-to-number separator is deliberately NBSP: assert it exactly,
// while keeping all numeric, accessibility and geometry assertions intact.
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
async function assertTextContainment(page:Page){
 const errors=await page.evaluate(ids=>{
  const tolerance=1,errors:string[]=[],all:DOMRect[][]=[]
  for(const id of ids){
   const number=document.querySelector<HTMLElement>('[data-testid="'+id+'"]')!,column=number.closest<HTMLElement>('[data-side], [data-testid="day-energy-ring"]')!,bounds=column.getBoundingClientRect(),box=number.getBoundingClientRect(),walker=document.createTreeWalker(number,NodeFilter.SHOW_TEXT),rects:DOMRect[]=[]
   let node:Node|null
   while((node=walker.nextNode())){
    const range=document.createRange();range.selectNodeContents(node)
    for(const rect of range.getClientRects())if(rect.width>0){
     rects.push(rect)
     if(rect.left<bounds.left-tolerance||rect.right>bounds.right+tolerance||rect.top<bounds.top-tolerance||rect.bottom>bounds.bottom+tolerance)errors.push(id+' outside column')
     if(rect.left<box.left-tolerance||rect.right>box.right+tolerance)errors.push(id+' outside number box')
    }
   }
   if(id==='day-kcal-center'){
    const svg=column.querySelector('svg')!,ring=svg.getBoundingClientRect(),diameter=Math.min(ring.width,ring.height),midX=ring.left+ring.width/2,midY=ring.top+ring.height/2,inside=diameter*.4
    for(const rect of rects){
     if(getComputedStyle(svg).position==='static'){
      if(rect.top<ring.bottom-tolerance)errors.push(id+' overlaps separate ring')
     }else if(rect.left<midX-inside-2||rect.right>midX+inside+2||rect.top<midY-inside-2||rect.bottom>midY+inside+2)errors.push(id+' marker or digits outside ring')
    }
   }
   all.push(rects)
  }
  for(let i=0;i<all.length;i++)for(let j=i+1;j<all.length;j++)for(const a of all[i]!)for(const b of all[j]!){
   if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>tolerance&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>tolerance)errors.push(ids[i]+' overlaps '+ids[j])
  }
  return errors
 },numbers)
 expect(errors).toEqual([])
}
async function contained(page:Page){
 const p=await positions(page)
 await assertTextContainment(page)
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
 await expect(actual).toHaveText(/≈ ≥\u00a0731,94/)
 await expect(center).toHaveText(/≤\u00a01\s670,87/)
 await expect(goal).toHaveText(/2\s402,81/)
 const widths=isMobile?[320,360,393,430]:[1280,393]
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
 await expect(actual).toHaveText(/≈ ≥\u00a0731,94/)
 await expect(center).toHaveText(/≤\u00a01\s670,87/)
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
 await expect(page.getByTestId(numbers[0]!)).toHaveText(/≈\u00a098\s765\s432\s101\s234,56/)
 await expect(page.getByText('Сверх цели',{exact:true})).toBeVisible()
 await contained(page)
 await page.getByTestId('day-ration-dashboard').screenshot({path:info.outputPath('energy-large-dark.png')})
 await seed(page,[row('only-unknown',unknown)],2402.81)
 await expect(page.getByTestId(numbers[0]!)).toHaveText('—')
 await expect(page.getByTestId(numbers[1]!)).toHaveText(/≤\u00a02\s402,81/)
 await contained(page)
})


test('medium calorie amounts reflow without any peer or ring text overlap on a 320px phone',async({page})=>{
 await page.clock.setFixedTime(new Date(date+'T12:00:00Z'))
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.setViewportSize({width:320,height:844})
 await page.goto('./');await expect(page.getByTestId(numbers[0]!)).toHaveText('0')
 const cases=[
  {actual:12345.67,target:2402.81,actualText:/≈ ≥\u00a012\s345,67/,centerText:/≥\u00a09\s942,86/,targetText:/2\s402,81/},
  {actual:731.94,target:12345.67,actualText:/≈ ≥\u00a0731,94/,centerText:/≤\u00a011\s613,73/,targetText:/12\s345,67/},
  {actual:1234567.75,target:123456.5,actualText:/≈ ≥\u00a01\s234\s567,75/,centerText:/≥\u00a01\s111\s111,25/,targetText:/123\s456,5/}
 ] as const
 for(const item of cases){
  await seed(page,[row('known',{...known,known:item.actual}),row('unknown',unknown)],item.target)
  await expect(page.getByTestId(numbers[0]!)).toHaveText(item.actualText)
  await expect(page.getByTestId(numbers[1]!)).toHaveText(item.centerText)
  await expect(page.getByTestId(numbers[2]!)).toHaveText(item.targetText)
  for(const fontCase of ['default','wide'] as const){
   const style=fontCase==='wide'?await page.addStyleTag({content:'[data-testid="day-ration-dashboard"]{font-family:"DejaVu Sans",system-ui,sans-serif}'}):undefined
   await contained(page)
   await style?.evaluate(el=>{if(el instanceof Element)el.remove()})
  }
 }
})
