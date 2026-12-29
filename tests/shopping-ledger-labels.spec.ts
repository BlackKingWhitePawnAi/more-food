import {openShoppingSections} from './stock-group-helper'
import { expect, test } from '@playwright/test'

test('journal distinguishes recorded home stock and direct eating from actual purchase', async ({page,isMobile})=>{
  await page.clock.setFixedTime(new Date('2026-12-27T12:00:00'))
  await page.goto('./')
  const nav=page.getByRole('navigation',{name:'Основная навигация'})
  await nav.getByRole('button',{name:'Закупки',exact:true}).click();await openShoppingSections(page)
  await expect(page.getByRole('heading',{name:'В наличии'})).toBeVisible()
  // Canonical persisted records from the new core: an actual home-stock
  // receipt, direct consumption of one lot, and an independent purchase.
  const write=await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result,date='2026-12-27',time=date+'T09:00:00.000Z',productId='ledger-product',ingredientId='ledger-ingredient'
      const tx=db.transaction(['ingredients','products','stockLots','stockOperations','mealPlans'],'readwrite')
      tx.onerror=()=>{db.close();reject(tx.error)}
      tx.oncomplete=()=>{db.close();resolve()}
      tx.objectStore('ingredients').add({id:ingredientId,name:'Йогурт для журнала',nameNormalized:'йогурт для журнала',aliases:[],baseUnit:'g',source:'manual'})
      tx.objectStore('products').add({id:productId,ingredientId,name:'Йогурт готовый',source:'manual',purchaseMode:'loose',packageUnit:'g',updatedAt:time})
      const receipt=(key:string,initialQty:number,remainingQty:number,home:boolean)=>{
        const id='purchase:'+key
        tx.objectStore('stockLots').add({id,productId,unit:'g',initialQty,remainingQty,purchasedOn:date,state:'active'})
        tx.objectStore('stockOperations').add({id,kind:'purchase',occurredAt:time,referenceId:id,idempotencyKey:key,lines:[{lotId:id,productId,unit:'g',beforeQty:0,afterQty:initialQty,consumedQty:0}],intent:JSON.stringify([home?'existing-stock':'purchase',productId,initialQty,'g',date,null]),...(home?{note:'Запас дома'}:{})})
      }
      receipt('ledger-home',600_000,400_000,true)
      receipt('ledger-purchase',300_000,300_000,false)
      const meal='ledger-direct',operation='eat-stock:'+meal,lotId='purchase:ledger-home',unknown={known:0,status:'unknown',estimated:false,knownItems:0,missingItems:1}
      tx.objectStore('mealPlans').add({id:meal,date,actualDate:date,status:'cooked',cookServings:0,eatServings:1,directProduct:{lotId,productId,ingredientId,quantity:200_000,unit:'g'},snapshot:{title:'Йогурт готовый',servings:1,items:[{productId,ingredientId,normalizedQty:200_000,normalizedUnit:'g'}],perServing:{kcal:unknown,proteinG:unknown,fatG:unknown,carbsG:unknown}}})
      tx.objectStore('stockOperations').add({id:operation,kind:'consume',referenceId:meal,occurredAt:time,idempotencyKey:operation,intent:operation,lines:[{lotId,productId,unit:'g',beforeQty:600_000,afterQty:400_000,consumedQty:200_000}]})
    }
  }))
  void write
  await page.reload()
  await nav.getByRole('button',{name:'Закупки',exact:true}).click();await openShoppingSections(page)
  const group=page.getByTestId('stock-product-group').filter({has:page.getByRole('heading',{name:'Йогурт готовый',exact:true})})
  await expect(group).toHaveCount(1)
  await expect(group.locator('summary').getByText('700 г',{exact:true})).toBeVisible()
  await expect(group).not.toHaveAttribute('open','')
  await expect(group.getByText('Йогурт готовый · 400 г',{exact:true})).not.toBeVisible()
  await group.locator('summary').focus();await page.keyboard.press('Enter')
  await expect(group).toHaveAttribute('open','')
  const home=page.getByRole('listitem').filter({has:page.getByText('Йогурт готовый · 400 г',{exact:true})})
  const bought=page.getByRole('listitem').filter({has:page.getByText('Йогурт готовый · 300 г',{exact:true})})
  await expect(home).toContainText('Добавлено')
  await expect(home).not.toContainText('Куплено')
  await expect(bought).toContainText('Куплено')
  await expect(page.getByTestId('stock-journal-count')).toHaveText('3')
  const journal=page.getByRole('region',{name:'История запасов'})
  await expect(page.getByRole('button',{name:/^(Показать|Скрыть) журнал/})).toHaveCount(0)
  await expect(journal.getByRole('listitem')).toHaveCount(3)
  const homeReceipt=page.getByRole('listitem').filter({hasText:'0 г → 600 г'})
  const purchase=page.getByRole('listitem').filter({hasText:'0 г → 300 г'})
  const direct=page.getByRole('listitem').filter({hasText:'600 г → 400 г'})
  await expect(homeReceipt).toContainText('Запас дома ·')
  await expect(homeReceipt).not.toContainText('Покупка ·')
  await expect(purchase).toContainText('Покупка ·')
  await expect(direct).toContainText('Употребление ·')
  await expect(direct).not.toContainText('Списание приготовления')
  await expect(direct.getByRole('button',{name:'Отменить операцию',exact:true})).toHaveCount(0)
  await expect(homeReceipt.getByRole('button',{name:'Отменить операцию',exact:true})).toHaveCount(0)
  if(isMobile){await page.setViewportSize({width:320,height:800});await page.addStyleTag({content:'html{font-size:200%}'})}
  const explanation='Почему нельзя отменить операцию — пояснение'
  const help=direct.getByRole('button',{name:explanation}),note=direct.getByRole('note',{name:explanation})
  await expect(note).toBeHidden()
  await help.focus();await page.keyboard.press('Enter')
  await expect(note).toBeVisible();await expect(note).toHaveText('Запись о еде нельзя отменить через историю запасов.')
  expect(await note.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&b.top>=0&&b.bottom<=innerHeight+1})).toBe(true)
  await page.keyboard.press('Escape');await expect(note).toBeHidden()
  const homeHelp=homeReceipt.getByRole('button',{name:explanation}),homeNote=homeReceipt.getByRole('note',{name:explanation})
  await homeHelp.click();await expect(homeNote).toBeVisible();await expect(homeNote).toHaveText('Остаток партии изменился; внесите новую корректировку.')
  await page.keyboard.press('Escape');await expect(homeNote).toBeHidden()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
  await expect(purchase.getByRole('button',{name:explanation})).toHaveCount(0)
  await expect(purchase.getByRole('button',{name:'Отменить операцию',exact:true})).toBeVisible()
  await purchase.getByRole('button',{name:'Отменить операцию',exact:true}).click()
  await page.getByRole('dialog',{name:'Отменить ошибочную операцию?'}).getByRole('button',{name:'Отменить операцию',exact:true}).click()
  await expect(page.getByTestId('stock-journal-count')).toHaveText('4')
  await expect(page.getByText('Йогурт готовый · 0 г',{exact:true})).toHaveCount(0)
  await expect(group.locator('summary').getByText('400 г',{exact:true})).toBeVisible()
  await expect(page.getByRole('listitem').filter({hasText:'300 г → 0 г'})).toBeVisible()
  await expect(home).toContainText('Добавлено')
  await expect(homeReceipt).toContainText('Запас дома ·')
  await expect(direct).toContainText('600 г → 400 г')
  await page.reload();await nav.getByRole('button',{name:'Закупки',exact:true}).click();await openShoppingSections(page)
  await expect(group.locator('summary').getByText('400 г',{exact:true})).toBeVisible()
  await expect(group).not.toHaveAttribute('open','')
})
