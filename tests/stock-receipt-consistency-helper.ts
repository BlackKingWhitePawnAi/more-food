import {expect,type Locator,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'

const productName='Receipt geometry fixture'
const localeText={
 ru:{nav:'Основная навигация',shopping:'Закупки',add:'Добавить покупку',product:'Товар',createProduct:'Добавить товар',source:'Откуда товар',home:'Запас дома',purchase:'Покупка',quantity:'Количество',date:'Дата',expiry:'Годен до',buyDate:'Дата покупки',homeDate:'Дата добавления',submit:'Подтвердить',buySubmit:'Подтвердить покупку',homeSubmit:'Добавить в запасы',cancel:'Отмена',help:'Откуда товар — пояснение',closeNotice:'Закрыть уведомление',discardTitle:'Закрыть без сохранения?',continue:'Продолжить редактирование'},
 en:{nav:'Main navigation',shopping:'Shopping',add:'Add purchase',product:'Product',createProduct:'Add product',source:'Where did the product come from?',home:'Stock at home',purchase:'Purchase',quantity:'Quantity',date:'Date',expiry:'Expires on',buyDate:'Purchase date',homeDate:'Date added',submit:'Confirm',buySubmit:'Confirm purchase',homeSubmit:'Add to stock',cancel:'Cancel',help:'Where did the product come from? — explanation',closeNotice:'Close notification',discardTitle:'Close without saving?',continue:'Continue editing'},
} as const
type Locale=keyof typeof localeText
type Theme='light'|'dark'
type State={stockLots:Record<string,unknown>[];stockOperations:Record<string,unknown>[];mealPlans:unknown[];cookedBatches:unknown[]}

async function records(page:Page):Promise<State>{
 return page.evaluate(()=>new Promise<State>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{
   const db=req.result,names=['stockLots','stockOperations','mealPlans','cookedBatches'],tx=db.transaction(names,'readonly'),rows=names.map(name=>[name,tx.objectStore(name).getAll()] as const)
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,r])=>[n,r.result])) as State)};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

async function seed(page:Page,locale:Locale,theme:Theme){
 await page.clock.setFixedTime(new Date('2026-12-29T12:30:00Z'))
 await page.emulateMedia({reducedMotion:'reduce'})
 await page.addInitScript(({locale,theme})=>{
  localStorage.setItem('more-food:locale:v1',JSON.stringify({version:1,mode:'manual',locale}))
  localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:theme,start:'20:00',end:'07:00'}))
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:['meal-plan','shopping','recipes','products','analytics','map']}))
 },{locale,theme})
 await page.goto('./');await expect(page.locator('html')).toHaveAttribute('lang',locale)
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('0')
 await expect(page.getByRole('navigation',{name:localeText[locale].nav})).toBeVisible()
 await page.evaluate(name=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction(['ingredients','products'],'readwrite')
   tx.objectStore('ingredients').add({id:'receipt-geometry-ingredient',name:'Receipt geometry ingredient',nameNormalized:'receipt geometry ingredient',aliases:[],baseUnit:'g',source:'manual'})
   tx.objectStore('products').add({id:'receipt-geometry-product',ingredientId:'receipt-geometry-ingredient',name,source:'manual',packageQty:500000,packageUnit:'g',purchaseMode:'packaged',shelfLifeDays:3,updatedAt:'2026-12-01T00:00:00Z'})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),productName)
 await page.reload()
 await expect(page.locator('html')).toHaveAttribute('data-theme',theme)
 // Exercise the wider Linux system fallback in addition to the default font.
 if(theme==='dark'){
  await page.evaluate(()=>document.documentElement.style.setProperty('--font-family-system','DejaVu Sans, sans-serif'))
  await expect.poll(()=>page.locator('html').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('DejaVu Sans')
 }
 const s=localeText[locale]
 await page.getByRole('navigation',{name:s.nav}).getByRole('button',{name:s.shopping,exact:true}).click()
}

