import {expect,test,type Page} from '@playwright/test'
import type {MealPlanRecord} from '../src/infrastructure/planning/types'
import {holdIngredientWrite} from './idb-write-lock'

interface FrameSample {time:number;selected:string|null;visible:string[];pending:boolean;reads:Record<string,number>}
interface PerfFixture {frames:FrameSample[];firstFrames:FrameSample[];inputs:{route:string;time:number;type:string}[];contentReady:{route:string;time:number}[];reads:Record<string,number>;longTasks:number[];pendingRecipeReads:()=>number;capture:()=>void}
declare global {interface Window {navPerf?:PerfFixture}}
test.use({timezoneId:'UTC'})

async function seed(page:Page){
  const nutrient={known:100,knownItems:1,missingItems:0,status:'complete' as const,estimated:false}
  const records:MealPlanRecord[]=Array.from({length:720},(_,index)=>{
    const date=new Date(Date.UTC(2026,2,15-Math.floor(index/12))).toISOString().slice(0,10)
    const id='nav-fixture-'+index
    return {id,recipeId:'fixture-recipe',batchId:id,date,status:'cooked',actualDate:date,cookServings:1,eatServings:1,
      snapshot:{title:'Синтетическое блюдо',servings:1,items:[],perServing:{kcal:nutrient,proteinG:nutrient,fatG:nutrient,carbsG:nutrient}}}
  })
  await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('mealPlans','readwrite')
      for(const row of rows)tx.objectStore('mealPlans').put(row)
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }),records)
}

