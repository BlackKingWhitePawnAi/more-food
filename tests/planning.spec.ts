import {selectPlannedAction} from './planned-meal-menu-helper'
import {openPlannedEating} from './meal-action-helper'
import {openNewRecipe} from './recipe-header-helper'
import {openCatalogueCreate} from './catalogue-header-helper'
import {openStockGroup,openShoppingSections} from './stock-group-helper'
import {stockLedger} from './stock-ledger-helper'
import {discardChangedDraft} from './question-helper'
import { chooseIngredient, chooseRecipe, recipeTrigger } from './search-select-helper'
import { expect,test } from '@playwright/test'
test('cook plan, shortage, actual purchase, cook and leftover; forecast never spends stock',async({page,isMobile},testInfo)=>{
  test.setTimeout(90000) // Long end-to-end flow performs multiple real IDB transactions and modal cycles.
  if(isMobile)await page.setViewportSize({width:320,height:760})
  const dismiss=async()=>{const close=page.getByRole('button',{name:'Закрыть уведомление'}).first();while(await close.count())await close.click()}
  const success=async(message:string)=>{await expect(page.locator('[data-notification-host]').getByText(message,{exact:true})).toBeVisible();await expect(page.getByRole('status').filter({hasText:message})).toHaveCount(1);await page.getByRole('button',{name:'Закрыть уведомление',description:message,exact:true}).click()}
  const noOverflow=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true)
  const weekdayTargets=async()=>{
    for(const name of ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']){
      const box=await page.getByRole('checkbox',{name,exact:true}).boundingBox()
      expect(box).not.toBeNull();expect(box!.width).toBeGreaterThanOrEqual(48);expect(box!.height).toBeGreaterThanOrEqual(48)
    }
    await noOverflow()
  }
  await page.goto('./');const nav=page.getByRole('navigation',{name:'Основная навигация'}),go=(name:string)=>nav.getByRole('button',{name,exact:true}).click()
  await go('Продукты');await openCatalogueCreate(page,'product');await chooseIngredient(page,'Ингредиент','Гречневая крупа сухая');await page.getByLabel('Название',{exact:true}).fill('Гречка план');await page.getByLabel('Размер упаковки').fill('800');await page.getByRole('button',{name:'Сохранить',exact:true}).click();await expect(page.getByText('Гречка план',{exact:true})).toBeVisible()
  await go('Рецепты');await openNewRecipe(page);await page.getByLabel('Название рецепта').fill('Гречка на два дня');await page.getByLabel('Порции').fill('2');await chooseIngredient(page,'Ингредиент 1','Гречневая крупа сухая','гречка');await chooseIngredient(page,'Товар 1','Гречка план · 800 г');await page.getByRole('combobox',{name:'Единица 1',exact:true}).selectOption('package');await page.getByLabel('Количество 1').fill('1/2');await page.getByRole('button',{name:'Сохранить рецепт'}).click();await expect(page.getByRole('heading',{name:'Гречка на два дня'})).toBeVisible()
  await go('Рацион');await dismiss();await expect(recipeTrigger(page,'Рецепт')).not.toBeVisible();await page.getByRole('button',{name:'Запланировать приготовление',exact:true}).click();await chooseRecipe(page,'Рецепт','Гречка на два дня');await expect(page.getByLabel('Съесть в этот день')).toHaveCount(0);if(isMobile){const repeat=page.getByRole('checkbox',{name:'Повторять как новое приготовление'});await repeat.check();await weekdayTargets();await repeat.uncheck()}await page.getByRole('button',{name:'Добавить приготовление'}).click();await success('Приготовление добавлено в календарь.');await expect(page.getByRole('region',{name:'Блюда выбранной даты'})).toContainText('Запланировано');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0');const sourceDay=await page.getByLabel('Выбранная дата').inputValue();
  const shift=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
  const copyDestination=shift(sourceDay,1),browsedDay=shift(sourceDay,2);
  const sourceDateLabel=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(sourceDay+'T00:00:00Z'))
  const minimizeAndBrowse=async(title:string)=>{
    const dialog=page.getByRole('dialog',{name:title,exact:true})
    await dialog.getByRole('button',{name:'Свернуть',exact:true}).click()
    await expect(dialog).not.toBeVisible()
    await page.getByLabel('Выбранная дата').fill(browsedDay)
    await expect(page.getByLabel('Выбранная дата')).toHaveValue(browsedDay)
    await page.getByRole('button',{name:'Незавершённые операции: 1',exact:true}).click()
    const operations=page.getByRole('region',{name:'Незавершённые операции',exact:true})
    await expect(operations).toContainText(title)
    await operations.getByRole('button',{name:'Продолжить',exact:true}).click()
    await expect(dialog).toBeVisible()
  }
  await selectPlannedAction(page,'Копировать')
  await page.getByLabel('Дата копии').fill(copyDestination)
  await minimizeAndBrowse('Копировать событие')
  const copyPanel=page.getByRole('form',{name:'Копировать событие'})
  await expect(copyPanel.getByTestId('event-source')).toContainText('Гречка на два дня')
  await expect(copyPanel.getByTestId('event-source')).toContainText(sourceDateLabel)
  await expect(copyPanel.getByTestId('event-source')).toContainText('В календаре выбран другой день.')
  await expect(copyPanel.getByLabel('Дата копии')).toHaveValue(copyDestination)
  await copyPanel.getByRole('button',{name:'Создать копию'}).click();await success('Копия добавлена в календарь.');await expect(page.getByRole('button',{name:'Действия события',exact:true})).toHaveCount(1);await selectPlannedAction(page,'Пропустить');await success('Событие пропущено.');await expect(page.getByRole('button',{name:'Действия события',exact:true})).toHaveCount(0);await page.getByLabel('Выбранная дата').fill(sourceDay);await expect(page.getByRole('button',{name:'Действия события',exact:true})).toHaveCount(1);
  await selectPlannedAction(page,'Перенести')
  await page.getByLabel('Новая дата').fill(copyDestination)
  await minimizeAndBrowse('Перенести событие')
  const movePanel=page.getByRole('form',{name:'Перенести событие'})
  await expect(movePanel.getByTestId('event-source')).toContainText('Гречка на два дня')
  await expect(movePanel.getByTestId('event-source')).toContainText(sourceDateLabel)
  await expect(movePanel.getByLabel('Новая дата')).toHaveValue(copyDestination)
  await movePanel.getByRole('button',{name:'Отмена'}).click();await discardChangedDraft(page)
  await expect(movePanel).not.toBeVisible()
  await page.getByLabel('Выбранная дата').fill(sourceDay)
  await expect(page.getByRole('button',{name:'Приготовлено',exact:true})).toBeVisible()
