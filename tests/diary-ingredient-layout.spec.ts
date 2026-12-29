import {expect,test,type Page} from '@playwright/test'
import {chooseIngredient,chooseRecipe} from './search-select-helper'

function facts(page:Page){
 return page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
  const open=indexedDB.open('more-food')
  open.onerror=()=>reject(open.error)
  open.onsuccess=()=>{
   const db=open.result,names=['mealPlans','cookedBatches','stockLots','stockOperations'],tx=db.transaction(names,'readonly')
   const reads=names.map(name=>tx.objectStore(name).getAll())
   tx.oncomplete=()=>{db.close();resolve(reads.map(read=>read.result))}
   tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

test('cooked diary ingredient rows align names and coverage with one explanation on the right',async({page,isMobile},testInfo)=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
 await page.addInitScript(()=>localStorage.setItem('more-food:theme:v1',JSON.stringify({version:1,mode:'light',start:'20:00',end:'07:00'})))
 await page.goto('./')
 const nav=page.getByRole('navigation',{name:'Основная навигация'})
 await nav.getByRole('button',{name:'Рецепты',exact:true}).click()
 await page.getByRole('button',{name:'Добавить рецепт'}).click()
 const dialog=page.getByRole('dialog',{name:'Новый рецепт',exact:true})
 await dialog.getByLabel('Название рецепта').fill('Проверка строк ингредиентов')
 await dialog.getByLabel('Порции').fill('1')
 const items=[['Гречневая крупа сухая','10'],['Перец чёрный молотый','5'],['Соль поваренная','5']] as const
 for(const [index,[name,amount]] of items.entries()){
  if(index)await dialog.getByRole('button',{name:'Добавить ингредиент',exact:true}).click()
  await chooseIngredient(dialog,'Ингредиент '+(index+1),name)
  await dialog.getByLabel('Количество '+(index+1)).fill(amount)
 }
 await dialog.getByRole('button',{name:'Сохранить рецепт'}).click()
 await expect(page.getByRole('heading',{name:'Проверка строк ингредиентов',exact:true})).toBeVisible()
 await nav.getByRole('button',{name:'Рацион',exact:true}).click()
 await page.getByRole('button',{name:'Запланировать приготовление',exact:true}).click()
 await chooseRecipe(page,'Рецепт','Проверка строк ингредиентов')
 await page.getByRole('button',{name:'Добавить приготовление'}).click()
 const planned=page.getByRole('region',{name:'Ингредиенты без выбранного товара'})
 await expect(planned.getByText('0/10 г',{exact:true})).toBeVisible()
 await expect(planned.getByText('0/5 г',{exact:true})).toHaveCount(2)
 await page.getByRole('button',{name:'Приготовлено',exact:true}).click()
 const summary=page.getByTestId('cooked-ingredient-summary')
 await expect(summary).toBeVisible()
 await expect(summary.getByText('0/10 г',{exact:true})).toHaveCount(1)
 await expect(summary.getByText('0/5 г',{exact:true})).toHaveCount(2)
 const notices=page.getByRole('button',{name:'Закрыть уведомление'})
 while(await notices.first().isVisible())await notices.first().click()
 const baseline=await facts(page)
 const question=summary.getByRole('button',{name:'Списание ингредиентов — пояснение'})
 const note=summary.getByRole('note',{name:'Списание ингредиентов — пояснение'})
 for(const width of isMobile?[393,320]:[1280,430,320])for(const scale of [100,200]){
  await page.setViewportSize({width,height:820})
  await page.locator('html').evaluate((el,scale)=>{el.style.fontSize=scale+'%'},scale)
  const measured=await summary.evaluate(el=>{
   const read=(node:Element)=>{const {x,y,width,height}=node.getBoundingClientRect();return {x,y,width,height,right:x+width,bottom:y+height}}
   const rows=[...el.querySelectorAll('small')].map(row=>({row:read(row),name:read(row.firstElementChild!),badge:read(row.lastElementChild!),text:row.textContent}))
   return {rows,question:read(el.querySelector('button')!),summary:read(el),gutter:parseFloat(getComputedStyle(el.querySelector('small')!.parentElement!).rowGap),documentFits:document.documentElement.scrollWidth<=innerWidth+1,summaryFits:el.scrollWidth<=el.clientWidth+1}
  })
  expect(measured.rows).toHaveLength(3)
  expect(measured.documentFits).toBe(true);expect(measured.summaryFits).toBe(true)
  expect(measured.question.width).toBeGreaterThanOrEqual(48);expect(measured.question.height).toBeGreaterThanOrEqual(48)
  expect(measured.gutter).toBe(4)
  for(const [index,row] of measured.rows.entries()){
   expect(row.text).not.toContain('·')
   expect(row.name.x).toBeCloseTo(measured.rows[0]!.name.x,0)
   expect(row.badge.right).toBeCloseTo(measured.rows[0]!.badge.right,0)
   // Enlarged text may deliberately reflow the badge below its name.
   expect(row.name.right<=row.badge.x+1||row.name.bottom<=row.badge.y+1).toBe(true)
   expect(row.badge.right).toBeLessThanOrEqual(measured.question.x+1)
   expect(row.row.right).toBeLessThanOrEqual(measured.summary.right+1)
   if(index)expect(row.row.y-measured.rows[index-1]!.row.bottom).toBeCloseTo(measured.gutter,0)
  }
  await summary.evaluate(el=>el.scrollIntoView({block:'center'}))
  await summary.screenshot({path:testInfo.outputPath('ingredient-summary-'+width+'-'+scale+'.png')})
 }
 await expect(note).toBeHidden()
 if(isMobile)await question.tap()
 else{await question.focus();await page.keyboard.press('Enter')}
 await expect(question).toHaveAttribute('aria-expanded','true')
 await expect(note).toContainText('Списано из запасов «Без марки» / нужно по рецепту.')
 await expect(note).toContainText('Если продуктов не было, недостающее количество не списано.')
 const popup=await note.boundingBox()
 expect(popup).not.toBeNull();expect(popup!.x).toBeGreaterThanOrEqual(0);expect(popup!.x+popup!.width).toBeLessThanOrEqual(321)
 expect(popup!.y).toBeGreaterThanOrEqual(0);expect(popup!.y+popup!.height).toBeLessThanOrEqual(821)
 await page.keyboard.press('Escape')
 await expect(note).toBeHidden()
 expect(await facts(page)).toEqual(baseline)
 await page.reload()
 await expect(summary.getByText('0/10 г',{exact:true})).toBeVisible()
 expect(await facts(page)).toEqual(baseline)
})
