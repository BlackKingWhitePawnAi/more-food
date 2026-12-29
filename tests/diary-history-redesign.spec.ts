import {expect,test,type Page} from '@playwright/test'
import type {MealPlanRecord,PlanSnapshot,StockOperationRecord,StockLotRecord} from '../src/infrastructure/planning/types'
import type {NutrientTotal} from '../src/domain/nutrition'
import {genericIngredientProductId} from '../src/domain/catalogue/genericProduct'

const day='2026-12-29',time=day+'T12:00:00Z'
const total:NutrientTotal={known:25,status:'complete',knownItems:1,missingItems:0,estimated:false}
const snapshot=(title:string,items:PlanSnapshot['items']=[],category?:PlanSnapshot['category'],servings=1):PlanSnapshot=>({title,items,category,servings,perServing:{kcal:total,proteinG:total,fatG:total,carbsG:total}})
const ingredients=[
 {id:'history-herbs',name:'Французские травы с длинным названием',aliases:[],baseUnit:'g',source:'manual'},
 {id:'history-pepper',name:'Перец чёрный молотый',aliases:[],baseUnit:'g',source:'manual'},
 {id:'history-salt',name:'Соль поваренная',aliases:[],baseUnit:'g',source:'manual'},
] as const
const item=(index:number,milli:number):PlanSnapshot['items'][number]=>({ingredientId:ingredients[index]!.id,normalizedUnit:'g',normalizedQty:milli})
const base={recipeId:'history-recipe',date:day,status:'cooked',actualDate:day,cookServings:0,eatServings:1} as const
const rows:MealPlanRecord[]=[
 {...base,id:'history-partial',date:'2026-12-28',cookServings:4,eatServings:2,actualTime:'12:15',slot:'Обед',snapshot:snapshot('Индейка на гриле с длинным названием',[item(0,10000),item(1,5000),item(2,5000)],'lunch',4)},
 {...base,id:'history-covered',cookServings:1,eatServings:0,snapshot:snapshot('Полностью списанная готовка',[item(2,5000)])},
 {...base,id:'history-untracked',cookServings:1,eatServings:0,snapshot:snapshot('Готовка без списания',[item(0,2000)])},
 {...base,id:'history-ready',actualTime:'10:15',snapshot:snapshot('Бутерброд с рыбой',[],'snack')},
 {id:'history-stock',date:day,actualDate:day,actualTime:'18:00',status:'cooked',cookServings:0,eatServings:1,directProduct:{lotId:'stock-lot',productId:'history-stock-product',ingredientId:ingredients[2].id,quantity:150000,unit:'g'},snapshot:snapshot('Чак Чак гречишный')},
 {id:'history-outside',date:day,actualDate:day,actualTime:'18:15',status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,snapshot:snapshot('Choco Cookies',[item(2,50000)])},
 {id:'history-drink',date:day,actualDate:day,actualTime:'08:30',status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,snapshot:snapshot('Напиток тестовый',[{ingredientId:ingredients[2].id,normalizedQty:450000,normalizedUnit:'ml'}])},
 {...base,id:'history-planned',status:'planned',actualDate:undefined,cookServings:0,eatServings:2,snapshot:snapshot('План порций')},
]
const consumptionLine=(index:number,lotId:string,consumedQty:number)=>({lotId,productId:genericIngredientProductId(ingredients[index]!.id),unit:'g' as const,beforeQty:consumedQty,afterQty:0,consumedQty})
const operations:StockOperationRecord[]=[
 {id:'cook:history-partial',kind:'consume',referenceId:'history-partial',idempotencyKey:'cook:history-partial',intent:'cook:history-partial',occurredAt:time,lines:[consumptionLine(1,'pepper-past',2000),consumptionLine(2,'salt-past',5000)]},
 {id:'cook:history-covered',kind:'consume',referenceId:'history-covered',idempotencyKey:'cook:history-covered',intent:'cook:history-covered',occurredAt:time,lines:[consumptionLine(2,'salt-full',5000)]},
]
const stock:StockLotRecord[]=[...operations.flatMap(op=>op.lines.map(line=>({id:line.lotId,productId:line.productId,unit:line.unit,purchasedOn:day,initialQty:line.beforeQty,remainingQty:0,state:'active' as const}))),
 // Lots acquired later cannot change the historic shortage.
 {id:'later-herbs',productId:genericIngredientProductId(ingredients[0].id),unit:'g',purchasedOn:day,initialQty:500000,remainingQty:500000,state:'active'}]
async function data(page:Page){
 return page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
  const open=indexedDB.open('more-food')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['mealPlans','stockLots','stockOperations','cookedBatches','ingredients','products'],'readonly')
   const requests=['mealPlans','stockLots','stockOperations','cookedBatches','ingredients','products'].map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(requests.map(request=>request.result))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}
