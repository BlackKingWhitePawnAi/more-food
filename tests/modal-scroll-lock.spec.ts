import {catalogueCreateTrigger,openCatalogueCreate} from './catalogue-header-helper'
import {ingredientAction,ingredientMenuTrigger} from './ingredient-menu-helper'
import {expect,test,type Locator,type Page} from '@playwright/test'

const background = (page:Page)=>page.evaluate(()=>({
  y:window.scrollY,width:document.documentElement.clientWidth,
  locked:getComputedStyle(document.documentElement).overflowY==='hidden',
}))
const inner=(dialog:Locator)=>dialog.evaluate(el=>({y:el.scrollTop,max:el.scrollHeight-el.clientHeight}))

// Exercise actual compositor scrolling, not scrollTop writes or synthetic wheel
// listeners. Touch is sent through CDP so the mobile browser owns the gesture.
async function scroll(page:Page,target:Locator,direction:1|-1,mobile:boolean){
  const r=await target.boundingBox()
  if(!r)throw new Error('Scroll target not visible')
  const viewport=page.viewportSize()!
  const top=Math.max(0,r.y),bottom=Math.min(viewport.height,r.y+r.height)
  const x=Math.round(r.x+r.width/2),height=Math.min(bottom-top,400)
  const mid=Math.round((top+bottom)/2)
  const distance=Math.max(20,Math.floor(height/2-6))
  if(!mobile){await page.mouse.move(x,mid);await page.mouse.wheel(0,direction*600)}
  else{
    const cdp=await page.context().newCDPSession(page)
    const start=mid+direction*distance
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:start,id:0}]})
    for(let i=1;i<=8;i++){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:start-direction*distance*2*i/8,id:0}]})
      await page.waitForTimeout(20)
    }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await cdp.detach()
  }
  // Allow asynchronous scrolling/fling to settle before checking background.
  await page.waitForTimeout(400)
  let last=await page.evaluate(()=>window.scrollY),stable=0
  for(let i=0;i<20&&stable<3;i++){
    await page.waitForTimeout(100)
    const next=await page.evaluate(()=>window.scrollY)
    stable=next===last?stable+1:0;last=next
  }
}

test('modal scroll stays inside the active dialog, nested modal and popover; minimizing unlocks the page',async({page,isMobile})=>{
  await page.setViewportSize(isMobile?{width:320,height:720}:{width:1000,height:650})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await expect(page.getByRole('list',{name:'Ингредиенты',exact:true})).toBeVisible()
  await expect(page.getByTestId('page-onboarding')).toBeVisible()
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  // Opening the create form from an already-scrolled long catalogue proves
  // background position and desktop scrollbar width are retained.
  const trigger=catalogueCreateTrigger(page)
  await trigger.scrollIntoViewIfNeeded()
  await trigger.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-60))
  await expect.poll(async()=>(await background(page)).y).toBeGreaterThan(0)
  const before=await background(page)
  await openCatalogueCreate(page,'product')
  const parent=page.getByRole('dialog',{name:'Новый товар',exact:true})
  await expect(parent).toBeVisible()
  await expect(page.getByTestId('page-onboarding')).toHaveCount(0)
  await expect(page.getByTestId('dismissed-tour-space')).toHaveAttribute('aria-hidden','true')
  await expect.poll(()=>background(page)).toEqual({...before,locked:true})
  expect((await inner(parent)).max).toBeGreaterThan(0)
  await scroll(page,parent,-1,isMobile)
  expect((await inner(parent)).y).toBe(0)
  expect(await background(page)).toEqual({...before,locked:true})
  await scroll(page,parent,1,isMobile)
  await expect.poll(async()=>(await inner(parent)).y).toBeGreaterThan(0)
  expect(await background(page)).toEqual({...before,locked:true})
  await parent.evaluate(el=>el.scrollTop=el.scrollHeight)
  await scroll(page,parent,1,isMobile)
  expect(await background(page)).toEqual({...before,locked:true})
  const ingredient=parent.getByRole('combobox',{name:'Ингредиент',exact:true})
  await ingredient.click()
  const list=parent.getByRole('listbox')
  await expect(list).toBeVisible()
  const listBefore=await list.evaluate(el=>({y:el.scrollTop,max:el.scrollHeight-el.clientHeight}))
  expect(listBefore.max).toBeGreaterThan(0)
  await scroll(page,list,1,isMobile)
  await expect.poll(()=>list.evaluate(el=>el.scrollTop)).toBeGreaterThan(listBefore.y)
  expect(await background(page)).toEqual({...before,locked:true})
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await parent.getByRole('button',{name:'Создать ингредиент',exact:true}).click()
  const child=page.getByRole('dialog',{name:'Новый ингредиент',exact:true})
  await expect(child).toBeVisible()
  await scroll(page,child,1,isMobile)
  expect(await background(page)).toEqual({...before,locked:true})
  await child.getByRole('button',{name:'Отмена',exact:true}).click()
  await expect(child).toHaveCount(0)
  expect(await background(page)).toEqual({...before,locked:true})
  await parent.getByRole('button',{name:'Свернуть',exact:true}).click()
  await expect(parent).toBeHidden()
  await expect.poll(()=>background(page)).toEqual(before)
  const main=page.getByRole('main')
  await scroll(page,main,1,isMobile)
  await expect.poll(async()=>(await background(page)).y).toBeGreaterThan(before.y)
  const minimized=await background(page)
  // Closing a resumed operation must not move the visible catalogue card.
  // The FAB already advertises pending operations; no transient in-flow
  // guidance above the list may shift the background when a dialog closes.
  const anchor=await page.locator('main li').evaluateAll(items=>items.findIndex(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.top<innerHeight}))
  expect(anchor).toBeGreaterThanOrEqual(0)
  const anchorCard=page.locator('main li').nth(anchor)
  const anchorTop=await anchorCard.evaluate(el=>el.getBoundingClientRect().top)
  await page.getByRole('button',{name:'Незавершённые операции: 1'}).click()
  await page.getByRole('region',{name:'Незавершённые операции'}).getByRole('button',{name:'Продолжить'}).click()
  await expect(parent).toBeVisible()
  await expect.poll(()=>background(page)).toEqual({...minimized,locked:true})
  await parent.getByRole('button',{name:'Отмена',exact:true}).click()
  await expect(parent).toHaveCount(0)
  await expect.poll(async()=>{const {locked,width}=await background(page);return {locked,width}}).toEqual({locked:false,width:minimized.width})
  await expect.poll(async()=>Math.abs(await anchorCard.evaluate(el=>el.getBoundingClientRect().top)-anchorTop)).toBeLessThanOrEqual(2)
  // Retiring the scrolled-away guide leaves no permanent gap: a deliberate
  // return to the top releases its inert layout slot after all dialogs close.
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
  await expect(page.getByTestId('dismissed-tour-space')).toHaveCount(0)
  await expect.poll(()=>background(page)).toEqual({y:0,width:before.width,locked:false})
})

