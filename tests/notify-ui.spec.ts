import { expect,test } from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import { createServer, type ViteDevServer } from 'vite'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

let server:ViteDevServer
let base:string
let cacheDir:string
test.beforeAll(async()=>{
  cacheDir=await mkdtemp(join(tmpdir(),'more-food-notify-test-'))
  server=await createServer({server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false},cacheDir,clearScreen:false})
  await server.listen()
  base='http://127.0.0.1:'+((server.httpServer?.address() as AddressInfo).port)
})
test.afterAll(async()=>{await server?.close();if(cacheDir)await rm(cacheDir,{recursive:true,force:true})})

test('stable live regions follow actual reverse-DOM modal order, ignore nonmodal, and retain independent success and persistent error',async({page})=>{
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  const target=page.locator('[data-notification-target]')
  const polite=page.locator('[data-live-polite]')
  const assertive=page.locator('[data-live-assertive]')
  await expect(polite).toHaveText('')
  await expect(assertive).toHaveText('')
  // Keep a DOM identity marker to prove portal target children never remount.
  await polite.evaluate(e=>e.setAttribute('data-identity','stable'))
  await page.getByRole('button',{name:'Открыть немодальный'}).click()
  await page.getByRole('button',{name:'Показать успех'}).click()
  await expect(polite).toHaveText('Успех')
  await expect(target.locator('xpath=..')).toHaveJSProperty('tagName','BODY')
  await page.getByRole('button',{name:'Открыть нижний'}).click()
  await expect(page.getByRole('dialog',{name:'Нижний'}).locator('[data-notification-target]')).toHaveCount(1)
  await page.getByRole('button',{name:'Открыть верхний'}).click()
  const top=page.getByRole('dialog',{name:'Верхний'})
  await expect(top.locator('[data-notification-target]')).toHaveCount(1)
  await expect(polite).toHaveAttribute('data-identity','stable')
  await top.getByRole('button',{name:'Показать ошибку'}).click()
  await expect(assertive).toHaveText('Ошибка')
  await expect(polite).toHaveText('Успех')
  await expect(assertive).toHaveAttribute('aria-atomic','false')
  const host=top.locator('[data-notification-host]')
  await expect(host).toBeInViewport()
  await top.getByRole('button',{name:'Закрыть верхний'}).scrollIntoViewIfNeeded()
  await expect(host).toBeInViewport()
  // Fixed viewport stack must not follow the modal scroll position.
  const before=await host.boundingBox()
  await top.evaluate(e=>e.scrollTop=e.scrollHeight)
  const snackbar=await host.boundingBox()
  expect(snackbar!.y).toBeCloseTo(before!.y,0)
  await top.getByRole('button',{name:'Закрыть верхний'}).click()
  const bottom=page.getByRole('dialog',{name:'Нижний'})
  await expect(bottom.locator('[data-notification-target]')).toHaveCount(1)
  await expect(assertive).toHaveText('Ошибка')
  await bottom.getByRole('button',{name:'Закрыть нижний'}).click()
  await expect(target.locator('xpath=..')).toHaveJSProperty('tagName','BODY')
  await expect(assertive).toHaveText('Ошибка')
  await page.locator('[data-notice-visible=true]').filter({hasText:'Ошибка'}).getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(assertive).toHaveText('')
  await expect(polite).toHaveAttribute('data-identity','stable')
})

test('Field retains exact accessible label and error association, visible error border and focus',async({page})=>{
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  const input=page.getByRole('textbox',{name:'Точное поле',exact:true})
  await expect(input).toHaveAttribute('aria-invalid','true')
  await expect(input).toHaveAccessibleDescription('Подсказка Проверьте значение')
  await input.focus()
  const visual=await input.evaluate(e=>({border:getComputedStyle(e).borderColor,outline:getComputedStyle(e).outlineWidth,offset:getComputedStyle(e).outlineOffset,color:getComputedStyle(e).outlineColor,shadow:getComputedStyle(e).boxShadow}))
  expect(visual.border).toBe('rgb(186, 26, 26)')
  expect(visual.outline).toBe('3px')
  expect(visual.offset).toBe('-3px')
  expect(visual.color).toBe(visual.border)
  expect(visual.shadow).toBe('none')
})