test('selected shell precedes destination reads and latest rapid intent, with synthetic history',async({page,isMobile},info)=>{
  test.setTimeout(90_000)
  await page.setViewportSize({width:isMobile?320:430,height:isMobile?760:844})
  await page.emulateMedia({reducedMotion:isMobile?'reduce':'no-preference',colorScheme:isMobile?'dark':'light'})
  await page.addInitScript(mode=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode,start:'20:00',end:'07:00'})),isMobile?'dark':'light')
  await page.clock.setFixedTime(new Date('2026-03-15T10:00:00Z'))
  await page.goto('./')
  await expect(page.locator('[data-section="meal-plan"]')).toBeVisible()
  await seed(page)
  // Raw fixtures bypass Dexie's invalidation. Instrument the cold document,
  // never add production telemetry or collect actual record values.
  await page.addInitScript(()=>{
    const reads:Record<string,number>={},frames:FrameSample[]=[],firstFrames:FrameSample[]=[],longTasks:number[]=[],inputs:PerfFixture['inputs']=[],contentReady:PerfFixture['contentReady']=[]
    const originalGetAll=IDBObjectStore.prototype.getAll,originalCursor=IDBObjectStore.prototype.openCursor,originalIndexGetAll=IDBIndex.prototype.getAll,originalIndexCursor=IDBIndex.prototype.openCursor
    let earlyRecipeReads=0
    const count=(name:string)=>{reads[name]=(reads[name]??0)+1;if((name==='recipes'||name==='recipeItems')&&document.querySelector('[data-testid="section-pending"]')&&document.querySelector('[data-testid="tour-nav-recipes"][aria-current="page"]'))earlyRecipeReads++}
    IDBObjectStore.prototype.getAll=function(...args:Parameters<typeof originalGetAll>){count(this.name);return originalGetAll.apply(this,args)}
    IDBObjectStore.prototype.openCursor=function(...args:Parameters<typeof originalCursor>){count(this.name);return originalCursor.apply(this,args)}
    IDBIndex.prototype.getAll=function(...args:Parameters<typeof originalIndexGetAll>){count(this.objectStore.name);return originalIndexGetAll.apply(this,args)}
    IDBIndex.prototype.openCursor=function(...args:Parameters<typeof originalIndexCursor>){count(this.objectStore.name);return originalIndexCursor.apply(this,args)}
    const snapshot=():FrameSample=>{
      const selected=document.querySelector('[aria-current="page"]')?.getAttribute('data-testid')??null
      const visible=Array.from(document.querySelectorAll<HTMLElement>('[data-section]:not([hidden])')).map(el=>el.dataset.section!)
      const pending=Boolean(document.querySelector('[data-testid="section-pending"]'))
      return {time:performance.now(),selected,visible,pending,reads:{...reads}}
    }
    const capture=()=>{
      const next=snapshot(),last=frames.at(-1)
      if(!last||next.selected!==last.selected||next.pending!==last.pending||next.visible.join()!==last.visible.join()){
        frames.push(next)
        if(next.pending)requestAnimationFrame(()=>firstFrames.push(snapshot()))
      }
    }
    const input=(event:Event)=>{const target=event.target instanceof Element?event.target.closest('[data-testid^="tour-nav-"]'):null;if(target)inputs.push({route:target.getAttribute('data-testid')!,type:event.type,time:performance.now()})}
    document.addEventListener('click',input,true);document.addEventListener('keydown',input,true)
    window.navPerf={frames,firstFrames,inputs,contentReady,reads,longTasks,pendingRecipeReads:()=>earlyRecipeReads,capture}
    new MutationObserver(capture).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','aria-current']})
    if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(list=>{for(const entry of list.getEntries())longTasks.push(entry.duration)}).observe({entryTypes:['longtask']})
  })
  await page.reload()
  await expect(page.locator('[data-section="meal-plan"]')).toBeVisible()
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  // Keyboard selection is the same urgent path as a tap.
  await nav.getByRole('button',{name:'Рецепты'}).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-section="recipes"]')).toBeVisible()
  await expect(page.getByRole('heading',{name:'Ваши рецепты'})).toBeVisible()
  await page.evaluate(()=>window.navPerf!.contentReady.push({route:'recipes',time:performance.now()}))
  // Frame snapshots are ordering evidence, not a fragile mobile millisecond budget.
  const samples=await page.evaluate(()=>window.navPerf!.frames)
  const pending=samples.findIndex(row=>row.selected==='tour-nav-recipes'&&row.pending)
  expect(pending).toBeGreaterThanOrEqual(0)
  expect(samples[pending]!.visible).toEqual([])
  const reveal=samples.findIndex((row,index)=>index>pending&&row.visible.includes('recipes'))
  expect(reveal).toBeGreaterThan(pending)
  expect(await page.evaluate(()=>window.navPerf!.pendingRecipeReads())).toBe(0)
  // Two real button events in one task, with an obsolete first destination.
  await page.evaluate(()=>{
    document.querySelector<HTMLButtonElement>('[data-testid="tour-nav-shopping"]')!.click()
    document.querySelector<HTMLButtonElement>('[data-testid="tour-nav-products"]')!.click()
  })
  await expect(nav.getByRole('button',{name:'Продукты'})).toHaveAttribute('aria-current','page')
  await expect(page.locator('[data-section="products"]')).toBeVisible()
  await expect(page.locator('[data-section="shopping"]')).toHaveCount(0)
  // Back and forward through all retained views, including the heavy chart.
  for(const [id,label] of [['analytics','Графики'],['shopping','Закупки'],['meal-plan','Рацион'],['products','Продукты']] as const){
    await nav.getByRole('button',{name:label}).click()
    await expect(page.locator('[data-section="'+id+'"]')).toBeVisible()
    if(id==='analytics')await expect(page.getByRole('region',{name:'Итоги КБЖУ'})).toBeVisible()
    if(id==='shopping')await expect(page.getByTestId('shopping-plan-metric')).not.toContainText('—')
    await page.evaluate(route=>window.navPerf!.contentReady.push({route,time:performance.now()}),id)
  }
  const outcome=await page.evaluate(()=>{
    const perf=window.navPerf!
    return {frames:perf.frames,firstFrames:perf.firstFrames,inputs:perf.inputs,contentReady:perf.contentReady,reads:perf.reads,longTasks:perf.longTasks,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth}
  })
  expect(outcome.overflow).toBe(false)
  expect(outcome.firstFrames.some(sample=>sample.selected==='tour-nav-recipes'&&sample.pending&&sample.visible.length===0)).toBe(true)
  for(const sample of outcome.frames){
    expect(sample.visible.length).toBeLessThanOrEqual(1)
    if(sample.pending)expect(sample.visible).toEqual([])
    if(sample.visible.length)expect(sample.selected).toBe('tour-nav-'+sample.visible[0])
  }
  await info.attach('hosted-navigation-fixture',{body:JSON.stringify(outcome,null,2),contentType:'application/json'})
})

