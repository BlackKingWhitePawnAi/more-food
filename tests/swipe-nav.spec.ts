import {openTextImport,importShell} from './recipe-import-helper'
import {openNewRecipe} from './recipe-header-helper'
import {discardChangedDraft} from './question-helper'
import { expect, test, type Page } from '@playwright/test'
import { chooseIngredient, chooseRecipe } from './search-select-helper'

type Point={x:number;y:number;id?:number}
async function touchSwipe(page:Page, start:Point, end:Point, mode:'normal'|'multitouch'|'cancel'|'vertical-first'='normal'){
  const cdp=await page.context().newCDPSession(page)
  try{
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:0}]})
    if(mode==='multitouch'){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...start,id:0},{x:start.x-12,y:start.y+20,id:1}]})
    }
    if(mode==='vertical-first'){
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x,y:start.y+85,id:0}]})
    }
    for(const fraction of [.25,.5,.75,1]){
      const point={x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction,id:0}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:mode==='multitouch'?[point,{x:point.x-12,y:point.y+20,id:1}]:[point]})
    }
    await cdp.send('Input.dispatchTouchEvent',{type:mode==='cancel'?'touchCancel':'touchEnd',touchPoints:[]})
  } finally {await cdp.detach()}
}
const nav=(page:Page)=>page.getByRole('navigation',{name:'Основная навигация'})
const screen=(page:Page)=>page.locator('[data-section-motion]')
async function expectSection(page:Page,name:string){
  await expect(nav(page).getByRole('button',{name,exact:true})).toHaveAttribute('aria-current','page')
  await expect(page.getByRole('heading',{name,exact:true,level:1})).toBeVisible()
}
// The compact header now puts icon actions on the title row. Start swipes
// on the real, noninteractive title area, not a fixed pixel that may hit an
// action or toast. Keep ample travel in either direction and verify the
// hit target before testing that a draft blocks otherwise valid navigation.
async function swipePoints(page:Page,direction:'left'|'right'){
  const points=await page.evaluate(dir=>{
    const main=document.querySelector('main')!
    const heading=main.querySelector('h1')!
    const rect=heading.parentElement!.getBoundingClientRect()
    const y=Math.round(rect.top+rect.height/2),width=document.documentElement.clientWidth
    const endX=dir==='left'?24:width-24
    const interactive='button,a,input,select,textarea,label,summary,[contenteditable],[role=button],[role=link],[role=combobox],[role=listbox],[role=option],[role=slider],[role=gridcell],video,audio,[data-no-swipe]'
    const candidates=Array.from({length:Math.max(0,Math.floor(rect.width)-8)},(_,i)=>Math.ceil(rect.left)+4+i)
    if(dir==='left')candidates.reverse()
    const dialog=Boolean(document.querySelector('dialog[open],[role=dialog][aria-modal=true]'))
    const x=candidates.find(candidate=>{
      if(candidate<24||candidate>width-24||(dir==='left'?candidate-endX:endX-candidate)<90)return false
      if(dialog)return true // modal overlay is deliberately hit in modal-guard tests
      const target=document.elementFromPoint(candidate,y)
      return Boolean(target&&main.contains(target)&&!target.closest(interactive))
    })
    return x===undefined?null:{start:{x,y},end:{x:endX,y}}
  },direction)
  expect(points,'A noninteractive title-area gesture with >=90px horizontal travel must exist').not.toBeNull()
  return points!
}
async function swipe(page:Page,direction:'left'|'right',mode:'normal'|'multitouch'|'cancel'|'vertical-first'='normal'){
  const points=await swipePoints(page,direction)
  await touchSwipe(page,points.start,points.end,mode)
}

test('touch gestures navigate in order both ways, animate actual changes and never wrap',async({page,isMobile})=>{
  test.skip(!isMobile)
  await page.setViewportSize({width:393,height:800})
  await page.goto('./')
  await expect(screen(page)).toBeVisible()
  await expectSection(page,'Рацион')
  await expect(screen(page)).toHaveAttribute('data-section-motion','none')
  await swipe(page,'right')
  await expectSection(page,'Рацион')
  for(const name of ['Закупки','Рецепты','Продукты','Графики']){
    await swipe(page,'left')
    await expectSection(page,name)
    await expect(screen(page)).toHaveAttribute('data-section-motion','forward')
    expect(await screen(page).evaluate(el=>getComputedStyle(el).animationDuration)).toBe('0.18s')
    await expect(page.locator('main')).toBeFocused()
  }
  await swipe(page,'left')
  await expectSection(page,'Графики')
  for(const name of ['Продукты','Рецепты','Закупки','Рацион']){
    await swipe(page,'right')
    await expectSection(page,name)
    await expect(screen(page)).toHaveAttribute('data-section-motion','backward')
  }
  await nav(page).getByRole('button',{name:'Рецепты'}).click()
  await expectSection(page,'Рецепты')
  await expect(nav(page).getByRole('button',{name:'Рецепты'})).toBeFocused()
})

