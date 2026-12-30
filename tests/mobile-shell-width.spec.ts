import {expect,test,type Page} from '@playwright/test'

test.use({timezoneId:'Asia/Yekaterinburg'})
const nav=(page:Page)=>page.getByRole('navigation',{name:'Основная навигация'})
const rail=(page:Page)=>page.getByRole('region',{name:'Готовые блюда'})
const cards=(page:Page)=>rail(page).getByTestId('ready-food-card')
const TODAY='2026-12-29'

async function seed(page:Page,count:number){
 await page.evaluate(({count,today})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['cookedBatches','mealPlans'],'readwrite'),table=tx.objectStore('cookedBatches')
   const complete=(known:number)=>({known,status:'complete',knownItems:1,missingItems:0,estimated:false})
   const perServing={kcal:complete(220),proteinG:complete(15),fatG:complete(6),carbsG:complete(20)}
   for(const [index,title] of ['Бутерброд с рыбой','Индейка с овощами','Гречка с очень длинным названием'].slice(0,count).entries()){
    const id='width-test-'+index
    // Every card has a near-expiry screen-reader-only label. The second
    // and third labels are outside the visible carousel and must stay
    // in its scrollable overflow, never expand the document viewport.
    table.put({id,recipeId:id,sharedFrom:'width-regression',snapshot:{title,servings:1,items:[],perServing},producedServings:2,remainingServings:2,cookedDate:'2026-12-27',expiresOn:'2026-12-30'})
   }
   tx.objectStore('mealPlans').put({id:'width-test-actual',recipeId:'test',date:today,actualDate:today,status:'cooked',cookServings:0,eatServings:1,snapshot:{title:'Запись для графиков',servings:1,items:[],perServing}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{count,today:TODAY})
 await page.reload()
 await expect(cards(page)).toHaveCount(count)
}
async function open(page:Page){
 await page.clock.setFixedTime(new Date(TODAY+'T12:00:00Z'))
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  if(!localStorage.getItem('more-food:theme:v1'))localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'}))
 })
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
}
async function geometry(page:Page){
 return page.evaluate(()=>{
  const root=document.documentElement,main=document.querySelector('main')!,shell=main.parentElement!,sheet=document.querySelector<HTMLElement>('[data-testid="main-content-sheet"]')!,header=main.querySelector('header')!,sidebar=shell.querySelector('aside')!
  const rect=(el:Element)=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width}}
  const ms=getComputedStyle(main),hs=getComputedStyle(header)
  const headerExpected=rect(main).width-parseFloat(ms.paddingLeft)-parseFloat(ms.paddingRight)-parseFloat(hs.marginLeft)-parseFloat(hs.marginRight)
  return {client:root.clientWidth,inner:innerWidth,scroll:root.scrollWidth,bodyScroll:document.body.scrollWidth,root:rect(root),body:rect(document.body),shell:rect(shell),main:rect(main),sheet:rect(sheet),header:rect(header),headerExpected,nav:rect(sidebar),
   rootX:scrollX,rootY:scrollY,visual:visualViewport?.width??innerWidth,scale:visualViewport?.scale??1,verticalScrollable:root.scrollHeight>root.clientHeight,locked:getComputedStyle(root).overflowY==='hidden',
   rootOverflow:getComputedStyle(root).overflowX,bodyOverflow:getComputedStyle(document.body).overflowX,mainOverflow:ms.overflowX}
 })
}
async function assertWidth(page:Page,mobile:boolean){
 const viewport=page.viewportSize()!.width
 // Never compare only scrollWidth <= innerWidth: Android expands innerWidth
 // to the runaway document overflow and a fixed bottom bar follows it.
 await expect.poll(async()=> {
  const m=await geometry(page)
  const failures:string[]=[]
  if(m.scroll>m.client+1||m.bodyScroll>m.body.width+1)failures.push(`root/client/body scroll: ${m.scroll}/${m.client}/${m.bodyScroll}`)
  if(Math.abs(m.inner-viewport)>1||Math.abs(m.visual-m.client)>1||Math.abs(m.scale-1)>=.01||mobile&&Math.abs(m.client-viewport)>1)failures.push(`viewport/inner/visual/client/scale: ${viewport}/${m.inner}/${m.visual}/${m.client}/${m.scale}`)
  if(m.rootX!==0)failures.push(`horizontal page offset: ${m.rootX}`)
  // Desktop's intentionally stable classic scrollbar gutter can reduce
  // the root layout rect even when clientWidth still reports the entire
  // viewport (e.g. headless hidden scrollbars). Compare all surfaces to
  // the actual available root rect there, but never accept a mobile gap.
  const available=mobile?viewport:m.root.width
  if(mobile&&Math.abs(m.root.width-viewport)>1)failures.push(`mobile root width: ${m.root.width}/${viewport}`)
  for(const key of ['body','shell','main','sheet','nav'] as const){
   const r=m[key]
   if(Math.abs(r.left)>1||Math.abs(r.width-available)>1||Math.abs(r.right-available)>1)failures.push(`${key}: ${r.left}/${r.right}/${r.width} expected ${available}`)
  }
  if(Math.abs(m.header.width-m.headerExpected)>1||m.header.left<-1||m.header.right>m.main.right+1)failures.push(`header width: ${m.header.width} vs ${m.headerExpected}`)
  return failures
 },{message:'document, available viewport, shell, header, sheet and mobile bottom nav must agree without escaped scroll overflow'}).toEqual([])
 const after=await geometry(page)
 expect([after.rootOverflow,after.bodyOverflow,after.mainOverflow].every(value=>value!=='hidden'&&value!=='clip')).toBe(true)
 return after
}
async function go(page:Page,name:string){
 await nav(page).getByRole('button',{name,exact:true}).click()
 await expect(page.getByRole('heading',{name,exact:true,level:1})).toBeVisible()
 await expect(nav(page).getByRole('button',{name,exact:true})).toHaveAttribute('aria-current','page')
}
type Point={x:number;y:number}
async function realTouch(page:Page,from:Point,to:Point,cancel=false,steps=8){
 const cdp=await page.context().newCDPSession(page)
 try{
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...from,id:0}]})
  for(let i=1;i<=steps;i++){
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from.x+(to.x-from.x)*i/steps,y:from.y+(to.y-from.y)*i/steps,id:0}]})
   if(steps>4)await page.waitForTimeout(16)
  }
  await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
 }finally{await cdp.detach()}
}
async function titleSwipe(page:Page,direction:'left'|'right',cancel=false){
 const points=await page.evaluate(direction=>{
  const header=document.querySelector('main header h1')!.parentElement!.getBoundingClientRect()
  const y=Math.round(header.top+header.height/2)
  const edge=24,width=document.documentElement.clientWidth
  const end=direction==='left'?edge:width-edge
  const choices=Array.from({length:Math.max(0,Math.floor(header.width)-8)},(_,i)=>Math.ceil(header.left)+4+i)
  if(direction==='left')choices.reverse()
  const x=choices.find(x=>{
   const node=document.elementFromPoint(x,y)
   return x>=edge&&x<=width-edge&&Math.abs(x-end)>=90&&Boolean(node&&document.querySelector('main')?.contains(node)&&!node.closest('button,a,input,select,textarea,label,summary,[role="button"],[data-no-swipe],[data-no-swipe-start]'))
  })
  return x===undefined?null:{from:{x,y},to:{x:end,y}}
 },direction)
 expect(points,'noninteractive title touch travel').not.toBeNull()
 await realTouch(page,points!.from,points!.to,cancel,4)
}