test('returning shopping waits for a fresh forecast instead of exposing a stale purchase',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:760})
  await page.clock.setFixedTime(new Date('2026-03-15T12:00:00Z'))
  await page.goto('./')
  await expect(page.locator('[data-section="meal-plan"]')).toBeVisible()
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['ingredients','products','stockLots','mealPlans'],'readwrite')
      const ingredientId='nav-forecast-i',productId='generic-ingredient:'+ingredientId
      tx.objectStore('ingredients').add({id:ingredientId,name:'Тестовая крупа навигации',nameNormalized:'тестовая крупа навигации',aliases:[],source:'manual',baseUnit:'g'})
      tx.objectStore('products').add({id:productId,ingredientId,name:'Тестовая крупа навигации · Без марки',source:'manual',updatedAt:'2026-03-15T12:00:00Z',purchaseMode:'loose',packageUnit:'g'})
      tx.objectStore('stockLots').add({id:'nav-forecast-lot',productId,unit:'g',remainingQty:20000,initialQty:100000,purchasedOn:'2026-03-14',state:'active',expiresOn:'2026-03-20'})
      const unknown={known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false}
      tx.objectStore('mealPlans').add({id:'nav-forecast-meal',recipeId:'nav-forecast-recipe',batchId:'nav-forecast-meal',date:'2026-03-15',status:'planned',cookServings:1,eatServings:0,snapshot:{title:'Тестовая потребность',servings:1,items:[{ingredientId,normalizedQty:100000,normalizedUnit:'g'}],perServing:{kcal:unknown,proteinG:unknown,fatG:unknown,carbsG:unknown}}})
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  await page.reload()
  await expect(page.locator('[data-section="meal-plan"]')).toBeVisible()
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const shopping=page.locator('[data-section="shopping"]')
  const oldBuy=shopping.getByRole('button',{name:'Купить Тестовая крупа навигации · 80 г'})
  const newBuy=shopping.getByRole('button',{name:'Купить Тестовая крупа навигации · 10 г'})
  await nav.getByRole('button',{name:'Закупки'}).click()
  await shopping.getByRole('button',{name:'План закупок',exact:true}).click()
  await expect(oldBuy).toBeVisible()
  // Date edit is a non-actionable editor, not a stale purchase result.
  const expiryDisclosure=shopping.locator('details').filter({has:page.getByText('Уточнить срок годности будущих покупок',{exact:true})})
  await expiryDisclosure.locator('summary').click()
  const expiry=shopping.getByLabel('Ожидаемый срок годности — Тестовая крупа навигации')
  await expect(expiry).toBeVisible()
  const editorNode=await expiry.elementHandle()
  const releaseExpiry=await holdIngredientWrite(page)
  try{
    await expiry.fill('2026-03-18')
    await expect(shopping.getByText('Расчёт…',{exact:true})).toBeVisible()
    await expect(oldBuy).toHaveCount(0)
    await expect(shopping.getByTestId('shopping-plan-metric').locator('strong')).toHaveText('—')
    await expect(expiryDisclosure).toHaveAttribute('open','')
    await expect(expiry).toBeFocused()
    expect(await editorNode?.evaluate(node=>node.isConnected&&node===document.activeElement)).toBe(true)
    await expiry.fill('2026-03-19')
    await expect(expiry).toHaveValue('2026-03-19')
    await expect(expiry).toBeFocused()
    await expect(oldBuy).toHaveCount(0)
  }finally{await releaseExpiry()}
  await expect(oldBuy).toBeVisible()
  await expect(expiry).toHaveValue('2026-03-19')
  await expect(expiryDisclosure).toHaveAttribute('open','')
  await nav.getByRole('button',{name:'Рацион'}).click()
  await expect(shopping).toBeHidden()
  // Mutate a factual lot while Shopping has no forecast subscription.
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('stockLots','readwrite'),store=tx.objectStore('stockLots'),get=store.get('nav-forecast-lot')
      get.onsuccess=()=>store.put({...get.result,remainingQty:90000})
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>{db.close();reject(tx.error)}
    }
  }))
  // A real overlapping transaction, not a timing delay, blocks the new
  // forecast's read snapshot until the test has observed the pending UI.
  const release=await holdIngredientWrite(page)
  try{
    await nav.getByRole('button',{name:'Закупки'}).click()
    await expect(shopping).toBeVisible()
    await expect(shopping.getByText('Расчёт…',{exact:true})).toBeVisible()
    await expect(oldBuy).toHaveCount(0)
    await expect(newBuy).toHaveCount(0)
    await expect(expiry).toHaveCount(0)
    await expect(shopping.getByTestId('shopping-plan-metric').locator('strong')).toHaveText('—')
    await nav.getByRole('button',{name:'Рацион'}).click()
    await expect(shopping).toBeHidden()
    await nav.getByRole('button',{name:'Закупки'}).click()
    await expect(shopping.getByText('Расчёт…',{exact:true})).toBeVisible()
    await expect(oldBuy).toHaveCount(0)
  }finally{await release()}
  await expect(newBuy).toBeVisible()
  await expect(oldBuy).toHaveCount(0)
})
