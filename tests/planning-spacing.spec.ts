import {selectPlannedAction} from './planned-meal-menu-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import {expect,test,type Locator} from '@playwright/test'

test.beforeEach(async({page})=>{await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))})
import {writeFileSync} from 'node:fs'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

test('planning and backup action groups use consistent touch spacing and stay within screen',async({page,isMobile},testInfo)=>{
  test.setTimeout(150000)
  const widths=isMobile?[320,360,393,430]:[1280]
  const results:unknown[]=[]
  const nav=page.getByRole('navigation',{name:'Основная навигация'}),go=(name:string)=>nav.getByRole('button',{name,exact:true}).click()
  const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'}).first();for(let i=0;i<4&&await close.isVisible();i++)await close.click()}
  const setSize=async(width:number,scale:number)=>{
    await page.setViewportSize({width,height:width>800?900:800})
    await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale===100?'':scale+'%'},scale)
  }
  const groupFor=(button:Locator)=>button.locator('..')
  async function groupMetrics(group:Locator,name:string,width:number,scale:number,selector='button'){
    await expect(group).toBeVisible()
    const m=await group.evaluate((el,selector)=>{
      const rect=el.getBoundingClientRect()
      const items=Array.from(el.querySelectorAll(':scope > '+selector)).map(child=>{
        const box=child.getBoundingClientRect()
        const text=child.querySelector('span > span'),icon=child.querySelector('svg')
        const label=text?.getBoundingClientRect(),image=icon?.getBoundingClientRect()
        return {left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:box.width,height:box.height,
          inside:box.left>=rect.left-1&&box.right<=rect.right+1,
          centerDelta:label&&image?Math.abs(label.top+label.height/2-image.top-image.height/2):0}
      })
      const style=getComputedStyle(el)
      return {columnGap:parseFloat(style.columnGap),rowGap:parseFloat(style.rowGap),items,
        noOverflow:el.scrollWidth<=el.clientWidth+1,documentFits:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1}
    },selector)
    results.push({name,width,scale,...m})
    expect(m.columnGap,name).toBeGreaterThanOrEqual(8);expect(m.rowGap,name).toBeGreaterThanOrEqual(8)
      expect(m.noOverflow,name).toBe(true);expect(m.documentFits,name).toBe(true)
      for(const item of m.items){expect(item.width,name).toBeGreaterThanOrEqual(48);expect(item.height,name).toBeGreaterThanOrEqual(48);expect(item.inside,name).toBe(true);expect(item.centerDelta,name).toBeLessThanOrEqual(3)}
      for(let i=0;i<m.items.length;i++)for(let j=i+1;j<m.items.length;j++){
        const a=m.items[i]!,b=m.items[j]!,horizontal=a.right<=b.left+.5||b.right<=a.left+.5
        if(a.bottom>b.top+.5&&b.bottom>a.top+.5)expect(horizontal&&Math.max(b.left-a.right,a.left-b.right)>=7.5,name).toBe(true)
        else expect(Math.max(b.top-a.bottom,a.top-b.bottom),name).toBeGreaterThanOrEqual(7.5)
      }
    await group.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
    await group.screenshot({path:testInfo.outputPath(name+'-'+width+'-'+scale+'.png'),animations:'disabled'})
  }
  await page.clock.setFixedTime(new Date('2026-03-15T12:00:00Z'))
  await page.goto('./')
  await go('Продукты')
  await openCatalogueCreate(page,'product')
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill('Продукт для проверки интервалов')
  await page.getByLabel('Размер упаковки').fill('800')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('Продукт для проверки интервалов',{exact:true})).toBeVisible();await dismiss()
  await go('Рецепты')
  await openNewRecipe(page)
  await page.getByLabel('Название рецепта').fill('Блюдо для проверки интервалов')
  await page.getByLabel('Порции').fill('2')
  await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая','гречка')
  await chooseIngredient(page,'Товар 1','Продукт для проверки интервалов · 800 г')
  await page.getByLabel('Количество 1').fill('400')
  await page.getByRole('button',{name:'Сохранить рецепт'}).click()
  await expect(page.getByRole('heading',{name:'Блюдо для проверки интервалов'})).toBeVisible();await dismiss()
  await go('Рацион')
  await page.getByRole('button',{name:'Запланировать приготовление'}).click()
  await chooseRecipe(page,'Рецепт','Блюдо для проверки интервалов')
  await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0)
  await page.getByRole('button',{name:'Добавить приготовление'}).click()
  await expect(page.getByRole('button',{name:'Приготовлено',exact:true})).toBeVisible();await dismiss()
  const composer=groupFor(page.getByRole('button',{name:'Запланировать приготовление'}))
  const actions=groupFor(page.getByRole('button',{name:'Приготовлено',exact:true}))
  await expect(actions.getByRole('button',{name:'Действия события',exact:true})).toBeVisible()
  await expect(actions.getByRole('button')).toHaveCount(2)
  const menuTrigger=actions.getByRole('button',{name:'Действия события',exact:true})
  await menuTrigger.focus();await menuTrigger.press('ArrowDown')
  const menu=actions.getByRole('menu',{name:'Действия события',exact:true})
  await expect(menu.getByRole('menuitem')).toHaveText(['Пропустить','Перенести','Копировать'])
  await expect(menu.getByRole('menuitem',{name:'Пропустить'})).toBeFocused()
  await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(menuTrigger).toBeFocused()
  const calendar=page.getByTestId('day-ration-dashboard')
  const dateToolbar=page.getByRole('group',{name:'Выбор дня'})
  const selectedDay=page.getByRole('region',{name:'Блюда выбранной даты'})
  for(const width of widths)for(const scale of [100,200]){
    await setSize(width,scale)
    await groupMetrics(composer,'composer',width,scale)
    await groupMetrics(actions,'meal-actions',width,scale,'button, :scope > div > button')
    const dashboardMetrics=()=>calendar.evaluate(el=>{
      const box=el.getBoundingClientRect()
      const targets=[...el.querySelectorAll('button,input')].map(node=>{const r=node.getBoundingClientRect();return {width:r.width,height:r.height,inside:r.left>=box.left-1&&r.right<=box.right+1}})
      return {height:box.height,targets,noOverflow:el.scrollWidth<=el.clientWidth+1,documentFits:document.documentElement.scrollWidth<=document.documentElement.clientWidth+1}
    })
    const verifyDashboard=async(fontCase:string)=>{
      const measured=await dashboardMetrics()
      results.push({name:'day-dashboard',width,scale,fontCase,...measured})
      expect(measured.noOverflow).toBe(true);expect(measured.documentFits).toBe(true)
      expect(measured.targets.every(target=>target.width>=48&&target.height>=48&&target.inside)).toBe(true)
      if(width===360&&scale===100)expect(measured.height).toBeLessThanOrEqual(300)
    }
    await verifyDashboard('default')
    if(width===320&&scale===200){
      const style=await page.addStyleTag({content:'[data-testid="day-ration-dashboard"]{font-family:"DejaVu Sans",system-ui,sans-serif}'})
      await verifyDashboard('wide system fallback')
      await style.evaluate(el=>{if(el instanceof Element)el.remove()})
    }
    const toolbar=await dateToolbar.evaluate(el=>({fits:el.scrollWidth<=el.clientWidth+1,dateWidth:el.querySelector('input')!.getBoundingClientRect().width,gap:parseFloat(getComputedStyle(el).columnGap)}))
    const dayCard=await selectedDay.evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth}))
    results.push({name:'calendar-toolbar',width,scale,...toolbar,...dayCard})
    expect(await page.getByTestId('calendar-title').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    expect(toolbar.fits).toBe(true);expect(toolbar.dateWidth).toBeGreaterThanOrEqual(48);expect(toolbar.gap).toBeGreaterThanOrEqual(8)
    expect(dayCard.shadow).not.toBe('none');expect(dayCard.border).toBe('0px')
    const mealCard=await selectedDay.getByRole('listitem').first().evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth,color:getComputedStyle(el).borderTopColor}))
    expect(mealCard).toEqual({shadow:'none',border:'1px',color:'rgb(213, 221, 206)'})
    await dateToolbar.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
    await dateToolbar.screenshot({path:testInfo.outputPath('date-toolbar-'+width+'-'+scale+'.png')})
    await calendar.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
    await calendar.screenshot({path:testInfo.outputPath('calendar-'+width+'-'+scale+'.png')})
  }
  await setSize(widths[0]!,100)
  await selectPlannedAction(page,'Копировать')
  const copy=page.getByRole('form',{name:'Копировать событие'})
  const copyActions=groupFor(copy.getByRole('button',{name:'Создать копию'}))
  for(const width of widths)for(const scale of [100,200]){await setSize(width,scale);await groupMetrics(copyActions,'copy-actions',width,scale)}
  await setSize(widths[0]!,100)
  await copy.getByRole('button',{name:'Отмена'}).click()
  await go('Закупки');await openShoppingSections(page)
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  await chooseIngredient(page,'Товар','Продукт для проверки интервалов')
  await page.getByRole('dialog',{name:'Добавить покупку'}).getByLabel(/Количество/).fill('800')
  await page.getByRole('button',{name:'Подтвердить покупку'}).click()
  await openStockGroup(page);await expect(page.getByRole('button',{name:'Коррекция остатка'})).toBeVisible();await dismiss()
  const stockActions=groupFor(page.getByRole('button',{name:'Коррекция остатка'}))
  for(const width of widths)for(const scale of [100,200]){await setSize(width,scale);await groupMetrics(stockActions,'stock-actions',width,scale)}
  await page.getByRole('button',{name:'Дни покупок'}).click()
  const daysGroup=page.getByRole('checkbox',{name:'Пн',exact:true}).locator('../..')
  for(const width of widths)for(const scale of [100,200]){
    await setSize(width,scale);await groupMetrics(daysGroup,'weekdays',width,scale,'label')
    const targets=await daysGroup.getByRole('checkbox').evaluateAll(nodes=>nodes.map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})))
    expect(targets).toHaveLength(7);expect(targets.every(target=>target.width>=48&&target.height>=48)).toBe(true)
  }
  await setSize(widths[0]!,100)
  await page.getByRole('button',{name:'Закрыть дни покупок'}).click()
  await page.getByRole('button',{name:'Коррекция остатка'}).click()
  const adjust=groupFor(page.getByRole('button',{name:'Сохранить коррекцию остатка'}))
  for(const width of widths)for(const scale of [100,200]){await setSize(width,scale);await groupMetrics(adjust,'adjust-actions',width,scale)}
  await setSize(widths[0]!,100)
  await page.getByRole('button',{name:'Отмена',exact:true}).click()
  await page.getByRole('button',{name:'Настройки',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'Настройки'}),download=page.waitForEvent('download')
  await dialog.getByRole('button',{name:'Скачать копию'}).click()
  const file=await (await download).path();expect(file).toBeTruthy();await dismiss()
  await dialog.getByLabel('Выбрать резервную копию для восстановления').setInputFiles(file!)
  await expect(dialog.getByText('Проверенный файл:',{exact:false})).toBeVisible()
  const backupActions=groupFor(dialog.getByRole('button',{name:'Заменить данные'}))
  const backup=dialog.getByRole('region',{name:'Резервная копия'})
  for(const width of widths)for(const scale of [100,200]){
    await setSize(width,scale);await groupMetrics(backupActions,'backup-actions',width,scale)
    const m=await dialog.evaluate(el=>({fits:el.scrollWidth<=el.clientWidth+1}))
    const backupCard=await backup.evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth,color:getComputedStyle(el).borderTopColor}))
    const previewCard=await dialog.getByText('Проверенный файл:',{exact:false}).locator('..').evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth}))
    results.push({name:'backup-dialog',width,scale,...m,backupCard,previewCard})
    expect(m.fits).toBe(true);expect(backupCard).toEqual({shadow:'none',border:'1px',color:'rgb(213, 221, 206)'});expect(previewCard.shadow).toBe('none');expect(previewCard.border).toBe('1px')
    await backup.screenshot({path:testInfo.outputPath('backup-'+width+'-'+scale+'.png')})
  }
  writeFileSync(testInfo.outputPath('metrics.json'),JSON.stringify(results,null,2))
})
