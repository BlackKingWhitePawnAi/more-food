import {test,expect,type Page} from '@playwright/test'
import {chooseIngredient} from './search-select-helper'
import {openShoppingSection} from './stock-group-helper'

test.use({timezoneId:'Asia/Yekaterinburg'})
const past='2026-12-28',today='2026-12-29',stamp='2026-12-28T19:30:00Z'
async function seed(page:Page,history=false){
 await page.clock.setFixedTime(new Date(stamp));await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(({history,past})=>new Promise<void>((resolve,reject)=>{
  const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{
   const db=r.result,tx=db.transaction(['ingredients','products','stockLots','stockOperations'],'readwrite')
   tx.objectStore('ingredients').add({id:'sections-i',name:'Тестовая крупа',nameNormalized:'тестовая крупа',aliases:[],source:'manual',baseUnit:'g'})
   tx.objectStore('products').add({id:'sections-p',ingredientId:'sections-i',name:'Тестовый продукт',source:'manual',packageUnit:'g',packageQty:100000,purchaseMode:'packaged',updatedAt:'2026-12-28T00:00:00Z'})
   if(history){
    const receipt=(key:string,qty:number,remaining:number,at:string,home=false)=>{
     const id='purchase:'+key,date=past
     tx.objectStore('stockLots').add({id,productId:'sections-p',unit:'g',state:'active',initialQty:qty,remainingQty:remaining,purchasedOn:date})
     tx.objectStore('stockOperations').add({id,kind:'purchase',occurredAt:at,idempotencyKey:key,referenceId:id,intent:JSON.stringify([home?'existing-stock':'purchase','sections-p',qty,'g',date,null]),lines:[{lotId:id,productId:'sections-p',unit:'g',beforeQty:0,afterQty:qty,consumedQty:0}],...(home?{note:'Запас дома'}:{})})
    }
    receipt('section-old',100000,100000,'2026-12-28T18:59:59Z') // 23:59:59 on Dec 28
    receipt('section-blocked',200000,150000,'2026-12-28T17:00:00Z')
    receipt('section-new',300000,300000,'2026-12-28T19:00:00Z',true) // 00:00 Dec 29 although UTC date still Dec 28
    tx.objectStore('stockOperations').add({id:'adjust:section-blocked',kind:'adjust',occurredAt:'2026-12-28T19:10:00Z',referenceId:'purchase:section-blocked',idempotencyKey:'section-adjust',intent:'adjust',lines:[{lotId:'purchase:section-blocked',productId:'sections-p',unit:'g',beforeQty:200000,afterQty:150000,consumedQty:50000}]})
   }
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{history,past})
 await page.reload();await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Закупки',exact:true}).click()
}
async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
 const r=indexedDB.open('more-food');r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result,names=['stockLots','stockOperations','mealPlans','settings'],tx=db.transaction(names,'readonly'),rows=names.map(n=>[n,tx.objectStore(n).getAll()] as const)
 tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,v])=>[n,v.result])))};tx.onerror=()=>{db.close();reject(tx.error)}}
}))}

function disclosure(page:Page,name:string){return page.getByRole('region',{name,exact:true}).getByRole('button',{name,exact:true})}

test('shopping starts collapsed; full header, independent settings and single receipt flow preserve stock provenance',async({page,isMobile})=>{
 await seed(page)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 const shopping=page.getByRole('region',{name:'Закупки и запасы'})
 for(const name of ['План закупок','В наличии','История запасов'])await expect(disclosure(page,name)).toHaveAttribute('aria-expanded','false')
 await expect(shopping.getByRole('button',{name:'Добавить покупку',exact:true})).toHaveCount(1)
 await expect(shopping.getByRole('heading',{name:'Покупки',exact:true})).toHaveCount(0)
 await expect(shopping.getByRole('button',{name:'Добавить запас дома'})).toHaveCount(0)
 const before=await records(page),plan=disclosure(page,'План закупок'),settings=shopping.getByRole('button',{name:'Дни покупок',exact:true})
 // Hit blank space near the header edge instead of the text or chevron.
 await plan.click({position:{x:4,y:4}});await expect(plan).toHaveAttribute('aria-expanded','true')
 await plan.focus();await page.keyboard.press('Space');await expect(plan).toHaveAttribute('aria-expanded','false')
 await settings.click();const settingsDialog=page.getByRole('dialog',{name:'Дни покупок'})
 await expect(settingsDialog.getByRole('checkbox')).toHaveCount(7)
 await settingsDialog.getByRole('button',{name:'Готово'}).click();await expect(settingsDialog).toHaveCount(0);await expect(plan).toHaveAttribute('aria-expanded','false')
 expect(await records(page)).toEqual(before)
 expect(await plan.evaluate(el=>{const b=el.getBoundingClientRect();return b.width>=48&&b.height>=48&&!el.querySelector('button')})).toBe(true)
 await shopping.getByRole('button',{name:'Добавить покупку',exact:true}).click()
 const receipt=page.getByRole('dialog',{name:'Добавить покупку'})
 await chooseIngredient(receipt,'Товар','Тестовый продукт')
 await receipt.getByLabel(/^Количество/).fill('250')
 await receipt.getByRole('button',{name:'Подтвердить покупку'}).click();await expect(receipt).toHaveCount(0)
 await shopping.getByRole('button',{name:'Добавить покупку',exact:true}).click()
 await receipt.getByRole('group',{name:'Источник запаса'}).getByRole('button',{name:'Запас дома',exact:true}).click()
 await chooseIngredient(receipt,'Товар','Тестовый продукт');await expect(receipt.getByLabel('Количество (г)',{exact:true})).toHaveValue('')
 await receipt.getByLabel('Количество (г)',{exact:true}).fill('125');await receipt.getByRole('button',{name:'Подтвердить запас дома'}).click();await expect(receipt).toHaveCount(0)
 const after=await records(page);expect(after.stockLots).toHaveLength(2);expect(after.stockOperations).toHaveLength(2)
 expect(after.stockOperations!.filter(op=>op.note==='Запас дома')).toHaveLength(1)
 expect(after.stockLots).toEqual(expect.arrayContaining([expect.objectContaining({initialQty:250000}),expect.objectContaining({initialQty:125000})]))
 expect(after.mealPlans).toEqual(before.mealPlans)
 await shopping.getByRole('button',{name:'Импорт чека',exact:true}).click();const importer=page.getByRole('dialog',{name:'Импорт чека'})
 await expect(importer).toBeVisible();await importer.getByRole('button',{name:'Закрыть диалог',exact:true}).click();await expect(importer).toHaveCount(0)
 expect(await records(page)).toEqual(after)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})

