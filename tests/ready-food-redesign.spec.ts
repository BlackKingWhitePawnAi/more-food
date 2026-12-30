import {expect,test,type Page} from '@playwright/test'

test.use({timezoneId:'Asia/Yekaterinburg'})

function records(page:Page){
 return page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['cookedBatches','mealPlans','stockLots','stockOperations'],'readonly')
   const reads=['cookedBatches','mealPlans','stockLots','stockOperations'].map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(reads.map(read=>read.result))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

test('ready food redesign uses quiet surfaces and one compact bottom control row with accessible urgent expiry',async({page,isMobile},info)=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
 await page.addInitScript(()=>localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]})))
 await page.goto('./')
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('cookedBatches','readwrite'),table=tx.objectStore('cookedBatches')
   const complete={known:25,status:'complete',knownItems:1,missingItems:0,estimated:false}
   for(const row of [
    {id:'near-expiry',title:'Бутерброд с рыбой',expiresOn:'2026-12-30',portion:2},
    {id:'normal-expiry',title:'Индейка с очень длинным названием',expiresOn:'2026-12-31',portion:2.5},
    {id:'unknown-expiry',title:'Гречка',portion:.5},
    {id:'expired',title:'Просроченное блюдо',expiresOn:'2026-12-28',portion:1},
   ]){
    const {id,title,expiresOn,portion}=row
    table.add({id,recipeId:id,sharedFrom:'redesign-test',snapshot:{title,servings:1,items:[],perServing:{kcal:complete,proteinG:complete,fatG:complete,carbsG:complete}},producedServings:portion,remainingServings:portion,cookedDate:'2026-12-27',...(expiresOn?{expiresOn}:{})})
   }
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
 const before=await records(page)
 const shelf=page.getByRole('region',{name:'Готовая еда'})
 const rail=shelf.getByRole('region',{name:'Готовые блюда'}),cards=rail.getByTestId('ready-food-card')
 for(const theme of ['light','dark']){
  await page.evaluate(theme=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'})),theme)
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
  await expect(cards).toHaveCount(3)
  await expect(cards.nth(0).getByTestId('ready-food-available')).toHaveText('2 порции')
  await expect(cards.nth(1).getByTestId('ready-food-available')).toHaveText('2,5 порции')
  await expect(cards.nth(2).getByTestId('ready-food-available')).toHaveText('0,5 порции')
  await expect(cards.nth(0).getByTestId('ready-food-expiry')).toContainText('До 30 дек.')
  await expect(cards.nth(0).getByTestId('ready-food-expiry')).toHaveAttribute('data-expiry-soon','true')
  await expect(cards.nth(0).getByTestId('ready-food-expiry')).toContainText('Срок истекает завтра')
  await expect(cards.nth(1).getByTestId('ready-food-expiry')).toHaveText('До 31 дек.')
  await expect(cards.nth(1).getByTestId('ready-food-expiry')).toHaveAttribute('data-expiry-soon','false')
  await expect(cards.nth(2).getByTestId('ready-food-expiry')).toHaveCount(0)
  await expect(cards.nth(2).getByTestId('ready-food-unknown-expiry')).toHaveText('Срок не указан')
  await expect(cards.nth(2).getByRole('button',{name:'Поделиться готовой партией'})).toBeDisabled()
  await expect(cards.nth(2).getByTestId('ready-food-portions')).toHaveText('0,5')
  await expect(cards.filter({hasText:'Просроченное блюдо'})).toHaveCount(0)
  const palette=await cards.evaluateAll(elements=>{
   const rgb=(s:string)=>s.match(/[\d.]+/g)!.slice(0,3).map(Number)
   const luminance=(s:string)=>rgb(s).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i]!,0)
   const contrast=(a:string,b:string)=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
   return elements.map(el=>{
    const style=getComputedStyle(el),available=el.querySelector('[data-testid="ready-food-available"]')!,expiry=el.querySelector('[data-testid*="expiry"]')!,eat=el.querySelector('[data-testid="ready-food-eat"]')!,bg=style.backgroundColor
    return {bg,border:style.borderTopWidth,shadow:style.boxShadow,countBg:getComputedStyle(available).backgroundColor,expiryColor:getComputedStyle(expiry).color,expiryWeight:getComputedStyle(expiry).fontWeight,clock:expiry.querySelector('svg')!==null,
     countContrast:contrast(getComputedStyle(available).color,bg),expiryContrast:contrast(getComputedStyle(expiry).color,bg),eatContrast:contrast(getComputedStyle(eat).color,getComputedStyle(eat,'::before').backgroundColor)}
   })
  })
  expect(palette.every(p=>p.bg===palette[0]!.bg&&p.border==='1px'&&p.shadow==='none'&&p.countBg==='rgba(0, 0, 0, 0)'&&p.clock)).toBe(true)
  expect(palette[0]!.expiryColor).not.toBe(palette[1]!.expiryColor)
  expect(Number(palette[0]!.expiryWeight)).toBeGreaterThan(Number(palette[1]!.expiryWeight))
  expect(palette[2]!.expiryColor).toBe(palette[1]!.expiryColor)
  for(const p of palette){expect(p.countContrast).toBeGreaterThanOrEqual(4.5);expect(p.expiryContrast).toBeGreaterThanOrEqual(4.5);expect(p.eatContrast).toBeGreaterThanOrEqual(4.5)}
  for(const width of isMobile?[430,393,360,320]:[1280,430,393,360,320])for(const scale of [100,200]){
   await page.setViewportSize({width,height:820})
   await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale+'%'},scale)
   await rail.evaluate(el=>{el.scrollLeft=0;el.scrollIntoView({block:'center'})})
   const metrics=await cards.evaluateAll(elements=>elements.map(el=>{
    const r=(node:Element)=>{const {top,bottom,left,right,height,width}=node.getBoundingClientRect();return{top,bottom,left,right,height,width}}
    const eat=el.querySelector('[data-testid="ready-food-eat"]')!,label=eat.querySelector('span>span')!,node=label.firstChild!
    const range=document.createRange();range.setStart(node,0);range.setEnd(node,1);const first=range.getBoundingClientRect();range.setStart(node,node.textContent!.length-1);range.setEnd(node,node.textContent!.length);const last=range.getBoundingClientRect()
    return {singleLine:Math.abs(first.top-last.top)<1,card:r(el),title:r(el.querySelector('h3')!),share:r(el.querySelector('button[aria-label="Поделиться готовой партией"]')!),count:r(el.querySelector('[data-testid="ready-food-available"]')!),expiry:r(el.querySelector('[data-testid*="expiry"]')!),
     minus:r(el.querySelector('button[aria-label="Меньше порций"]')!),value:r(el.querySelector('[data-testid="ready-food-portions"]')!),plus:r(el.querySelector('button[aria-label="Больше порций"]')!),eat:r(el.querySelector('[data-testid="ready-food-eat"]')!),fits:el.scrollWidth<=el.clientWidth+1}
   }))
   for(const m of metrics){
    expect(m.fits).toBe(true)
    expect(m.title.right).toBeLessThanOrEqual(m.share.left+1)
    expect(m.count.top).toBeGreaterThanOrEqual(m.title.bottom)
    expect(m.expiry.top).toBeGreaterThanOrEqual(m.count.bottom)
    expect(m.card.bottom).toBeCloseTo(metrics[0]!.card.bottom,0)
    expect(m.eat.bottom).toBeCloseTo(metrics[0]!.eat.bottom,0)
    expect(m.minus.top).toBeCloseTo(metrics[0]!.minus.top,0)
    for(const key of ['minus','plus','eat','share'] as const){expect(m[key].height).toBeGreaterThanOrEqual(48);expect(m[key].width).toBeGreaterThanOrEqual(48)}
    if(width>=360&&scale===100){
     expect(m.singleLine).toBe(true)
     expect(m.eat.height).toBeCloseTo(m.minus.height,0)
     expect(m.minus.right).toBeLessThanOrEqual(m.value.left+1)
     expect(m.value.right).toBeLessThanOrEqual(m.plus.left+1)
     expect(m.plus.right).toBeLessThan(m.eat.left)
     expect((m.minus.top+m.minus.bottom)/2).toBeCloseTo((m.eat.top+m.eat.bottom)/2,0)
    }else expect(m.plus.right<=m.eat.left+1||m.plus.bottom<=m.eat.top+1).toBe(true)
   }
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
   if(width<=393){
    const viewport=await rail.boundingBox()
    expect(metrics[1]!.card.left).toBeLessThan(viewport!.x+viewport!.width)
    expect(metrics[1]!.card.right).toBeGreaterThan(viewport!.x+viewport!.width)
    await shelf.screenshot({path:info.outputPath(theme+'-'+width+'-'+scale+'.png')})
    await rail.evaluate(el=>{el.scrollLeft=el.scrollWidth})
    await expect.poll(()=>rail.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0)
   }
  }
  await page.locator('html').evaluate(el=>{el.style.fontSize=''})
  const fractional=cards.nth(1)
  await fractional.getByRole('button',{name:'Больше порций'}).click()
  await fractional.getByRole('button',{name:'Больше порций'}).click()
  await expect(fractional.getByTestId('ready-food-portions')).toHaveText('2,5')
  await fractional.getByRole('button',{name:'Поделиться готовой партией'}).click()
  await expect(page.getByText('Для QR выберите целое количество порций.',{exact:true}).first()).toBeVisible()
  await expect(page.getByRole('dialog',{name:'Поделиться через QR'})).toHaveCount(0)
  expect(await records(page)).toEqual(before)
 }
})
