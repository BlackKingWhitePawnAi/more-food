import {openShoppingSections} from './stock-group-helper'
import {expect,test,type Page} from '@playwright/test'

const day='2026-12-28',time=day+'T12:00:00Z'
const cases=[
 {id:'full-g',name:'Полное покрытие г',unit:'g',need:5000,stock:100000},
 {id:'full-ml',name:'Полное покрытие мл',unit:'ml',need:5000,stock:5000,unknown:true},
 {id:'full-pcs',name:'Полное покрытие шт',unit:'pcs',need:2000,stock:3000,brand:true},
 {id:'reserved',name:'Запас с резервом',unit:'g',need:5000,stock:100000,reserved:98000},
 {id:'fraction-g',name:'Дробный дефицит г',unit:'g',need:5000,stock:4999},
 {id:'fraction-ml',name:'Дробный дефицит мл',unit:'ml',need:5000,stock:4999,unknown:true},
 {id:'fraction-pcs',name:'Дробный дефицит шт',unit:'pcs',need:5000,stock:4999},
 {id:'expired',name:'Просроченный запас',unit:'g',need:1000,stock:10000,expired:true},
 {id:'projected',name:'Запланированный товар',unit:'g',need:100000,stock:0,projected:true},
 {id:'unknown-amount',name:'Неизвестное количество',unit:'g',stock:0},
] as const

async function records(page:Page){
 return page.evaluate(()=>new Promise<Record<string,unknown[]>>((resolve,reject)=>{
  const request=indexedDB.open('more-food');request.onerror=()=>reject(request.error);request.onsuccess=()=>{
   const db=request.result,names=['products','stockLots','stockOperations','mealPlans'],tx=db.transaction(names,'readonly'),rows=names.map(n=>[n,tx.objectStore(n).getAll()] as const)
   tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,r])=>[n,r.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }))
}