test('scanner, settings and short delete dialog all suppress page scroll; cancel restores it',async({page,isMobile})=>{
  await page.setViewportSize(isMobile?{width:320,height:720}:{width:1000,height:650})
  await page.goto('./')
  await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Продукты',exact:true}).click()
  await expect(page.getByRole('list',{name:'Ингредиенты',exact:true})).toBeVisible()
  await expect(page.getByTestId('page-onboarding')).toBeVisible()
  if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
  const deleteCard=page.getByRole('listitem').filter({has:page.getByRole('button',{name:/^Действия ингредиента /})}).nth(7)
  const deleteTrigger=ingredientMenuTrigger(deleteCard)
  await deleteTrigger.scrollIntoViewIfNeeded()
  const before=await background(page)
  expect(before.y).toBeGreaterThan(0)
  await ingredientAction(deleteCard,'Удалить')
  const confirm=page.getByRole('dialog',{name:'Удаление записи',exact:true})
  await expect(confirm).toBeVisible()
  expect((await inner(confirm)).max).toBeLessThanOrEqual(1)
  for(const direction of [1,-1] as const){
    await scroll(page,confirm,direction,isMobile)
    expect(await background(page)).toEqual({...before,locked:true})
  }
  await confirm.getByRole('button',{name:'Отмена'}).click()
  await expect.poll(()=>background(page)).toEqual(before)
  const scannerTrigger=page.getByRole('button',{name:'Сканировать товар',exact:true})
  await scannerTrigger.scrollIntoViewIfNeeded()
  const scannerBefore=await background(page)
  await scannerTrigger.click()
  const scanner=page.getByRole('dialog',{name:'Сканировать товар',exact:true})
  await expect(scanner).toBeVisible()
  await scroll(page,scanner,1,isMobile)
  expect(await background(page)).toEqual({...scannerBefore,locked:true})
  await page.keyboard.press('Escape')
  await expect(scanner).toHaveCount(0)
  await expect.poll(()=>background(page)).toEqual(scannerBefore)
  const settingTrigger=page.getByRole('button',{name:'Настройки',exact:true})
  await settingTrigger.scrollIntoViewIfNeeded()
  const settingsBefore=await background(page)
  await settingTrigger.click()
  const settings=page.getByRole('dialog',{name:'Настройки',exact:true})
  await expect(settings).toBeVisible()
  await scroll(page,settings,1,isMobile)
  expect(await background(page)).toEqual({...settingsBefore,locked:true})
  await settings.getByRole('button',{name:'Готово'}).click()
  await expect(settings).toBeHidden()
  await expect.poll(()=>background(page)).toEqual(settingsBefore)
})