const visibleCards=(page:import('@playwright/test').Page)=>page.locator('[data-notice-visible=true]')
test('stack order, dedupe, independent expiry and overflow retain hidden errors',async({page,isMobile})=>{
  await page.setViewportSize({width:430,height:920})
  await page.clock.install()
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.getByRole('button',{name:'Три уведомления'}).click()
  await expect(visibleCards(page)).toHaveText(['C','B','A'])
  const rects=await visibleCards(page).evaluateAll(cards=>cards.map(card=>card.getBoundingClientRect().toJSON()))
  expect(rects[0].bottom).toBeLessThanOrEqual(rects[1].top)
  expect(rects[1].bottom).toBeLessThanOrEqual(rects[2].top)
  await visibleCards(page).filter({hasText:'B'}).getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(visibleCards(page)).toHaveText(['C','A'])
  await page.getByRole('button',{name:'Ещё уведомление'}).click()
  await expect(visibleCards(page)).toHaveText(['D','C','A'])
  await page.getByRole('button',{name:'Повторить'}).click()
  await expect(visibleCards(page)).toHaveCount(3)
  await page.getByRole('button',{name:'Ошибка с действием'}).click()
  await expect(page.getByRole('button',{name:/Показать ещё уведомления/})).toBeVisible()
  const errors=page.locator('[data-live-assertive]')
  await expect(errors).toContainText('A')
  await expect(errors).toContainText('D')
  await visibleCards(page).filter({hasText:'Сбой'}).getByRole('button',{name:'Сообщить'}).click()
  await expect(page.locator('[data-live-polite]')).toContainText('Отчёт открыт')
  await page.getByRole('button',{name:/Показать ещё уведомления/}).click()
  await expect(visibleCards(page)).toHaveCount(5)
  await page.getByRole('button',{name:'Свернуть уведомления'}).click()
  if(!isMobile)await page.mouse.move(1,1)
  await page.getByRole('button',{name:'Три уведомления'}).focus()
  await page.clock.fastForward(5500)
  await expect(errors).toContainText('A')
  await expect(errors).toContainText('D')
  await expect(errors).toContainText('Сбой')
})

test('visualViewport, compact long content, focus and reduced motion',async({page})=>{
  await page.setViewportSize({width:320,height:800})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.addStyleTag({content:'html{font-size:200%}'})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Длинное уведомление'}).click()
  const host=page.locator('[data-notification-host]')
  await expect(host).toBeVisible()
  const box=await host.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x+box!.width).toBeLessThanOrEqual(320)
  expect(box!.height).toBeLessThanOrEqual(360)
  await expect(visibleCards(page)).toHaveCSS('animation-name','none')
  const close=visibleCards(page).getByRole('button',{name:'Закрыть уведомление'})
  await close.focus()
  await expect(close).toBeFocused()
  await page.evaluate(()=>{
    const viewport=new EventTarget() as EventTarget & {height:number;width:number;offsetTop:number;offsetLeft:number}
    Object.assign(viewport,{height:390,width:320,offsetTop:10,offsetLeft:0})
    Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport})
    window.dispatchEvent(new Event('resize'))
  })
  await expect.poll(async()=>{const r=await host.boundingBox();return r!.y+r!.height}).toBeLessThanOrEqual(400)
  await close.press('Enter')
  await expect(host).toBeHidden()
})