test('vertical, multitouch, cancel, system edge and interactive starts never navigate',async({page,isMobile})=>{
  test.skip(!isMobile)
  await page.setViewportSize({width:393,height:800})
  await page.goto('./')
  await expect(screen(page)).toBeVisible()
  await touchSwipe(page,{x:150,y:550},{x:145,y:180})
  await expectSection(page,'Рацион')
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBeGreaterThan(0)
  await page.evaluate(()=>window.scrollTo(0,0))
  for(const mode of ['multitouch','cancel','vertical-first'] as const){
    await swipe(page,'left',mode)
    await expectSection(page,'Рацион')
    await page.evaluate(()=>window.scrollTo(0,0))
  }
  const edge=await page.evaluate(()=>{
    const width=document.documentElement.clientWidth
    const main=document.querySelector('main')!
    const header=main.querySelector('header')!.getBoundingClientRect()
    const x=width-8
    const ys=[Math.round(header.top+header.height/2),Math.round(header.top-2),Math.round(header.bottom+2)]
    const y=ys.find(y=>{
      const target=document.elementFromPoint(x,y)
      return target&&main.contains(target)&&!target.closest('button,a,input,select,textarea,label,summary,[role=button],[role=link],[data-no-swipe]')
    })
    return y===undefined?null:{x,y}
  })
  expect(edge,'the protected browser-edge gesture starts on passive content').not.toBeNull()
  await touchSwipe(page,edge!,{x:100,y:edge!.y})
  await expectSection(page,'Рацион')
  // The new header actions are not swipe surfaces.
  const settingsAction=await page.getByRole('button',{name:'Настройки',exact:true}).boundingBox()
  expect(settingsAction).not.toBeNull()
  const settingsPoint={x:settingsAction!.x+settingsAction!.width/2,y:settingsAction!.y+settingsAction!.height/2}
  await touchSwipe(page,settingsPoint,{x:24,y:settingsPoint.y})
  await expectSection(page,'Рацион')
  await expect(page.getByRole('dialog',{name:'Настройки'})).toHaveCount(0)
  const day=page.getByLabel('Выбранная дата')
  await day.scrollIntoViewIfNeeded()
  const dayBox=await day.boundingBox()
  const dayX=dayBox!.x+dayBox!.width/2
  await touchSwipe(page,{x:dayX,y:dayBox!.y+dayBox!.height/2},{x:dayX>190?24:365,y:dayBox!.y+dayBox!.height/2})
  await expectSection(page,'Рацион')
  await page.evaluate(()=>window.scrollTo(0,0))
  const cook=await page.getByRole('button',{name:'Запланировать приготовление'}).boundingBox()
  await touchSwipe(page,{x:cook!.x+cook!.width/2,y:cook!.y+cook!.height/2},{x:24,y:cook!.y+cook!.height/2})
  await expectSection(page,'Рацион')
  await expect(page.getByRole('heading',{name:'Приготовить блюдо'})).toHaveCount(0)
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
  await swipe(page,'left')
  await expectSection(page,'Рацион')
  await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
  await page.keyboard.press('Escape')
  await swipe(page,'left')
  await expectSection(page,'Закупки')
})