test('near-expiry ready-food carousel cannot widen the page, header or bottom bar across mobile sections',async({page,isMobile},info)=>{
 test.setTimeout(120000)
 await page.setViewportSize({width:393,height:800})
 await open(page)
 await seed(page,2)
 await expect(cards(page).nth(1).getByTestId('ready-food-expiry')).toContainText('Срок истекает завтра')
 await page.screenshot({path:info.outputPath('two-batches-393.png')})
 await assertWidth(page,isMobile)
 // More than two urgent cards makes the original overflow larger; the
 // real horizontal rail remains scrollable and its labels accessible.
 await seed(page,3)
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  await expect(cards(page)).toHaveCount(3)
  for(const width of [320,360,393,430])for(const scale of [100,200]){
   await page.setViewportSize({width,height:800})
   await page.locator('html').evaluate((el,scale)=>el.style.fontSize=scale+'%',scale)
   await rail(page).evaluate(el=>el.scrollLeft=0)
   const m=await assertWidth(page,isMobile)
   expect(m.verticalScrollable).toBe(true)
   const railSize=await rail(page).evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}))
   expect(railSize.scroll).toBeGreaterThan(railSize.width)
   await rail(page).evaluate(el=>el.scrollLeft=el.scrollWidth)
   await expect.poll(()=>rail(page).evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
   await assertWidth(page,isMobile)
   await rail(page).evaluate(el=>el.scrollLeft=0)
   if(width===393&&scale===100||width===320&&scale===200)await page.screenshot({path:info.outputPath(theme+'-'+width+'-'+scale+'.png')})
  }
 }
 for(const {width,scale} of [{width:393,scale:100},{width:320,scale:200}]){
  await page.setViewportSize({width,height:800})
  await page.locator('html').evaluate((el,scale)=>el.style.fontSize=scale+'%',scale)
  for(const section of ['Закупки','Рецепты','Продукты','Графики','Рацион']){
   await go(page,section)
   await assertWidth(page,isMobile)
  }
 }
 if(isMobile){
  await page.setViewportSize({width:393,height:800})
  await page.locator('html').evaluate(el=>el.style.fontSize='100%')
  await page.evaluate(()=>scrollTo(0,0))
  await titleSwipe(page,'left',true)
  await expect(nav(page).getByRole('button',{name:'Рацион',exact:true})).toHaveAttribute('aria-current','page')
  await assertWidth(page,true)
  await titleSwipe(page,'left')
  await expect(nav(page).getByRole('button',{name:'Закупки',exact:true})).toHaveAttribute('aria-current','page')
  await assertWidth(page,true)
  await titleSwipe(page,'right')
  await expect(nav(page).getByRole('button',{name:'Рацион',exact:true})).toHaveAttribute('aria-current','page')
  await assertWidth(page,true)
  await rail(page).evaluate(el=>{el.scrollLeft=0;el.scrollIntoView({block:'center'})})
  const box=(await rail(page).boundingBox())!
  const y=Math.max(40,Math.min(720,box.y+32))
  await realTouch(page,{x:box.x+box.width*.78,y},{x:box.x+box.width*.2,y})
  await expect.poll(()=>rail(page).evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
  await expect(nav(page).getByRole('button',{name:'Рацион',exact:true})).toHaveAttribute('aria-current','page')
  await assertWidth(page,true)
 }
 await page.evaluate(()=>scrollTo(0,0))
 const before=await assertWidth(page,isMobile)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'})
 await expect(settings).toBeVisible()
 const locked=await geometry(page)
 expect(locked.locked).toBe(true)
 expect(locked.main).toEqual(before.main);expect(locked.nav).toEqual(before.nav);expect(locked.rootY).toBe(before.rootY)
 await settings.getByRole('button',{name:'Закрыть настройки'}).click()
 await expect(settings).toBeHidden()
 await assertWidth(page,isMobile)
})


test('narrow desktop classic scrollbar gutter stays stable without escaped carousel overflow',async({page,isMobile})=>{
 test.skip(isMobile,'classic desktop scrollbar contract')
 await page.setViewportSize({width:393,height:800})
 await open(page)
 await seed(page,3)
 // Exercise an intentionally wide classic scrollbar without changing the
 // application's scrollbar-gutter rule or hiding horizontal overflow.
 await page.addStyleTag({content:':root::-webkit-scrollbar{width:36px}'})
 const before=await assertWidth(page,false)
 expect(before.verticalScrollable).toBe(true)
 expect(before.root.width).toBeLessThan(before.inner)
 await page.getByRole('button',{name:'Настройки',exact:true}).filter({visible:true}).click()
 const settings=page.getByRole('dialog',{name:'Настройки'})
 await expect(settings).toBeVisible()
 const locked=await geometry(page)
 expect(locked.locked).toBe(true)
 expect(locked.main).toEqual(before.main);expect(locked.nav).toEqual(before.nav)
 await settings.getByRole('button',{name:'Закрыть настройки'}).click()
 await expect(settings).toBeHidden()
 await assertWidth(page,false)
})