test('countdown is independent, paused on focus/hover and hidden rows preserve remaining time',async({page,isMobile})=>{
  await page.setViewportSize({width:430,height:1000})
  await page.clock.install()
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  const success=visibleCards(page).filter({hasText:'Успех'})
  const info=visibleCards(page).filter({hasText:'Информация'})
  await page.getByRole('button',{name:'Показать успех'}).click()
  await page.clock.fastForward(2000)
  await page.getByRole('button',{name:'Показать информацию'}).click()
  await expect(visibleCards(page)).toHaveText(['Информация','Успех'])
  await success.getByRole('button',{name:'Закрыть уведомление'}).focus()
  if(!isMobile)await page.mouse.move(1,1)
  await page.clock.fastForward(5000)
  await expect(info).toHaveCount(0)
  await expect(success).toBeVisible()
  await page.getByRole('button',{name:'Показать успех'}).focus()
  await page.clock.fastForward(3000)
  await expect(success).toHaveCount(0)
  await page.getByRole('button',{name:'Показать информацию'}).click()
  await page.clock.fastForward(1000)
  await page.getByRole('button',{name:'Три ошибки'}).click()
  await expect(info).toHaveCount(0)
  await expect(page.getByRole('button',{name:/Показать ещё уведомления/})).toBeVisible()
  await page.clock.fastForward(10000)
  await expect(page.locator('[data-live-polite]')).toHaveText('Информация')
  await visibleCards(page).filter({hasText:'Третий сбой'}).getByRole('button',{name:'Закрыть уведомление'}).click()
  await expect(info).toBeVisible()
  if(!isMobile)await page.mouse.move(1,1)
  await page.getByRole('button',{name:'Показать информацию'}).focus()
  await page.clock.fastForward(2200)
  await expect(info).toBeVisible()
  await page.clock.fastForward(1700)
  await expect(info).toHaveCount(0)
  await expect(visibleCards(page)).toHaveText(['Второй сбой','Первый сбой'])
})

test('live additions are independent and moving the stable portal does not append duplicates',async({page})=>{
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.evaluate(()=>{
    const events:string[]=[]
    ;(window as Window&{noticeEvents?:string[]}).noticeEvents=events
    const observer=new MutationObserver(records=>{
      for(const record of records)for(const node of record.addedNodes)if(node.textContent)events.push(node.textContent)
    })
    for(const region of document.querySelectorAll('[data-live-polite],[data-live-assertive]'))observer.observe(region,{childList:true})
  })
  await page.getByRole('button',{name:'Три уведомления'}).click()
  await page.getByRole('button',{name:'Открыть нижний'}).click()
  await page.getByRole('button',{name:'Открыть верхний'}).click()
  await page.getByRole('button',{name:'Показать ошибку'}).click()
  await page.getByRole('button',{name:'Показать ошибку'}).click()
  await page.getByRole('button',{name:'Закрыть верхний'}).click()
  await page.getByRole('button',{name:'Закрыть нижний'}).click()
  const events=await page.evaluate(()=>(window as Window&{noticeEvents?:string[]}).noticeEvents)
  expect(events?.sort()).toEqual(['A','B','C','Ошибка'].sort())
})

test('hover over message pauses only its own remaining timer without intercepting outside clicks',async({page,isMobile})=>{
  test.skip(isMobile,'Pointer hover is desktop only')
  await page.setViewportSize({width:430,height:1000})
  await page.clock.install()
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.getByRole('button',{name:'Показать успех'}).click()
  await page.clock.fastForward(1500)
  const success=visibleCards(page).filter({hasText:'Успех'})
  const box=await success.boundingBox()
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2)
  await page.clock.fastForward(6000)
  await expect(success).toBeVisible()
  await page.mouse.move(1,1)
  await page.clock.fastForward(2000)
  await expect(success).toBeVisible()
  await page.clock.fastForward(1500)
  await expect(success).toHaveCount(0)
})

test('async overflow while a close button has focus keeps that same element focused',async({page})=>{
  await page.setViewportSize({width:430,height:920})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.getByRole('button',{name:'Три уведомления'}).click()
  await expect(visibleCards(page)).toHaveCount(3)
  const focused=visibleCards(page).filter({hasText:'A'}).getByRole('button',{name:'Закрыть уведомление'})
  await focused.focus();await expect(focused).toBeFocused()
  // A background operation completes; its producer doesn't take focus.
  await page.getByRole('button',{name:'Ещё уведомление'}).evaluate(el=>(el as HTMLButtonElement).click())
  await expect(focused).toBeFocused()
  await expect(visibleCards(page)).toHaveCount(4)
  await expect.poll(async()=>focused.evaluate(el=>{
    const r=el.getBoundingClientRect(),clip=el.closest('[data-notice-stack]')!.getBoundingClientRect()
    return r.top>=clip.top-1&&r.bottom<=clip.bottom+1
  })).toBe(true)
  await page.getByRole('button',{name:'Показать успех'}).focus()
  await expect(visibleCards(page)).toHaveCount(3)
  await expect(page.getByRole('button',{name:/Показать ещё уведомления/})).toBeVisible()
})