await page.getByRole('button',{name:'Приготовлено',exact:true}).click();await expect(page.locator('[data-notification-host]').getByText(/Не хватает продуктов дома/)).toBeVisible();await expect(page.getByRole('alert').filter({hasText:/Не хватает продуктов дома/})).toHaveCount(1);await page.getByRole('button',{name:'Закрыть уведомление',description:/Не хватает продуктов дома/}).click();await expect(page.getByRole('alert').filter({hasText:/Не хватает продуктов дома/})).toHaveCount(0);await expect(page.getByRole('region',{name:'Календарь рациона'}).getByText(/Не хватает продуктов дома/)).toBeVisible();await noOverflow();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('meal.png'),fullPage:true});await page.getByText('Гречка на два дня',{exact:true}).first().scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath('meal-day.png'),fullPage:true});await go('Закупки');await openShoppingSections(page);await expect(page.getByText('1 уп. · 800 г',{exact:false})).toBeVisible();await expect(page.getByText('Запас пуст.',{exact:false})).toBeVisible();if(isMobile){await page.getByRole('button',{name:'Дни покупок'}).click();await weekdayTargets();await page.getByRole('button',{name:'Закрыть дни покупок'}).click()}await noOverflow();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:testInfo.outputPath('shopping.png')});await page.getByRole('button',{name:'Заполнить форму покупки'}).click();await page.getByRole('button',{name:'Подтвердить покупку'}).click();await success('Покупка добавлена в запасы.');await openStockGroup(page,'Гречка план');await expect(page.getByText('Гречка план · 800 г',{exact:true})).toBeVisible();await expect(page.getByText('Закупок в периоде нет.',{exact:false})).toBeVisible()
  await go('Рацион');const today=await page.getByLabel('Выбранная дата').inputValue();await page.getByLabel(/Годен до для/).fill(today);await page.getByRole('button',{name:'Приготовлено',exact:true}).click();await success('Приготовление подтверждено; сырьё списано.');await expect(page.getByTestId('day-kcal-actual')).toHaveText('0');await expect(page.getByTestId('ready-food-card').getByTestId('ready-food-available')).toHaveText('2 порции');await expect(page.getByRole('region',{name:'Блюда выбранной даты'})).toContainText('Приготовлено');await expect(page.getByRole('heading',{name:'Готовые партии'})).toBeVisible();await expect(page.getByRole('region',{name:'Готовые партии'}).getByText(/^До /).first()).toBeVisible();await openPlannedEating(page);await page.getByRole('combobox',{name:'Партия',exact:true}).click();await expect(page.getByRole('listbox',{name:'Партия'}).getByRole('option')).toHaveCount(1);await page.getByRole('listbox',{name:'Партия'}).getByRole('option',{name:/Гречка на два дня/}).click();await page.getByRole('button',{name:'Запланировать употребление',exact:true}).click();await success('Употребление порции добавлено.');await page.getByRole('button',{name:'Съедено',exact:true}).click();await success('Употребление подтверждено.');await go('Закупки');await openShoppingSections(page);await openStockGroup(page,'Гречка план');await expect(page.getByText('Гречка план · 400 г',{exact:true})).toBeVisible();await expect(page.getByTestId('stock-journal-count')).toHaveText('2');await expect(page.getByText('Списание приготовления ·',{exact:false})).toBeVisible();await page.reload();await go('Закупки');await openShoppingSections(page);await openStockGroup(page,'Гречка план');await expect(page.getByText('Гречка план · 400 г',{exact:true})).toBeVisible();const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth);expect(overflow).toBe(false);await page.getByRole('button',{name:'Добавить покупку',exact:true}).click();await chooseIngredient(page,'Товар','Гречка план');await page.getByRole('dialog',{name:'Добавить покупку'}).getByLabel(/Количество/).fill('200');await page.getByRole('button',{name:'Подтвердить покупку'}).click();await success('Покупка добавлена в запасы.');await openStockGroup(page,'Гречка план');await expect(page.getByText('Гречка план · 200 г',{exact:true})).toBeVisible();await expect(page.getByTestId('stock-journal-count')).toHaveText('3');const beforeUndo=await stockLedger(page);await page.getByRole('listitem').filter({hasText:'0 г → 200 г'}).getByRole('button',{name:'Отменить операцию'}).click();await page.getByRole('dialog',{name:'Отменить ошибочную операцию?'}).getByRole('button',{name:'Отменить операцию'}).click();await success('Обратная операция записана.');await expect(page.getByText('Гречка план · 0 г',{exact:true})).toHaveCount(0);await expect(page.getByText('Гречка план · 200 г',{exact:true})).toHaveCount(0);await expect(page.getByTestId('stock-journal-count')).toHaveText('4');await openStockGroup(page,'Гречка план');await expect(page.getByText('Гречка план · 400 г',{exact:true})).toBeVisible()
  await expect(page.getByRole('listitem').filter({hasText:'Отмена ·'})).toContainText('Гречка план: 200 г → 0 г')
  await expect(page.getByRole('listitem').filter({hasText:'0 г → 200 г'})).toContainText('Покупка ·')
  const afterUndo=await stockLedger(page),untouched=beforeUndo.lots.find(lot=>lot.remainingQty===400000)!,undone=beforeUndo.lots.find(lot=>lot.remainingQty===200000)!
  expect(beforeUndo.lots).toHaveLength(2);expect(beforeUndo.operations).toHaveLength(3)
  expect(afterUndo.lots).toEqual(expect.arrayContaining([untouched,{...undone,remainingQty:0,state:'discarded'}]));expect(afterUndo.lots).toHaveLength(2)
  expect(afterUndo.operations).toHaveLength(4);expect(afterUndo.operations).toEqual(expect.arrayContaining(beforeUndo.operations))
  const purchase=beforeUndo.operations.find(op=>op.kind==='purchase'&&op.lines[0]?.lotId===undone.id)!
  expect(afterUndo.operations.find(op=>op.kind==='reversal')).toMatchObject({referenceId:purchase.id,lines:[{lotId:undone.id,productId:undone.productId,unit:'g',beforeQty:200000,afterQty:0,consumedQty:200000}]})
  await go('Рацион');await page.getByRole('button',{name:'Запланировать приготовление',exact:true}).click()
  const yesterday=await page.evaluate(()=>{const d=new Date();d.setDate(d.getDate()-1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})
  await chooseRecipe(page,'Рецепт','Гречка на два дня')
  await page.getByLabel('Дата',{exact:true}).fill(yesterday);await page.getByRole('button',{name:'Добавить приготовление'}).click();await success('Приготовление добавлено в календарь.')
  await expect(page.getByText('Прошло без подтверждения: 1',{exact:true})).toBeVisible()
  await expect(page.getByLabel('Выбранная дата')).toHaveValue(yesterday);await expect(page.getByRole('region',{name:'Блюда выбранной даты'}).getByText('Просрочено',{exact:true})).toBeVisible()
  await noOverflow()
})