test('swipe cannot discard meal, recipe/import or OCR dialog drafts',async({page,isMobile})=>{
  test.skip(!isMobile)
  await page.setViewportSize({width:393,height:800})
  await page.goto('./')
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  await page.getByLabel('Сколько порций приготовить').fill('3')
  await page.getByRole('heading',{name:'Приготовить блюдо'}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Рацион')
  await expect(page.getByLabel('Сколько порций приготовить')).toHaveValue('3')
  await page.getByRole('button',{name:'Закрыть форму приготовления'}).click();await discardChangedDraft(page)
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Закупки')
  await swipe(page,'left')
  await expectSection(page,'Рецепты')
  const importReview=await openTextImport(page)
  const text=importReview.getByLabel('Текст рецепта')
  await text.fill('Черновик супа')
  await importReview.getByRole('heading',{name:'Вставьте рецепт'}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Рецепты')
  await expect(text).toHaveValue('Черновик супа')
  await importShell(page).getByRole('button',{name:'Закрыть импорт рецепта'}).click();await discardChangedDraft(page)
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Продукты')
  await page.getByRole('button',{name:'Распознать этикетку по фото',exact:true}).click()
  await page.getByLabel('Текст лицевой стороны').fill('Черновик упаковки')
  const ocrDialog=page.getByRole('dialog',{name:'Распознавание этикетки'})
  await ocrDialog.getByRole('heading',{name:'Распознавание этикетки',level:2,exact:true}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'right')
  await expectSection(page,'Продукты')
  await expect(ocrDialog).toBeVisible()
  await expect(ocrDialog.getByLabel('Текст лицевой стороны')).toHaveValue('Черновик упаковки')
})

test('no horizontal overflow or animation in reduced motion at 320px and 200% text',async({page,isMobile})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await page.locator('html').evaluate(el=>el.style.fontSize='200%')
  for(const name of ['Закупки','Рецепты','Продукты','Рацион']){
    await nav(page).getByRole('button',{name,exact:true}).click()
    await expectSection(page,name)
    expect(await screen(page).evaluate(el=>getComputedStyle(el).animationName)).toBe('none')
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
  }
  if(!isMobile){
    await page.mouse.move(260,25);await page.mouse.down();await page.mouse.move(40,25,{steps:5});await page.mouse.up()
    await expectSection(page,'Рацион')
  }
})

test('unsaved expiry date blocks swipes even outside the active day; clearing it enables navigation',async({page,isMobile})=>{
  test.skip(!isMobile)
  await page.setViewportSize({width:393,height:800})
  await page.goto('./')
  await nav(page).getByRole('button',{name:'Рецепты'}).click()
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Проверка срока')
  await page.getByLabel('Порции').fill('2')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая','гречка')
  await page.getByLabel('Количество 1').fill('100')
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:'Проверка срока'})).toBeVisible()
  // Setup success notices are interactive at their dismiss button. Ensure
  // neither the blocked nor the allowed gesture starts on that button.
  const dismissNotice=async(message:string)=>{
    await expect(page.locator('[data-notification-host]').getByText(message,{exact:true})).toBeVisible()
    await page.getByRole('button',{name:'Закрыть уведомление'}).click()
    await expect(page.locator('[data-notification-host]:not([hidden])')).toHaveCount(0)
  }
  await dismissNotice('Рецепт «Проверка срока» сохранён.')
  await nav(page).getByRole('button',{name:'Рацион'}).click()
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  const trigger=page.getByRole('combobox',{name:'Рецепт',exact:true})
  await trigger.click()
  const search=page.getByRole('combobox',{name:'Рецепт'})
  await search.fill('срок')
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Рацион')
  const cooking=page.getByRole('dialog',{name:'Приготовить блюдо'})
  await expect(cooking).toBeVisible()
  // Outside pointerdown may already dismiss search; Escape on a closed
  // combobox would instead close the actual native dialog.
  if(await search.getAttribute('aria-expanded')==='true')await search.press('Escape')
  await expect(cooking).toBeVisible()
  await chooseRecipe(cooking,'Рецепт','Проверка срока')
  await page.getByLabel('Сколько порций приготовить').fill('2')
  await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0)
  await page.getByRole('button',{name:'Добавить приготовление'}).click()
  const expiry=page.getByLabel(/Годен до для Проверка срока/)
  await expect(expiry).toBeVisible()
  await dismissNotice('Приготовление добавлено в календарь.')
  const calendar=page.getByRole('region',{name:'Календарь рациона'})
  const today=await page.getByLabel('Выбранная дата').inputValue()
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10)
  await expiry.fill(tomorrow)
  await expect(calendar).toHaveAttribute('data-no-swipe','true')
  await page.getByLabel('Выбранная дата').fill(tomorrow)
  await page.getByRole('heading',{name:'Рацион',exact:true}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Рацион')
  await expect(calendar).toHaveAttribute('data-no-swipe','true')
  await page.getByLabel('Выбранная дата').fill(today)
  await expect(expiry).toHaveValue(tomorrow)
  await expiry.fill('')
  await expect(calendar).not.toHaveAttribute('data-no-swipe','true')
  await expect(calendar).toHaveAttribute('aria-busy','false')
  await page.getByRole('heading',{name:'Рацион',exact:true}).click()
  await page.evaluate(()=>window.scrollTo(0,0))
  await swipe(page,'left')
  await expectSection(page,'Закупки')
})

test('animated transition remains inside viewport at 320px and enlarged text',async({page,isMobile})=>{
  test.skip(!isMobile)
  await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  await expect(screen(page)).toBeVisible()
  await page.locator('html').evaluate(el=>el.style.fontSize='200%')
  await page.evaluate(()=>{
    // Coaching and other UI elements may animate too. Consume only the
    // actual section transition event, not whichever animation starts first.
    const onTransition=(event:AnimationEvent)=>{
      if(!(event.target instanceof HTMLElement)||!event.target.hasAttribute('data-section-motion'))return
      const target=event.target
      target.dataset.testOverflow=String(document.documentElement.scrollWidth>document.documentElement.clientWidth+1)
      document.removeEventListener('animationstart',onTransition)
    }
    document.addEventListener('animationstart',onTransition)
  })
  await nav(page).getByRole('button',{name:'Закупки'}).click()
  await expect(screen(page)).toHaveAttribute('data-test-overflow','false')
})