test('opt-in action closes only its originating card and does not obstruct a newly opened modal',async({page})=>{
  await page.setViewportSize({width:320,height:800})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.getByRole('button',{name:'Ещё уведомление'}).click()
  await page.getByRole('button',{name:'Ошибка отчёта'}).click()
  const report=visibleCards(page).filter({hasText:'Технический сбой'})
  await report.getByRole('button',{name:'Открыть отчёт'}).click()
  const dialog=page.getByRole('dialog',{name:'Верхний'})
  await expect(dialog).toBeVisible()
  await expect(page.locator('[data-live-assertive]')).toHaveText('D')
  await expect(report).toHaveCount(0)
  await expect(dialog.locator('[data-notification-host]')).toBeVisible()
  await dialog.getByRole('button',{name:'Закрыть верхний'}).click()
  await expect(dialog).toBeHidden()
  await expect(visibleCards(page)).toHaveText(['D'])
})

for(const theme of ['light','dark'] as const){
  test(`compact ${theme} notice keeps undo and close in one row with full accessible names`,async({page})=>{
    await page.setViewportSize({width:320,height:900})
    await page.goto(base+'/tests/fixtures/notify-harness.html')
    await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme)
    await page.getByRole('button',{name:'Употребить порцию'}).click()
    const notice=visibleCards(page).filter({hasText:'Съедено: 1 порц.'})
    const undo=notice.getByRole('button',{name:'Отменить',exact:true})
    const close=notice.getByRole('button',{name:'Закрыть уведомление',exact:true})
    await expect(undo).toHaveAttribute('title','Отменить')
    await expect(undo).toHaveAccessibleDescription('Съедено: 1 порц.')
    await expect(undo).toHaveText('')
    await expect(undo.locator('svg')).toHaveCount(1)
    await expect.poll(async()=>notice.evaluate(card=>{
      const message=card.querySelector<HTMLElement>('[id]')!,buttons=Array.from(card.querySelectorAll('button'))
      const m=message.getBoundingClientRect(),a=buttons[0]!.getBoundingClientRect(),c=buttons[1]!.getBoundingClientRect()
      return card.getBoundingClientRect().height<=60&&Math.abs((m.top+m.bottom)-(a.top+a.bottom))<=2&&Math.abs(a.top-c.top)<=1&&m.right<=a.left&&a.right<=c.left&&a.width>=48&&a.height>=48&&c.width>=48&&c.height>=48
    })).toBe(true)
    await close.click()
    await expect(page.locator('[data-live-polite]')).not.toContainText('Запись отменена')
    await page.getByRole('button',{name:'Употребить порцию'}).click()
    await undo.click()
    await expect(notice).toHaveCount(0)
    await expect(page.locator('[data-live-polite]')).toContainText('Запись отменена')
    await page.addStyleTag({content:'html{font-size:200%}'})
    await page.getByRole('button',{name:'Длинное уведомление'}).click()
    const error=visibleCards(page).filter({hasText:'Длинное сообщение'})
    await expect(error).toContainText('Длинное сообщение '.repeat(24).trim())
    await expect(error.getByRole('button',{name:'Закрыть уведомление'})).toHaveAccessibleDescription('Длинное сообщение '.repeat(24).trim())
    expect(await error.evaluate(card=>{const message=card.querySelector<HTMLElement>('[id]')!;return message.scrollHeight<=message.clientHeight+1&&message.scrollWidth<=message.clientWidth+1})).toBe(true)
  })
}


/** Observe the real scrollport and painted controls, not CSS declarations. */
async function modalGeometry(dialog:import('@playwright/test').Locator){
  return dialog.evaluate(el=>{
    const rect=(node:Element)=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}
    const header=el.querySelector('header,h2')!,footer=Array.from(el.querySelectorAll('button')).find(b=>['Нижнее действие','Подтвердить'].includes(b.textContent?.trim()??''))!
    return [...rect(el),...rect(header),...rect(footer),el.clientHeight,el.clientWidth,el.scrollHeight,el.scrollWidth,el.scrollTop,window.scrollY]
  })
}
async function unchangedModal(dialog:import('@playwright/test').Locator,baseline:number[]){
  await expect.poll(async()=>Math.max(...(await modalGeometry(dialog)).map((value,index)=>Math.abs(value-baseline[index]!)))).toBeLessThanOrEqual(1)
}
async function hitNotice(button:import('@playwright/test').Locator){
  await expect(button).toBeVisible()
  await expect.poll(()=>button.evaluate(el=>{
    const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return hit===el||el.contains(hit)
  })).toBe(true)
}