test('compact diary history shows actual status plus one metadata row and only warns for untracked historic stock',async({page,isMobile},info)=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date(time))
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));if(!localStorage.getItem('more-food:theme:v1'))localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))})
 // Hold only the app's reverse journal index read at its final success
 // event, keeping that native readonly transaction alive until explicitly
 // released. Other concurrent reads (including meal records) can finish.
 await page.addInitScript(()=>{
  if(sessionStorage.getItem('test:hold-history-journal')!=='yes')return
  const controlled=window as Window&{historyJournalGate?:{held:number;released:boolean}}
  const gate=controlled.historyJournalGate={held:0,released:false}
  const descriptor=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess')!
  Object.defineProperty(IDBRequest.prototype,'onsuccess',{...descriptor,set(this:IDBRequest,handler:((event:Event)=>void)|null){
   const source=this.source,request=this
   if(!(source instanceof IDBIndex)||source.objectStore.name!=='stockOperations'||source.name!=='occurredAt'||!handler){
    descriptor.set!.call(request,handler);return
   }
   descriptor.set!.call(request,function(event:Event){
    if(gate.released||request.result instanceof IDBCursor){handler.call(request,event);return}
    gate.held++
    const keepAlive=()=>{
     if(gate.released){handler.call(request,event);return}
     source.objectStore.get('__test_journal_keepalive__').onsuccess=keepAlive
    }
    keepAlive()
   })
  }})
 })
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await page.evaluate(({rows,operations,stock,ingredients,time})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['mealPlans','stockOperations','stockLots','ingredients','products'],'readwrite')
   for(const ingredient of ingredients){
    tx.objectStore('ingredients').add(ingredient)
    tx.objectStore('products').add({id:'generic-ingredient:'+ingredient.id,ingredientId:ingredient.id,name:ingredient.name+' · Без марки',purchaseMode:'loose',packageUnit:'g',source:'manual',updatedAt:time})
   }
   for(const row of rows)tx.objectStore('mealPlans').add(row)
   for(const op of operations)tx.objectStore('stockOperations').add(op)
   for(const lot of stock)tx.objectStore('stockLots').add(lot)
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{rows,operations,stock,ingredients,time})
 await page.evaluate(()=>sessionStorage.setItem('test:hold-history-journal','yes'))
 await page.reload()
 const history=page.getByRole('region',{name:'Блюда выбранной даты'})
 const card=(title:string)=>history.getByRole('listitem').filter({has:page.getByText(title,{exact:true})})
 const partial=card('Индейка на гриле с длинным названием'),covered=card('Полностью списанная готовка'),untracked=card('Готовка без списания')
 try{
  await expect.poll(()=>page.evaluate(()=>(window as Window&{historyJournalGate?:{held:number}}).historyJournalGate?.held??0)).toBeGreaterThan(0)
  await expect(partial).toBeVisible()
  await expect(covered.getByText('Приготовлено',{exact:true})).toBeVisible()
  await expect(partial.getByTestId('cooked-ingredient-disclosure')).toHaveCount(0)
  await expect(covered.getByTestId('cooked-ingredient-disclosure')).toHaveCount(0)
  await expect(untracked.getByTestId('cooked-ingredient-disclosure')).toHaveCount(0)
 }finally{
  await page.evaluate(()=>{
   const controlled=window as Window&{historyJournalGate?:{released:boolean}}
   if(controlled.historyJournalGate)controlled.historyJournalGate.released=true
   sessionStorage.removeItem('test:hold-history-journal')
  })
 }
 const baseline=await data(page)
 const metadata=(title:string)=>card(title).getByTestId('meal-card-metadata')
 await expect(partial.getByText('Приготовлено',{exact:true})).toBeVisible()
 await expect(metadata('Индейка на гриле с длинным названием')).toHaveText('Обед · 4 порц. · Съедено: 2 порц.')
 await expect(partial.getByText('По плану: пн, 28 дек. · факт: вт, 29 дек.',{exact:true})).toBeVisible()
 await expect(metadata('Бутерброд с рыбой')).toHaveText('Перекус · 1 порц.')
 await expect(card('Бутерброд с рыбой').getByText('Съедено',{exact:true})).toBeVisible()
 await expect(metadata('Чак Чак гречишный')).toHaveText('150 г · товар из запасов')
 await expect(metadata('Choco Cookies')).toHaveText('50 г · вне запасов')
 await expect(metadata('Напиток тестовый')).toHaveText('450 мл · вне запасов')
 await expect(card('Напиток тестовый').getByText('Выпито',{exact:true})).toBeVisible()
 await expect(metadata('План порций')).toHaveText('Съесть: 2 порц.')
 await expect(history.getByTestId('daypart-morning')).toContainText('Бутерброд с рыбой')
 await expect(history.getByTestId('daypart-day')).toContainText('Индейка на гриле')
 const disclosure=partial.getByTestId('cooked-ingredient-disclosure'),summary=disclosure.locator('summary')
 await expect(summary).toHaveText('Не хватило 2 ингредиентов')
 await expect(disclosure.getByTestId('cooked-ingredient-summary')).toBeHidden()
 await expect(covered.getByTestId('cooked-ingredient-disclosure').locator('summary')).toHaveText('Списание ингредиентов')
 await expect(covered.getByText(/Не хватило/)).toHaveCount(0)
 const fullShortage=untracked.getByTestId('cooked-ingredient-disclosure')
 await expect(fullShortage.locator('summary')).toHaveText('Не хватило 1 ингредиента')
 await fullShortage.locator('summary').click()
 await expect(fullShortage.getByText('0/2 г',{exact:true})).toBeVisible()
 await covered.getByTestId('cooked-ingredient-disclosure').locator('summary').click()
 await expect(covered.getByText('5/5 г',{exact:true})).toBeVisible()
 if(isMobile)await summary.tap();else{await summary.focus();await page.keyboard.press('Enter')}
 await expect(disclosure.getByText('0/10 г',{exact:true})).toBeVisible()
 await expect(disclosure.getByText('2/5 г',{exact:true})).toBeVisible()
 await expect(disclosure.getByText('5/5 г',{exact:true})).toBeVisible()
 await expect(disclosure.getByText('Списано полностью',{exact:true})).toBeVisible()
 await expect(disclosure.getByRole('button',{name:'Списание ингредиентов — пояснение'})).toBeVisible()
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>{localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'}))},theme)
  await page.reload()
  await expect(summary).toBeVisible()
  await summary.click()
  // ExpansionItem's default green open style must not override the warning tone.
  expect(await summary.evaluate(el=>{
   const expected=document.createElement('span')
   expected.style.backgroundColor='var(--secondary-container)'
   expected.style.color='var(--on-secondary-container)'
   el.append(expected)
   const current=getComputedStyle(el),tokens=getComputedStyle(expected)
   const matches=current.backgroundColor===tokens.backgroundColor&&current.color===tokens.color
   expected.remove()
   return matches
  })).toBe(true)
  for(const width of isMobile?[393,360,320]:[1280,430,360,320])for(const scale of [100,200]){
   await page.setViewportSize({width,height:820})
   await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale+'%'},scale)
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
   for(const title of ['Индейка на гриле с длинным названием','Бутерброд с рыбой','Чак Чак гречишный','Choco Cookies','Напиток тестовый']){
    const bounds=await card(title).evaluate(el=>{
     const header=el.firstElementChild!,meta=el.querySelector('[data-testid="meal-card-metadata"]')!,name=header.firstElementChild!,badge=header.lastElementChild!
     const n=name.getBoundingClientRect(),b=badge.getBoundingClientRect(),m=meta.getBoundingClientRect()
     const range=document.createRange();range.selectNodeContents(badge.lastElementChild!)
     const labelLines=Array.from(range.getClientRects()).filter(rect=>rect.width>0).length
     return {fit:el.scrollWidth<=el.clientWidth+1,nonoverlap:n.right<=b.left+1||n.bottom<=b.top+1,metaBelow:m.top>=Math.max(n.bottom,b.bottom)-1,
      sameRow:Math.abs(n.top-b.top)<Math.max(n.height,b.height),labelLines}
    })
    expect(bounds.fit).toBe(true);expect(bounds.nonoverlap).toBe(true);expect(bounds.metaBelow).toBe(true)
    if(scale===100){expect(bounds.labelLines).toBe(1);if(width>=393)expect(bounds.sameRow).toBe(true)}
   }
   if(scale===100)expect(await summary.evaluate(el=>{
    const label=el.firstElementChild!,icon=label.firstElementChild!.getBoundingClientRect(),words=label.lastElementChild!.getBoundingClientRect()
    return icon.right<=words.left+1&&icon.bottom>words.top&&icon.top<words.bottom
   })).toBe(true)
   if(width<=430)await partial.screenshot({path:info.outputPath('history-'+theme+'-'+width+'-'+scale+'.png')})
  }
  await summary.click()
  await expect(disclosure.getByTestId('cooked-ingredient-summary')).toBeHidden()
  expect(await data(page)).toEqual(baseline)
 }
})