const anchors=['source','purchase','home','product','create-product','quantity','date','expiry','submit','cancel']
type Box=[left:number,top:number,width:number,height:number]
type Geometry=Record<string,Box>
async function geometry(dialog:Locator):Promise<Geometry>{
 return dialog.evaluate((el,keys)=>{
  const d=el as HTMLDialogElement;d.scrollTop=0
  const frame=d.getBoundingClientRect(),rect=(node:Element|null):Box=>{
   if(!node)throw new Error('Missing receipt geometry anchor')
   const b=node.getBoundingClientRect()
   return [b.left-frame.left,b.top-frame.top+d.scrollTop,b.width,b.height]
  }
  const frameBox:Box=[frame.left,frame.top,frame.width,frame.height]
  return {
   frame:frameBox,
   header:rect(d.querySelector('header')),
   ...Object.fromEntries(keys.map(key=>[key,rect(d.querySelector('[data-testid="stock-receipt-'+key+'"]'))])),
  }
 },anchors)
}
function checkedBox(geometry:Geometry,key:string):Box{
 const box=geometry[key]
 if(!box||box.length!==4||!box.every(Number.isFinite))throw new Error('Missing or invalid receipt geometry: '+key)
 return box
}
const axes=['left','top','width','height'] as const
function geometryDrift(before:Geometry,after:Geometry,tolerance=1){
 return Object.keys(before).flatMap(anchor=>{
  const old=checkedBox(before,anchor),next=checkedBox(after,anchor)
  return axes.map((axis,index)=>({anchor,axis,delta:next[index]!-old[index]!})).filter(change=>Math.abs(change.delta)>tolerance)
 })
}
async function settleAfterResize(dialog:Locator,width:number,scale:number){
 // Resize/large-text changes are not source switches. Wait for the requested
 // viewport, actual font metrics and consecutive stable frames before taking
 // a baseline. Then compare the two modes with the same strict one-pixel rule.
 await dialog.evaluate(async()=>{await document.fonts.ready})
 await expect.poll(()=>dialog.evaluate(()=>({width:innerWidth,font:parseFloat(getComputedStyle(document.documentElement).fontSize)})),{message:`viewport ${width}px, ${scale}%`}).toEqual({width,font:16*scale/100})
 let last:Geometry|undefined,stable=0
 await expect.poll(async()=>{
  const current=await geometry(dialog)
  stable=last&&geometryDrift(last,current,.05).length===0?stable+1:0
  last=current
  return stable
 },{intervals:[50,50,100],message:`settled baseline ${width}px, ${scale}%`}).toBeGreaterThanOrEqual(2)
}
async function expectSameGeometry(dialog:Locator,baseline:Geometry,phase:string){
 await expect.poll(async()=>geometryDrift(baseline,await geometry(dialog)),{message:phase}).toEqual([])
}
async function assertLayout(dialog:Locator,width:number,scale:number){
 const g=await geometry(dialog)
 const q=checkedBox(g,'quantity'),date=checkedBox(g,'date'),source=checkedBox(g,'source'),submit=checkedBox(g,'submit'),cancel=checkedBox(g,'cancel'),frame=checkedBox(g,'frame')
 for(const key of ['purchase','home','product','create-product','quantity','date','expiry','submit','cancel']){
  const box=checkedBox(g,key)
  expect(box[2],key+' width').toBeGreaterThanOrEqual(48)
  expect(box[3],key+' height').toBeGreaterThanOrEqual(48)
  expect(box[0]+box[2],key+' right edge').toBeLessThanOrEqual(frame[2]+1)
 }
 // The fields must really share aligned outlined borders when in one row.
 // At 320px / 200% typography a single readable column is deliberate.
 const sideBySide=q[0]+q[2]<=date[0]+1
 if(width>=375&&scale===100)expect(sideBySide).toBe(true)
 if(sideBySide){
  expect(Math.abs(q[1]-date[1]),`quantity/date top ${width}px, ${scale}%: ${JSON.stringify({q,date})}`).toBeLessThanOrEqual(1)
  expect(Math.abs(q[3]-date[3]),`quantity/date height ${width}px, ${scale}%: ${JSON.stringify({q,date})}`).toBeLessThanOrEqual(1)
 }else expect(q[1]+q[3]).toBeLessThanOrEqual(date[1]+1)
 expect(source[0]).toBeGreaterThanOrEqual(0)
 expect(Math.abs(submit[2]-cancel[2]),`action widths ${width}px, ${scale}%`).toBeLessThanOrEqual(1)
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 return g
}