for(const [theme,width,font,presentation] of [
  ['light',430,100,'standard'],['dark',320,200,'fullscreen'],['dark',1100,100,'fullscreen'],['light',320,200,'standard']
] as const){
  test(`Notify overlays ${presentation} modal without changing geometry (${theme} ${width}px ${font}%)`,async({page})=>{
    await page.setViewportSize({width,height:900})
    await page.goto(base+'/tests/fixtures/notify-harness.html')
    await page.evaluate(({theme,font})=>{document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=font+'%'},{theme,font})
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.getByRole('button',{name:presentation==='fullscreen'?'Открыть полный диалог':'Открыть обычный диалог'}).click()
    const dialog=page.getByRole('dialog',{name:'Диалог для наложения'}),host=dialog.locator('[data-notification-host]')
    const errorButton=dialog.getByRole('button',{name:'Ошибка в диалоге',exact:true})
    await errorButton.focus();await expect(errorButton).toBeFocused()
    const baseline=await modalGeometry(dialog)
    await errorButton.click()
    const error=visibleCards(page).filter({hasText:'Ошибка в диалоге'})
    await expect(error).toBeVisible()
    await expect(errorButton).toBeFocused()
    await unchangedModal(dialog,baseline)
    // A real overlay overlaps the painted modal; its own close is above it.
    await expect.poll(()=>host.evaluate(el=>{
      const a=el.getBoundingClientRect(),b=el.closest('dialog')!.getBoundingClientRect()
      return Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)&&Math.min(a.right,b.right)>Math.max(a.left,b.left)
    })).toBe(true)
    const close=error.getByRole('button',{name:'Закрыть уведомление'})
    await hitNotice(close)
    await close.click()
    await expect(host).toBeHidden()
    await unchangedModal(dialog,baseline)
    // Independent action + error share the same portal without reserving space.
    await errorButton.click()
    const successButton=dialog.getByRole('button',{name:'Успех в диалоге',exact:true})
    await successButton.click()
    const undo=visibleCards(page).filter({hasText:'Успех в диалоге'}).getByRole('button',{name:'Отменить действие'})
    await hitNotice(undo)
    await unchangedModal(dialog,baseline)
    await undo.click()
    await expect(page.locator('[data-live-polite]')).toContainText('Действие отменено')
    await expect(undo).toHaveCount(0)
    await unchangedModal(dialog,baseline)
    // Clear notices before testing the nested dialog's own before/after state.
    for(let i=0;i<4&&await host.isVisible();i++)await visibleCards(page).first().getByRole('button',{name:'Закрыть уведомление'}).click()
    await expect(host).toBeHidden()
    await dialog.getByRole('button',{name:'Открыть вопрос'}).click()
    const question=page.getByRole('dialog',{name:'Вложенный вопрос'}),questionHost=question.locator('[data-notification-host]')
    await expect(question.getByRole('button',{name:'Продолжить'})).toBeFocused()
    const questionBaseline=await modalGeometry(question)
    await question.getByRole('button',{name:'Ошибка в вопросе'}).click()
    const questionClose=questionHost.getByRole('button',{name:'Закрыть уведомление'})
    await hitNotice(questionClose)
    await unchangedModal(question,questionBaseline)
    await questionClose.click()
    await expect(questionHost).toBeHidden()
    await unchangedModal(question,questionBaseline)
    await question.getByRole('button',{name:'Продолжить'}).click()
    await expect(question).toHaveCount(0)
    await expect(dialog.getByRole('button',{name:'Открыть вопрос'})).toBeFocused()
    if(presentation==='fullscreen'){
      // Keyboard changes the viewport once; notices must not cause another resize.
      await page.evaluate(()=>{
        const viewport=window.visualViewport!
        Object.defineProperties(viewport,{offsetTop:{configurable:true,value:24},height:{configurable:true,value:420}})
        viewport.dispatchEvent(new Event('resize'));viewport.dispatchEvent(new Event('scroll'))
      })
      await expect.poll(()=>dialog.evaluate(el=>{const r=el.getBoundingClientRect();return [Math.round(r.top),Math.round(r.height)]})).toEqual([24,420])
      await errorButton.focus()
      const keyboardBaseline=await modalGeometry(dialog)
      await errorButton.click()
      await hitNotice(close)
      await unchangedModal(dialog,keyboardBaseline)
      await expect.poll(()=>host.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(444)
      await close.click()
      await expect(host).toBeHidden()
      await unchangedModal(dialog,keyboardBaseline)
    }
  })
}