test('shopping shows only meaningful exact needs and aligns both summary cards with untouched stock and history',async({page,isMobile})=>{
 await page.clock.setFixedTime(new Date(time))
 if(isMobile)await page.setViewportSize({width:320,height:800})
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await page.evaluate(({cases,day,time})=>new Promise<void>((resolve,reject)=>{
  const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
   const db=open.result,tx=db.transaction(['ingredients','products','stockLots','mealPlans'],'readwrite')
   const ingredients=tx.objectStore('ingredients'),products=tx.objectStore('products'),stock=tx.objectStore('stockLots'),meals=tx.objectStore('mealPlans')
   const unknown={known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false},perServing={kcal:unknown,proteinG:unknown,fatG:unknown,carbsG:unknown}
   const items=[]
   for(const c of cases){
    const id='compact-'+c.id,productId='brand' in c||'projected' in c?'compact-product-'+c.id:'generic-ingredient:'+id,lotId='compact-lot-'+c.id
    ingredients.add({id,name:c.name,nameNormalized:c.name.toLowerCase(),aliases:[],source:'manual',baseUnit:c.unit})
    if(c.stock||'projected' in c){
     products.add({id:productId,ingredientId:id,name:c.name+('brand' in c||'projected' in c?' · Бренд':' · Без марки'),source:'manual',updatedAt:time,purchaseMode:'projected' in c?'packaged':'loose',packageUnit:c.unit,...('projected' in c?{packageQty:500000,shelfLifeDays:7}:{})})
     if(c.stock)stock.add({id:lotId,productId,unit:c.unit,remainingQty:c.stock,initialQty:c.stock,purchasedOn:'2026-12-27',state:'active',...('unknown' in c?{}:{expiresOn:'expired' in c?'2026-12-27':'2027-01-05'})})
    }
    const item={ingredientId:id,normalizedUnit:c.unit,...('need' in c?{normalizedQty:c.need}:{})};items.push(item)
    if('reserved' in c)meals.add({id:'compact-reservation',date:day,status:'planned',cookServings:0,eatServings:1,directProduct:{lotId,productId,ingredientId:id,quantity:c.reserved,unit:c.unit},snapshot:{title:'Резерв',servings:1,items:[{ingredientId:id,productId,normalizedQty:c.reserved,normalizedUnit:c.unit}],perServing}})
    if('projected' in c)meals.add({id:'compact-specific',date:day,status:'planned',recipeId:'compact-specific-recipe',batchId:'compact-specific',cookServings:1,eatServings:0,snapshot:{title:'Конкретный товар',servings:1,items:[{ingredientId:id,productId,normalizedQty:300000,normalizedUnit:c.unit}],perServing}})
   }
   meals.add({id:'compact-main',date:day,status:'planned',recipeId:'compact-recipe',batchId:'compact-main',cookServings:1,eatServings:0,snapshot:{title:'Тестовый рецепт',servings:1,items,perServing}})
   tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>{db.close();reject(tx.error)}
  }
 }),{cases,day,time})
 const before=await records(page)
 await page.reload();await page.getByRole('navigation',{name:'Основная навигация'}).getByRole('button',{name:'Закупки',exact:true}).click();await openShoppingSections(page)
 const needs=page.getByRole('region',{name:'Ингредиенты без выбранного товара'})
 const days=needs.locator('details').filter({has:page.getByText('Что нужно по дням',{exact:true})})
 const row=(name:string)=>days.getByRole('listitem').filter({hasText:name+' · '})
 for(const [name,qty] of [['Полное покрытие г','5 г'],['Полное покрытие мл','5 мл'],['Полное покрытие шт','2 шт.']]){
  const card=row(name!);await expect(card).toContainText(name+' · '+qty)
  await expect(card.getByText(/Не хватает сейчас|В наличии из необходимого/)).toHaveCount(0)
 }
 await expect(row('Полное покрытие г').getByText('Хватает',{exact:true})).toBeVisible()
 await expect(row('Полное покрытие мл').getByText('Хватает',{exact:true})).toBeVisible()
 await expect(row('Полное покрытие мл')).toContainText('Проверьте свежесть: 5 мл без срока')
 await expect(row('Полное покрытие шт').getByText('Хватает при выборе товара',{exact:true})).toBeVisible()
 await expect(row('Полное покрытие шт')).toContainText('Нужно выбрать товар: 2 шт.')
 await expect(row('Запас с резервом').getByText('2/5 г',{exact:true})).toBeVisible()
 await expect(row('Запас с резервом')).toContainText('В наличии из необходимого: 2/5 г')
 await expect(row('Запас с резервом')).toContainText('Не хватает сейчас: 3 г')
 for(const [name,unit] of [['Дробный дефицит г','г'],['Дробный дефицит мл','мл'],['Дробный дефицит шт','шт.']]){
  const card=row(name!);await expect(card.getByText('4,999/5 '+unit,{exact:true})).toBeVisible()
  await expect(card).toContainText('Не хватает сейчас: 0,001 '+unit)
  await expect(card.getByText('Докупить: 0,001 '+unit,{exact:true})).toBeVisible()
 }
 await expect(row('Дробный дефицит мл')).toContainText('Проверьте свежесть: 4,999 мл без срока')
 await expect(row('Просроченный запас')).toContainText('Не хватает сейчас: 1 г')
 await expect(row('Просроченный запас').getByText(/В наличии из необходимого/)).toHaveCount(0)
 await expect(row('Запланированный товар')).toContainText('Не хватает сейчас: 100 г · из ещё не купленного по плану 100 г')
 await expect(row('Запланированный товар')).toContainText('Хватает после покупки и выбора товара')
 await expect(row('Запланированный товар').getByText(/В наличии из необходимого/)).toHaveCount(0)
 await expect(page.getByText('Неполное или неверное количество.',{exact:false})).toBeVisible()
 await expect(page.getByText('Срок годности истёк. Этот запас не учитывается.',{exact:false})).toBeVisible()
 await expect(needs.getByText(/Не хватает сейчас: 0 (г|мл|шт)/)).toHaveCount(0)
 const plan=page.getByTestId('shopping-plan-metric'),balance=page.getByTestId('shopping-stock-metric')
 await expect(plan.locator('strong')).toHaveText('1')
 await expect(plan.getByText('Докупить ингредиенты: 5',{exact:true})).toBeVisible()
 await expect(balance.locator('strong')).toHaveText('7')
 await expect(plan).not.toContainText('поз.')
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await expect.poll(()=>plan.evaluate((el)=>{
  const a=[...el.children],b=[...el.parentElement!.children[1]!.children]
  return a.slice(0,3).every((node,i)=>Math.abs(node.getBoundingClientRect().top-b[i]!.getBoundingClientRect().top)<=1)
 })).toBe(true)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 await expect(page.getByTestId('stock-journal-count')).toHaveText('0')
 expect(await records(page)).toEqual(before)
})