export async function receiptConsistency(page:Page,locale:Locale,theme:Theme){
 const s=localeText[locale]
 await seed(page,locale,theme)
 const before=await records(page)
 const add=page.getByRole('button',{name:s.add,exact:true})
 await add.click()
 const dialog=page.getByTestId('shopping.receipt.dialog').and(page.getByRole('dialog',{name:s.add,exact:true}))
 const field=(id:string)=>dialog.getByTestId('stock-receipt-'+id)
 const purchase=field('purchase').and(dialog.getByRole('button',{name:s.purchase,exact:true})),home=field('home').and(dialog.getByRole('button',{name:s.home,exact:true}))
 const qty=field('quantity'),date=field('date'),expiry=field('expiry'),submit=field('submit')
 await expect(field('source')).toHaveAccessibleName(s.source)
 await expect(field('product')).toHaveAccessibleName(s.product)
 await expect(field('create-product')).toHaveAccessibleName(s.createProduct)
 await expect(expiry).toHaveAccessibleName(s.expiry)
 const compare=async(width:number,scale:number)=>{
  await expect(qty).toHaveAccessibleName(s.quantity)
  await expect(date).toHaveAccessibleName(s.buyDate);await expect(submit).toHaveAccessibleName(s.buySubmit)
  await expect(date.locator('..').locator('[data-mf-floating-caption]')).toContainText(s.date)
  await expect(submit).toHaveText(s.submit)
  const capture=await assertLayout(dialog,width,scale)
  await home.click();await expect(home).toHaveAttribute('aria-pressed','true')
  await expect(qty).toHaveAccessibleName(s.quantity)
  await expect(date).toHaveAccessibleName(s.homeDate);await expect(submit).toHaveAccessibleName(s.homeSubmit)
  await expect(date.locator('..').locator('[data-mf-floating-caption]')).toContainText(s.date)
  await expect(submit).toHaveText(s.submit)
  await expectSameGeometry(dialog,capture,`empty home ${locale}/${theme} ${width}px ${scale}%`)
  await assertLayout(dialog,width,scale)
  // The selected view changes immediately, including keyboard selection.
  await home.press('Home');await expect(purchase).toHaveAttribute('aria-pressed','true')
  await expectSameGeometry(dialog,capture,`keyboard purchase ${locale}/${theme} ${width}px ${scale}%`)
 }
 // Check real dialog top/height, header, switch, fields and CTA in both modes,
 // all normal mobile widths and adaptive large-text extremes, not only root overflow.
 for(const [width,scale] of [[320,100],[375,100],[430,100],[320,200],[430,200]] as const){
  await page.setViewportSize({width,height:800})
  await page.evaluate(size=>document.documentElement.style.fontSize=size+'%',scale)
  await settleAfterResize(dialog,width,scale)
  await compare(width,scale)
 }
 await page.setViewportSize({width:375,height:800});await page.evaluate(()=>document.documentElement.style.fontSize='100%')
 await settleAfterResize(dialog,375,100)
 await dialog.getByRole('button',{name:s.help,exact:true}).click()
 await expect(dialog.getByRole('note',{name:s.help})).toBeVisible()
 await page.keyboard.press('Escape');await expect(dialog.getByRole('note',{name:s.help})).not.toBeVisible()
 await expect(dialog).toBeVisible()
 await chooseIngredient(dialog,s.product,productName)
 await expect(qty).toHaveValue('500');await expect(expiry).toHaveValue('2026-12-31')
 const automatic=await assertLayout(dialog,375,100)
 await home.click();await expect(qty).toHaveValue('');await expect(expiry).toHaveValue('')
 await expectSameGeometry(dialog,automatic,`automatic purchase to home ${locale}/${theme} 375px`)
 await assertLayout(dialog,375,100)
 await qty.fill('125');await date.fill('2026-12-28');await expiry.fill('2026-12-30')
 const explicit=await assertLayout(dialog,375,100)
 await purchase.click();await expect(qty).toHaveValue('125');await expect(date).toHaveValue('2026-12-28');await expect(expiry).toHaveValue('2026-12-30')
 await expectSameGeometry(dialog,explicit,`explicit home to purchase ${locale}/${theme} 375px`)
 await assertLayout(dialog,375,100)
 expect(await records(page)).toEqual(before)
 await field('cancel').and(dialog.getByRole('button',{name:s.cancel,exact:true})).click()
 const question=page.getByRole('dialog',{name:s.discardTitle,exact:true})
 await expect(question).toBeVisible()
 await question.getByRole('button',{name:s.continue,exact:true}).click();await expect(question).toHaveCount(0)
 await expect(qty).toHaveValue('125');await expect(expiry).toHaveValue('2026-12-30')
 await qty.fill('0');await submit.click();await expect(qty).toHaveAttribute('aria-invalid','true')
 expect(await records(page)).toEqual(before)
 await qty.fill('125');await expect(qty).not.toHaveAttribute('aria-invalid','true')
 const errorNotice=page.getByRole('button',{name:s.closeNotice}).first();if(await errorNotice.isVisible())await errorNotice.click()
 // Receipt-specific edited display copy applies to the existing native min
 // rejection as well as typed repository errors; no record is committed.
 await expiry.fill('2026-12-27');await submit.click()
 await expect(expiry).toHaveAttribute('aria-invalid','true')
 const expiryError=locale==='ru'?'Срок годности не может быть раньше даты покупки.':"The expiry date can't be before the purchase date."
 const inline=dialog.locator('[data-mf-validation-message]').filter({hasText:expiryError})
 await expect(inline).toBeVisible();await expect(inline).toHaveText(expiryError)
 await expect(dialog.getByRole('alert').filter({hasText:expiryError})).toHaveText(expiryError)
 expect(await records(page)).toEqual(before)
 const homeExpiryError=locale==='ru'?'Срок годности не может быть раньше даты добавления запаса.':"The expiry date can't be before the date stock was added."
 const inlineFor=(copy:string)=>dialog.locator('[data-mf-validation-message]').filter({hasText:copy})
 // The already-invalid field changes context without re-submission, a new
 // notification or a focus move; all manually entered values survive.
 await purchase.focus();await purchase.press('ArrowRight')
 await expect(home).toHaveAttribute('aria-pressed','true');await expect(home).toBeFocused()
 await expect(inlineFor(homeExpiryError)).toHaveText(homeExpiryError)
 await expect(inlineFor(expiryError)).toHaveCount(0)
 await expect(dialog.getByRole('alert').filter({hasText:homeExpiryError})).toHaveCount(0)
 await expect(expiry).toHaveAttribute('aria-invalid','true');await expect(expiry).toHaveValue('2026-12-27');await expect(date).toHaveValue('2026-12-28');await expect(qty).toHaveValue('125')
 await expect(expiry).toHaveAttribute('min','2026-12-28');expect(await records(page)).toEqual(before)
 await home.press('ArrowLeft');await expect(purchase).toBeFocused()
 await expect(inlineFor(expiryError)).toHaveText(expiryError);await expect(inlineFor(homeExpiryError)).toHaveCount(0)
 // A changed dependent minimum clears an existing now-valid mark, but
 // never proactively marks a pristine field when it becomes invalid again.
 await date.fill('2026-12-27');await expect(expiry).not.toHaveAttribute('aria-invalid','true');await expect(inlineFor(expiryError)).toHaveCount(0)
 await date.fill('2026-12-28');await expect(expiry).not.toHaveAttribute('aria-invalid','true')
 await expiry.fill('2026-12-31')
 if(await errorNotice.isVisible())await errorNotice.click()
 // Also exercise the other marked field: the upper date limit stays
 // the same, while its existing wording follows the selected source.
 await date.fill('2026-12-30');await submit.click();await expect(date).toHaveAttribute('aria-invalid','true')
 const purchaseDateError=locale==='ru'?'Укажите сегодняшнюю или прошедшую дату покупки.':'Use today or a past purchase date.'
 const homeDateError=locale==='ru'?'Укажите сегодняшнюю или прошедшую дату добавления запаса.':'Use today or a past date for adding stock.'
 await expect(inlineFor(purchaseDateError)).toHaveText(purchaseDateError)
 await expect(dialog.getByRole('alert').filter({hasText:purchaseDateError})).toHaveText(purchaseDateError)
 await purchase.focus();await purchase.press('ArrowRight')
 await expect(home).toBeFocused();await expect(inlineFor(homeDateError)).toHaveText(homeDateError);await expect(inlineFor(purchaseDateError)).toHaveCount(0)
 await expect(dialog.getByRole('alert').filter({hasText:homeDateError})).toHaveCount(0)
 await expect(date).toHaveValue('2026-12-30');await expect(date).toHaveAttribute('max','2026-12-29');await expect(expiry).toHaveValue('2026-12-31');await expect(qty).toHaveValue('125')
 expect(await records(page)).toEqual(before)
 await home.press('ArrowLeft');await expect(purchase).toBeFocused();await expect(inlineFor(purchaseDateError)).toHaveText(purchaseDateError)
 await date.fill('2026-12-28');await expect(date).not.toHaveAttribute('aria-invalid','true')
 await expiry.fill('2026-12-30');await expect(expiry).not.toHaveAttribute('aria-invalid','true')
 if(await errorNotice.isVisible())await errorNotice.click()
 await submit.click();await expect(dialog).toHaveCount(0)
 const bought=await records(page)
 expect(bought.stockLots).toHaveLength(before.stockLots.length+1)
 expect(bought.stockOperations).toHaveLength(before.stockOperations.length+1)
 expect(bought.stockLots).toContainEqual(expect.objectContaining({productId:'receipt-geometry-product',initialQty:125000,purchasedOn:'2026-12-28',expiresOn:'2026-12-30'}))
 expect(bought.stockOperations).toContainEqual(expect.objectContaining({intent:expect.stringContaining('"purchase","receipt-geometry-product",125000')}))
 const notice=page.getByRole('button',{name:s.closeNotice}).first();if(await notice.isVisible())await notice.click()
 await add.click();await home.click();await chooseIngredient(dialog,s.product,productName)
 await expect(qty).toHaveValue('');await expect(expiry).toHaveValue('')
 await qty.fill('200');await submit.click();await expect(dialog).toHaveCount(0)
 const stocked=await records(page)
 expect(stocked.stockLots).toHaveLength(before.stockLots.length+2)
 expect(stocked.stockOperations).toHaveLength(before.stockOperations.length+2)
 expect(stocked.stockOperations).toContainEqual(expect.objectContaining({intent:expect.stringContaining('"existing-stock","receipt-geometry-product",200000')}))
 expect(stocked.stockLots).toContainEqual(expect.objectContaining({productId:'receipt-geometry-product',initialQty:200000}))
 expect(stocked.mealPlans).toEqual(before.mealPlans);expect(stocked.cookedBatches).toEqual(before.cookedBatches)
}