test('QR retains identical integer pixels when the visible notification band can avoid it',async({page})=>{
  await page.setViewportSize({width:360,height:800})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Открыть QR диалог'}).click()
  const dialog=page.getByRole('dialog',{name:'Диалог для наложения'}),host=dialog.locator('[data-notification-host]')
  await expect(dialog.getByText('QR готов',{exact:true})).toBeVisible()
  const code=dialog.getByRole('img',{name:'Проверочный QR'})
  const dimensions=()=>code.evaluate((canvas:HTMLCanvasElement)=>[canvas.width,canvas.height,canvas.toDataURL()])
  const initial=await dimensions()
  const trigger=dialog.getByRole('button',{name:'Ошибка в диалоге',exact:true})
  await trigger.focus()
  const baseline=await modalGeometry(dialog)
  await trigger.click()
  await expect(host).toBeVisible()
  await unchangedModal(dialog,baseline)
  await code.scrollIntoViewIfNeeded()
  await expect.poll(()=>code.evaluate(el=>{
    const a=el.getBoundingClientRect(),b=el.closest('dialog')!.querySelector('[data-notification-host]')!.getBoundingClientRect()
    return a.top>=b.bottom-1||b.top>=a.bottom-1
  })).toBe(true)
  expect(await dimensions()).toEqual(initial)
  const close=host.getByRole('button',{name:'Закрыть уведомление'})
  await hitNotice(close)
  await close.click()
  await expect(host).toBeHidden()
  expect(await dimensions()).toEqual(initial)
})

test('narrow QR bands use reachable disclosure, dismiss and undo without resizing either surface',async({page})=>{
  await page.setViewportSize({width:320,height:760})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.addStyleTag({content:'html{font-size:200%}'})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Открыть QR диалог'}).click()
  const dialog=page.getByRole('dialog',{name:'Диалог для наложения'}),host=dialog.locator('[data-notification-host]')
  await expect(dialog.getByText('QR готов',{exact:true})).toBeVisible()
  const code=dialog.getByRole('img',{name:'Проверочный QR'})
  const dimensions=()=>code.evaluate((canvas:HTMLCanvasElement)=>[canvas.width,canvas.height,canvas.toDataURL()])
  const initial=await dimensions()
  await dialog.getByRole('button',{name:'Несколько ошибок'}).click()
  await expect(host).toBeVisible()
  await code.evaluate(el=>el.scrollIntoView({block:'center'}))
  // Simulate native safe-area values in the actual host's geometry CSS.
  await host.evaluate(el=>{const style=(el as HTMLElement).style;style.setProperty('--notice-safe-top','24px');style.setProperty('--notice-safe-bottom','24px')})
  // Deliberately leave only 72 px above and below the visible code.
  // This does not fit +N plus a scrollable touch target.
  await code.evaluate(el=>{
    const r=el.getBoundingClientRect(),viewport=window.visualViewport!
    Object.defineProperties(viewport,{offsetTop:{configurable:true,value:r.top-72},height:{configurable:true,value:r.height+144}})
    viewport.dispatchEvent(new Event('resize'));viewport.dispatchEvent(new Event('scroll'))
  })
  const baseline=await modalGeometry(dialog)
  await expect.poll(()=>host.evaluate(el=>{
    const r=el.getBoundingClientRect(),v=window.visualViewport!,qr=el.closest('dialog')!.querySelector('canvas')!.getBoundingClientRect()
    return r.top>=v.offsetTop-1&&r.bottom<=v.offsetTop+v.height+1&&(r.bottom<=qr.top+1||r.top>=qr.bottom-1||r.right<=qr.left+1||r.left>=qr.right-1)
  })).toBe(true)
  await unchangedModal(dialog,baseline);expect(await dimensions()).toEqual(initial)
  await expect(host).toHaveAttribute('data-placement','compact')
  const more=host.locator('[data-notice-more]')
  await hitNotice(more);await more.click()
  await expect(visibleCards(page)).toHaveCount(4)
  // On an extremely short viewport, the 45% preferred cap must yield just
  // enough to keep the expanded overflow label and a touch target reachable.
  await code.evaluate(el=>{const r=el.getBoundingClientRect(),v=window.visualViewport!
    Object.defineProperties(v,{offsetTop:{configurable:true,value:r.top},height:{configurable:true,value:220}})
    v.dispatchEvent(new Event('resize'));v.dispatchEvent(new Event('scroll'))
  })
  await expect.poll(()=>host.evaluate(el=>{const b=el.getBoundingClientRect(),v=window.visualViewport!,stack=el.querySelector<HTMLElement>('[data-notice-stack]')!
    return b.top>=v.offsetTop-1&&b.bottom<=v.offsetTop+v.height+1&&b.height>=v.height*.45&&stack.clientHeight>=48
  })).toBe(true)
  // Even after the larger expanded label, the list has room for a whole
  // button and controls are reachable by actual hit testing.
  await expect.poll(()=>host.locator('[data-notice-stack]').evaluate(el=>el.clientHeight)).toBeGreaterThanOrEqual(48)
  const undo=host.getByRole('button',{name:'Отменить действие'})
  await undo.scrollIntoViewIfNeeded();await hitNotice(undo);await undo.click()
  await expect(page.locator('[data-live-polite]')).toContainText('Действие отменено')
  await expect(undo).toHaveCount(0)
  const close=visibleCards(page).filter({hasText:'Ошибка A'}).getByRole('button',{name:'Закрыть уведомление'})
  await close.scrollIntoViewIfNeeded();await hitNotice(close);await close.click()
  await expect(page.locator('[data-live-assertive]')).not.toContainText('Ошибка A')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await unchangedModal(dialog,baseline);expect(await dimensions()).toEqual(initial)
})