test('stock history displays one local civil day, supports older dates and uses entire ledger for undo eligibility',async({page,isMobile})=>{
 await seed(page,true)
 if(isMobile){await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})}
 const before=await records(page),journal=await openShoppingSection(page,'История запасов'),date=journal.getByLabel('Дата истории запасов')
 await expect(date).toHaveValue(today);await expect(journal.getByTestId('stock-journal-count')).toHaveText('2')
 await expect(journal.getByRole('listitem')).toHaveCount(2)
 await expect(journal.getByText(/Коррекция ·/)).toBeVisible();await expect(journal.getByText(/Запас дома ·/)).toBeVisible()
 await expect(journal.getByRole('button',{name:'Следующий день истории'})).toBeDisabled()
 await journal.getByRole('button',{name:'Предыдущий день истории'}).click();await expect(date).toHaveValue(past)
 await expect(journal.getByTestId('stock-journal-count')).toHaveText('2');await expect(journal.getByRole('listitem')).toHaveCount(2)
 const blocked=journal.getByRole('listitem').filter({hasText:'0 г → 200 г'}),eligible=journal.getByRole('listitem').filter({hasText:'0 г → 100 г'})
 await expect(blocked.getByRole('button',{name:'Отменить операцию',exact:true})).toHaveCount(0)
 await expect(eligible.getByRole('button',{name:'Отменить операцию',exact:true})).toBeVisible()
 const help=blocked.getByRole('button',{name:'Почему нельзя отменить операцию — пояснение'}),note=blocked.getByRole('note',{name:'Почему нельзя отменить операцию — пояснение'})
 await help.click();await expect(note).toHaveText('Остаток партии изменился; внесите новую корректировку.');await page.keyboard.press('Escape')
 await date.fill('2026-12-27');await expect(journal.getByTestId('stock-journal-count')).toHaveText('0');await expect(journal.getByText('Нет операций за выбранный день.')).toBeVisible()
 await journal.getByRole('button',{name:'Сегодня',exact:true}).click();await expect(date).toHaveValue(today);expect(await records(page)).toEqual(before)
 // Following today crosses midnight; a deliberately chosen past day remains pinned.
 await page.clock.setFixedTime(new Date('2026-12-29T19:01:00Z'));await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 await expect(date).toHaveValue('2026-12-30');await expect(journal.getByTestId('stock-journal-count')).toHaveText('0')
 await date.fill(past);await page.clock.setFixedTime(new Date('2026-12-30T19:01:00Z'));await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
 await expect(date).toHaveValue(past);expect(await records(page)).toEqual(before)
 await eligible.getByRole('button',{name:'Отменить операцию',exact:true}).click()
 await page.getByRole('dialog',{name:'Отменить ошибочную операцию?'}).getByRole('button',{name:'Отменить операцию',exact:true}).click()
 await expect(eligible.getByRole('button',{name:'Отменить операцию',exact:true})).toHaveCount(0)
 await journal.getByRole('button',{name:'Сегодня',exact:true}).click();await expect(date).toHaveValue('2026-12-31');await expect(journal.getByRole('listitem')).toHaveCount(1)
 await expect(journal.getByText(/Отмена ·/)).toBeVisible()
 expect((await records(page)).stockOperations).toHaveLength(5)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})
