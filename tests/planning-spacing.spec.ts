import {expect,test,type Locator} from '@playwright/test'
import {writeFileSync} from 'node:fs'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

test('planning and backup action groups use consistent touch spacing and stay within screen',async({page,isMobile},testInfo)=>{
  test.setTimeout(150000)
  const widths=isMobile?[320,360,393,430]:[1280]
  const results:unknown[]=[]
  const nav=page.getByRole('navigation',{name:'Основная навигация'}),go=(name:string)=>nav.getByRole('button',{name,exact:true}).click()
  const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'});for(let i=0;i<4&&await close.isVisible();i++)await close.click()}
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
  await page.getByRole('button',{name:'Добавить товар'}).click()
  await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая')
  await page.getByLabel('Название',{exact:true}).fill('Продукт для проверки интервалов')
  await page.getByLabel('Размер упаковки').fill('800')
  await page.getByRole('button',{name:'Сохранить',exact:true}).click()
  await expect(page.getByText('Продукт для проверки интервалов',{exact:true})).toBeVisible();await dismiss()
  await go('Рецепты')
  await page.getByRole('button',{name:'Добавить рецепт'}).click()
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
  await page.getByLabel('Съесть в этот день').fill('1')
  await page.getByRole('button',{name:'Добавить приготовление'}).click()
  await expect(page.getByRole('button',{name:'Приготовлено',exact:true})).toBeVisible();await dismiss()
  const composer=groupFor(page.getByRole('button',{name:'Запланировать приготовление'}))
  const actions=groupFor(page.getByRole('button',{name:'Приготовлено',exact:true}))
  const calendar=page.locator('[data-calendar-day][aria-pressed=true]').locator('..')
  const dateToolbar=page.getByLabel('Выбранная дата').locator('../..')
  const selectedDay=page.getByRole('region',{name:'Блюда выбранной даты'})
  for(const width of widths)for(const scale of [100,200]){
    await setSize(width,scale)
    await groupMetrics(composer,'composer',width,scale)
    await groupMetrics(actions,'meal-actions',width,scale)
    const calendarMetrics=()=>calendar.evaluate(el=>{
      const cells=Array.from(el.querySelectorAll<HTMLElement>('[data-calendar-day]')).map(cell=>{
        const box=cell.getBoundingClientRect(),number=cell.firstElementChild!,numberBox=number.getBoundingClientRect()
        const textNodes=Array.from(cell.querySelectorAll('span')).filter(node=>node.childElementCount===0&&node.textContent?.trim())
        const textInside=textNodes.every(node=>{
          const range=document.createRange();range.selectNodeContents(node)
          return Array.from(range.getClientRects()).every(rect=>rect.left>=box.left-1&&rect.right<=box.right+1&&rect.top>=box.top-1&&rect.bottom<=box.bottom+1)
        })
        return {date:cell.dataset.calendarDay,height:box.height,width:box.width,clientWidth:cell.clientWidth,scrollWidth:cell.scrollWidth,
          numberWidth:numberBox.width,font:getComputedStyle(number).fontFamily,fontSize:getComputedStyle(number).fontSize,
          fits:cell.scrollWidth<=cell.clientWidth+1,textInside}
      })
      return {cells,noOverflow:el.scrollWidth<=el.clientWidth+1,columns:getComputedStyle(el).gridTemplateColumns.split(' ').length}
    })
    const verifyCalendar=async(fontCase:string)=>{
      const days=await calendarMetrics()
      results.push({name:'calendar',width,scale,fontCase,...days})
      const failed=days.cells.filter(cell=>cell.height<48||!cell.fits||!cell.textInside)
      const diagnostics=JSON.stringify({width,scale,fontCase,noOverflow:days.noOverflow,failed})
      expect(days.columns,diagnostics).toBe(7);expect(days.cells,diagnostics).toHaveLength(31)
      expect(days.noOverflow,diagnostics).toBe(true);expect(failed,diagnostics).toHaveLength(0)
    }
    await verifyCalendar('default')
    if(width===320&&scale===200){
      // DejaVu Sans at 29.44px used to produce 40.97px bold digits
      // inside a 36–38px content box on Linux; reproduce that fallback
      // even if this browser happens to select a narrower system font.
      const style=await page.addStyleTag({content:'[data-calendar-day]{font-family:"DejaVu Sans",system-ui,sans-serif}'})
      await verifyCalendar('wide system fallback')
      await style.evaluate(el=>{if(el instanceof Element)el.remove()})
    }
    const toolbar=await dateToolbar.evaluate(el=>({fits:el.scrollWidth<=el.clientWidth+1,dateWidth:el.querySelector('input')!.getBoundingClientRect().width,gap:parseFloat(getComputedStyle(el).columnGap)}))
    const dayCard=await selectedDay.evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth}))
    results.push({name:'calendar-toolbar',width,scale,...toolbar,...dayCard})
    expect(await page.getByTestId('calendar-title').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
    expect(toolbar.fits).toBe(true);expect(toolbar.dateWidth).toBeGreaterThanOrEqual(scale===200?200:140);expect(toolbar.gap).toBeGreaterThanOrEqual(8)
    expect(dayCard.shadow).not.toBe('none');expect(dayCard.border).toBe('0px')
    const mealCard=await selectedDay.getByRole('listitem').first().evaluate(el=>({shadow:getComputedStyle(el).boxShadow,border:getComputedStyle(el).borderTopWidth,color:getComputedStyle(el).borderTopColor}))
    expect(mealCard).toEqual({shadow:'none',border:'1px',color:'rgb(213, 221, 206)'})
    await selectedDay.screenshot({path:testInfo.outputPath('day-and-meal-'+width+'-'+scale+'.png')})
    await dateToolbar.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
    await dateToolbar.screenshot({path:testInfo.outputPath('date-toolbar-'+width+'-'+scale+'.png')})
    await calendar.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest'}))
    await calendar.screenshot({path:testInfo.outputPath('calendar-'+width+'-'+scale+'.png')})
  }
  await setSize(widths[0]!,100)
  await page.getByRole('button',{name:'Копировать',exact:true}).click()
  const copy=page.getByRole('form',{name:'Копировать событие'})
  const copyActions=groupFor(copy.getByRole('button',{name:'Создать копию'}))
  for(const width of widths)for(const scale of [100,200]){await setSize(width,scale);await groupMetrics(copyActions,'copy-actions',width,scale)}
  await setSize(widths[0]!,100)
  await copy.getByRole('button',{name:'Отмена'}).click()
  await go('Закупки')
  await page.getByRole('button',{name:'Добавить покупку'}).click()
  await page.getByRole('combobox',{name:'Товар',exact:true}).selectOption({label:'Продукт для проверки интервалов'})
  await page.getByLabel(/Количество/).fill('800')
  await page.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(page.getByRole('button',{name:'Коррекция остатка'})).toBeVisible();await dismiss()
  await page.getByRole('button',{name:'Дни покупок'}).click()
  const stockActions=groupFor(page.getByRole('button',{name:'Коррекция остатка'}))
  const daysGroup=page.getByRole('checkbox',{name:'Пн',exact:true}).locator('../..')
  for(const width of widths)for(const scale of [100,200]){
    await setSize(width,scale);await groupMetrics(stockActions,'stock-actions',width,scale)
    await groupMetrics(daysGroup,'weekdays',width,scale,'label')
    const targets=await daysGroup.getByRole('checkbox').evaluateAll(nodes=>nodes.map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})))
    expect(targets).toHaveLength(7);expect(targets.every(target=>target.width>=48&&target.height>=48)).toBe(true)
  }
  await setSize(widths[0]!,100)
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