test('painted modal notice protects an underlying action while transparent host area stays pass-through',async({page})=>{
  await page.setViewportSize({width:430,height:900})
  await page.goto(base+'/tests/fixtures/notify-harness.html')
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Открыть полный диалог'}).click()
  const dialog=page.getByRole('dialog',{name:'Диалог для наложения'}),counter=dialog.locator('[data-underlay-count]')
  await dialog.getByRole('button',{name:'Ошибка в диалоге',exact:true}).click()
  const card=visibleCards(page).filter({hasText:'Ошибка в диалоге'}),message=card.getByText('Ошибка в диалоге',{exact:true})
  const point=await message.evaluate(el=>{const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})
  const underlay=dialog.getByRole('button',{name:'Нижнее действие'})
  // Place the harness's real, counted action immediately under the message.
  // No pointer-event overrides, forced clicks, or synthetic dispatch.
  await underlay.evaluate((el,p)=>Object.assign((el as HTMLElement).style,{position:'fixed',zIndex:'1',left:p.x-30+'px',top:p.y-24+'px',width:'60px',height:'48px'}),point)
  await page.mouse.click(point.x,point.y)
  await expect(counter).toHaveText('0')
  expect(await message.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit)})).toBe(true)
  expect(await card.evaluate(el=>getComputedStyle(el.closest('[data-notification-host]')!).pointerEvents)).toBe('none')
  // An uncovered point remains a real clickable target with the notice open.
  const uncovered={x:point.x,y:450}
  await underlay.evaluate((el,p)=>Object.assign((el as HTMLElement).style,{left:p.x-30+'px',top:p.y-24+'px'}),uncovered)
  await expect.poll(()=>underlay.evaluate((el,p)=>{const hit=document.elementFromPoint(p.x,p.y);return hit===el||el.contains(hit)},uncovered)).toBe(true)
  await page.mouse.click(uncovered.x,uncovered.y)
  await expect(counter).toHaveText('1')
  await expect(card).toBeVisible()
  await underlay.evaluate((el,p)=>Object.assign((el as HTMLElement).style,{left:p.x-30+'px',top:p.y-24+'px'}),point)
  const close=card.getByRole('button',{name:'Закрыть уведомление'})
  await hitNotice(close);await close.click()
  await page.mouse.click(point.x,point.y)
  await expect(counter).toHaveText('2')
})
