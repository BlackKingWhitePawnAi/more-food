import {discardChangedDraft} from './question-helper'
import { expect,test,type Page } from '@playwright/test'

async function checkHeaderRow(page:Page,name:string,width:number){
  const header=page.locator('main > header')
  await expect(header.getByRole('heading',{level:1,name,exact:true})).toBeVisible()
  await expect(header.getByText('More Food',{exact:true})).toHaveCount(0)
  const metrics=await header.evaluate(element=>{
    const title=element.querySelector('h1')!,range=document.createRange();range.selectNodeContents(title)
    const text=range.getBoundingClientRect(),heading=title.getBoundingClientRect(),headerBounds=element.getBoundingClientRect()
    const buttons=[...element.querySelectorAll('button')].filter(b=>b.getClientRects().length>0).map(button=>{const box=button.getBoundingClientRect();return {name:button.getAttribute('aria-label'),width:box.width,height:box.height,left:box.left,right:box.right,centerY:(box.top+box.bottom)/2}})
    return {lines:[...range.getClientRects()].filter(r=>r.width>0&&r.height>0).length,titleLeft:text.left,titleRight:text.right,titleCenterY:(heading.top+heading.bottom)/2,headerLeft:headerBounds.left,headerRight:headerBounds.right,headerHeight:headerBounds.height,buttons}
  })
  expect(metrics.lines,JSON.stringify(metrics)).toBe(1);expect(metrics.titleLeft).toBeGreaterThanOrEqual(metrics.headerLeft-.5);expect(metrics.headerHeight).toBeLessThanOrEqual(49);expect(metrics.buttons).toHaveLength(width<600||name==='Карта'?4:3)
  let previousRight=metrics.titleRight
  for(const button of metrics.buttons){expect(button.width).toBeGreaterThanOrEqual(48);expect(button.height).toBeGreaterThanOrEqual(48);expect(Math.abs(button.centerY-metrics.titleCenterY),JSON.stringify({name,width,metrics})).toBeLessThanOrEqual(1);expect(button.left).toBeGreaterThanOrEqual(previousRight-.5);expect(button.right).toBeLessThanOrEqual(metrics.headerRight+.5);previousRight=button.right}
}

for(const width of [320,360,361,375,390,393,430,768,1024]) {
  test(`Material shell at ${width}px stays navigable and fits viewport`,async ({page})=>{
    await page.setViewportSize({width,height:800})
    await page.goto('./')
    if(width===320)await page.addStyleTag({content:'html{scrollbar-gutter:stable} header h1 {font-family:"DejaVu Sans","Noto Sans",Ubuntu,sans-serif}'})
    const nav=page.getByRole('navigation',{name:'Основная навигация'})
    await expect(nav.getByRole('button')).toHaveCount(5)
    for(const name of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
      const destination=nav.getByRole('button',{name,exact:true})
      await expect(destination).toBeInViewport()
      const box=await destination.boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(48)
      expect(box?.width).toBeGreaterThanOrEqual(48)
      await destination.click()
      await expect(destination).toHaveAttribute('aria-current','page')
      await expect(page.getByRole('heading',{name,exact:true})).toBeVisible()
      await checkHeaderRow(page,name,width)
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
    }
    await page.route('https://tile.openstreetmap.org/**',route=>route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmv0AAAAASUVORK5CYII=','base64')}))
    await page.getByRole('button',{name:'Карта',exact:true}).click();await checkHeaderRow(page,'Карта',width);await expect(page.getByTestId('tour-map')).toHaveText('Карта');await expect(nav).toBeHidden()
    await page.getByRole('button',{name:'Назад к разделу',exact:true}).click();await checkHeaderRow(page,'Графики',width)
    const settings=page.getByRole('button',{name:'Настройки',exact:true})
    await expect(settings).toBeVisible()
    const box=await settings.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(48)
    expect(box?.width).toBeGreaterThanOrEqual(48)
    await settings.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog',{name:'Настройки'})).not.toBeVisible()
    await expect(settings).toBeFocused()
    const info=await nav.evaluate(element=>{
      const parent=element.parentElement!
      const bounds=parent.getBoundingClientRect()
      return {position:getComputedStyle(parent).position,width:bounds.width,bottom:bounds.bottom}
    })
    if(width<600){expect(info.position).toBe('fixed');expect(info.bottom).toBe(800)}
    else {expect(info.position).toBe('sticky');expect(info.width).toBe(width<840?104:224)}
  })
}
test('reduced motion and keyboard focus remain accessible',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  const first=nav.getByRole('button',{name:'Рацион'})
  const skip=page.getByRole('link',{name:'Перейти к содержимому'})
  // Vite's load event may precede React's initial shell commit.
  // Wait for the real initial controls, without moving keyboard focus.
  await expect(skip).toBeVisible()
  await expect(first).toHaveAttribute('aria-current','page')
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(first).toBeFocused()
  // Focus can settle one animation/style frame after Tab in Chromium. Wait for
  // the exact authored contour, rather than sampling the interim UA outline.
  await expect(first).toHaveCSS('outline-width','2px')
  await expect(first).toHaveCSS('outline-style','solid')
  expect(await first.evaluate(e=>e.matches(':focus-visible'))).toBe(true)
  const transition=await first.evaluate(e=>getComputedStyle(e).transitionDuration)
  expect(parseFloat(transition)).toBeLessThanOrEqual(.00002)
})
test('skip link is hidden until keyboard focus even at 320px and 200% text',async({page})=>{
  await page.setViewportSize({width:320,height:800})
  await page.goto('./')
  const skip=page.getByRole('link',{name:'Перейти к содержимому'})
  await expect(skip).toBeVisible()
  await page.addStyleTag({content:'html{font-size:200%}'})
  await expect.poll(()=>skip.evaluate(el=>el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0)
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  expect(await skip.evaluate(el=>el.getBoundingClientRect().right<=document.documentElement.clientWidth+0.001)).toBe(true)
})
test('PWA retains cold offline navigation after shell redesign',async({page,context})=>{
  await page.goto('./')
  await expect(page.getByTestId('pwa-status')).toContainText('Офлайн-доступ готов',{timeout:30000})
  await context.setOffline(true)
  await page.close()
  const reopened=await context.newPage()
  await reopened.goto('./')
  await expect(reopened.getByTestId('pwa-status')).toContainText('Без сети')
  await reopened.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Графики'}).click()
  await expect(reopened.getByRole('heading',{name:'Графики',exact:true,level:1})).toBeVisible()
})

test('short landscape rail scrolls independently so every destination and settings remain reachable',async({page})=>{
  await page.setViewportSize({width:768,height:320})
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  for(const name of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
    const button=nav.getByRole('button',{name,exact:true})
    await button.scrollIntoViewIfNeeded()
    await expect(button).toBeInViewport()
    await button.click()
    await expect(button).toHaveAttribute('aria-current','page')
  }
  const settings=page.getByRole('button',{name:'Настройки',exact:true})
  await settings.scrollIntoViewIfNeeded()
  await expect(settings).toBeInViewport()
  await settings.click()
  await expect(page.getByRole('dialog',{name:'Настройки'})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settings).toBeFocused()
})

test('shell removes repetitive technical badges but keeps offline and backup guidance',async({page})=>{
  await page.goto('./')
  const readyStatus=page.getByTestId('pwa-status')
  await expect(readyStatus).toContainText('Офлайн-доступ готов',{timeout:30000})
  expect(await readyStatus.evaluate(el=>{
    const parent=el.parentElement!,style=getComputedStyle(parent),box=parent.getBoundingClientRect()
    return style.clipPath==='inset(50%)'&&style.overflow==='hidden'&&box.width<=1&&box.height<=1
  })).toBe(true)
  await expect(page.getByText('Локальная версия',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Настройки'})
  await expect(dialog.getByText('Локально',{exact:true})).toHaveCount(0)
  await expect(dialog.getByText('Данные на устройстве',{exact:true})).toHaveCount(0)
  const backup=dialog.getByRole('region',{name:'Резервная копия'})
  await expect(backup.getByText(/Данные хранятся в этом браузере и могут исчезнуть/)).toBeVisible()
  await expect(backup.getByRole('button',{name:'Скачать копию',exact:true})).toBeEnabled()
  await expect(backup.getByText(/Копия не отправляется в интернет/)).toBeVisible()
  await dialog.getByText('Что работает без сети',{exact:true}).click()
  await expect(dialog.getByText(/распознавании этикетки.*может понадобиться интернет/)).toBeVisible()
  await expect(dialog.getByRole('link',{name:'Лицензии и источники'})).toBeVisible()
})

for(const width of [320,390]){
  test(`five navigation destinations reflow at ${width}px and 200% without obscuring the FAB`,async({page})=>{
    await page.setViewportSize({width,height:760})
    await page.goto('./')
    const nav=page.getByRole('navigation',{name:'Основная навигация'})
    const buttons=nav.getByRole('button')
    await expect(buttons).toHaveCount(5)
    const metrics=()=>nav.evaluate(element=>{
      const sidebar=element.parentElement!,rail=sidebar.getBoundingClientRect()
      const rows=new Map<number,number>()
      const buttonBounds=[...element.querySelectorAll('button')].map(button=>{
        const b=button.getBoundingClientRect()
        const y=Math.round(b.top)
        rows.set(y,(rows.get(y)??0)+1)
        const label=button.lastElementChild!
        const range=document.createRange()
        range.selectNodeContents(label)
        const text=range.getBoundingClientRect(),icon=button.querySelector('svg')!.getBoundingClientRect()
        return {width:b.width,height:b.height,left:b.left,right:b.right,textLeft:text.left,textRight:text.right,label:label.textContent,lines:range.getClientRects().length,fit:text.left>=b.left-.5&&text.right<=b.right+.5&&icon.bottom<=text.top+.5}
      })
      const main=document.querySelector('main')!,fab=document.querySelector('[data-operation-fab-trigger]')
      return {rows:[...rows.values()],buttonBounds,railHeight:rail.height,railTop:rail.top,railBottom:rail.bottom,
        mainClearance:parseFloat(getComputedStyle(main).paddingBottom),fabBottom:fab?.getBoundingClientRect().bottom,
        docWidth:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth}
    })
    const normal=await metrics()
    expect(normal.rows).toEqual([5])
    for(const b of normal.buttonBounds){expect(b.width).toBeGreaterThanOrEqual(48);expect(b.height).toBeGreaterThanOrEqual(48);expect(b.lines).toBe(1);expect(b.fit,JSON.stringify(b)).toBe(true)}
    await nav.getByRole('button',{name:'Продукты',exact:true}).click()
    expect((await metrics()).buttonBounds.every(b=>b.lines===1&&b.fit)).toBe(true)
    await page.addStyleTag({content:`
      nav[aria-label="Основная навигация"], header h1 {
        font-family:"DejaVu Sans","Noto Sans",Ubuntu,sans-serif;
      }
    `})
    for(const name of ['Рацион','Закупки','Рецепты','Продукты','Графики']){
      await nav.getByRole('button',{name,exact:true}).click()
      const fallback=await metrics()
      expect(fallback.rows).toEqual([5])
      expect(fallback.buttonBounds.every(b=>b.lines===1&&b.fit&&b.width>=48)).toBe(true)
    }
    await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
    await page.getByRole('button',{name:'Добавить рецепт',exact:true}).click()
    const recipe=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
    await recipe.getByLabel('Название рецепта').fill('Черновик при увеличении шрифта')
    await recipe.getByRole('button',{name:'Свернуть',exact:true}).click()
    const fab=page.getByRole('button',{name:'Незавершённые операции: 1',exact:true})
    await expect(fab).toBeVisible()
    await nav.getByRole('button',{name:'Графики',exact:true}).click()
    const heading=page.getByRole('heading',{name:'Графики',exact:true,level:1})
    await expect(heading).toBeVisible()
    const normalHeadingSize=await heading.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
    await page.addStyleTag({content:'html{font-size:200%}'})
    await expect.poll(async()=>(await metrics()).rows).toEqual([3,2])
    await expect.poll(async()=>{const m=await metrics();return m.mainClearance>=m.railHeight+7}).toBe(true)
    await expect.poll(async()=>{const m=await metrics();return m.fabBottom!==undefined&&m.fabBottom<=m.railTop-7}).toBe(true)
    await expect(heading).toBeVisible()
    expect(await heading.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBe(normalHeadingSize*2)
    expect(await heading.evaluate(el=>{const range=document.createRange();range.selectNodeContents(el);return range.getClientRects().length})).toBe(1)
    await expect(page.getByRole('button',{name:'Настройки',exact:true})).toBeVisible()
    const enlarged=await metrics()
    expect(enlarged.railBottom).toBe(760)
    expect(enlarged.docWidth).toBeLessThanOrEqual(enlarged.viewport)
    for(const b of enlarged.buttonBounds){
      expect(b.width).toBeGreaterThanOrEqual(48);expect(b.height).toBeGreaterThanOrEqual(48)
      expect(b.left).toBeGreaterThanOrEqual(0);expect(b.right).toBeLessThanOrEqual(enlarged.viewport)
      expect(b.lines).toBe(1);expect(b.fit,JSON.stringify(b)).toBe(true)
    }
    await fab.click()
    const panel=page.getByRole('region',{name:'Незавершённые операции'})
    await expect(panel).toBeVisible()
    await expect(panel).toBeInViewport()
    await panel.getByRole('button',{name:'Продолжить',exact:true}).click()
    await expect(recipe.getByLabel('Название рецепта')).toHaveValue('Черновик при увеличении шрифта')
    await recipe.getByRole('button',{name:'Отмена',exact:true}).click();await discardChangedDraft(page)
    await expect(fab).toHaveCount(0)
  })
}
