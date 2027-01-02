import {readFile} from 'node:fs/promises'
import {expect,test,type Page,type Route} from '@playwright/test'
import {presentBarcode} from './barcode-camera-helper'
import {chooseIngredient} from './search-select-helper'
import {discardChangedDraft} from './question-helper'

const code='4640164718685',other='4601234567893'
const api='https://world.openfoodfacts.org/api/v3.6/product/**'
const cors={'access-control-allow-origin':'*','access-control-allow-headers':'X-User-Agent, Accept','access-control-allow-methods':'GET, OPTIONS'}
const found={status:'success',product:{code,product_name_ru:'Индейка тест',brands:'Бренд тест',product_quantity:500,product_quantity_unit:'g',quantity:'500 г',
  nutrition:{input_sets:[{source:'packaging',preparation:'as_sold',per:'100g',per_quantity:100,per_unit:'g',nutrients:{'energy-kcal':{value:120,unit:'kcal'},proteins:{value:22,unit:'g'},fat:{value:3,unit:'g'},carbohydrates:{value:0,unit:'g'}}}]}}}
async function response(route:Route,status:number,body:unknown){
 if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
 return route.fulfill({status,headers:cors,json:body})
}
async function read(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
 const open=indexedDB.open('more-food');open.onerror=()=>reject(open.error);open.onsuccess=()=>{
  const db=open.result,names=['products','stockLots','stockOperations','mealPlans','photos'],tx=db.transaction(names,'readonly'),r=names.map(name=>tx.objectStore(name).getAll())
  tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(names.map((n,i)=>[n,r[i]!.result])))};tx.onerror=()=>{db.close();reject(tx.error)}
 }
}))}
async function open(page:Page,gtin=code){
 await page.goto('./');await expect(page.getByRole('button',{name:'Открыть сканер'})).toBeEnabled()
 await presentBarcode(page,gtin);await page.getByRole('button',{name:'Открыть сканер'}).click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
 await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText('GTIN: '+gtin)
 return scanner
}
async function mockFound(page:Page,body=found){
 const get:string[]=[]
 await page.route(api,async route=>{
  if(route.request().method()==='GET'){
   get.push(route.request().url());expect(route.request().postData()).toBeNull()
  }
  await response(route,200,body)
 })
 return get
}

for(const intent of ['Купить'] as const){
 test('automatic OFF miss → '+intent+' reviews data once, saves card, then explicitly records quantity',async({page,isMobile})=>{
  if(isMobile)await page.setViewportSize({width:320,height:760})
  const get=await mockFound(page),scanner=await open(page),before=await read(page)
  const preview=scanner.getByRole('region',{name:'Черновик Open Food Facts'})
  await expect(preview).toContainText('Индейка тест')
  expect(get).toHaveLength(1);expect(new URL(get[0]!).pathname).toBe('/api/v3.6/product/'+code+'.json')
  await expect(scanner.getByRole('button',{name:'Добавить товар',exact:true})).toBeEnabled()
  await expect(scanner.getByRole('button',{name:'Купить',exact:true})).toBeEnabled()
  await expect(scanner.getByRole('button',{name:'Записать в дневник',exact:true})).toBeEnabled()
  await expect(preview.getByRole('checkbox')).toHaveCount(0)
  await scanner.getByRole('button',{name:intent,exact:true}).click()
  const form=page.getByRole('dialog',{name:'Новый товар',exact:true})
  await expect(form.getByLabel('Название',{exact:true})).toHaveValue('Индейка тест')
  await expect(form.getByLabel('Размер упаковки')).toHaveValue('500')
  expect(await read(page)).toEqual(before)
  await form.getByRole('button',{name:'Отмена',exact:true}).click()
  const question=page.getByRole('dialog',{name:'Закрыть без сохранения?'})
  await question.getByRole('button',{name:'Продолжить редактирование'}).click()
  await expect(form.getByLabel('Название',{exact:true})).toHaveValue('Индейка тест')
  await form.getByRole('button',{name:'Отмена',exact:true}).click()
  await discardChangedDraft(page)
  await expect(preview).toContainText('Индейка тест');expect(get).toHaveLength(1)
  expect(await read(page)).toEqual(before)
  await scanner.getByRole('button',{name:intent,exact:true}).click()
  await chooseIngredient(form,'Ингредиент','Куриная грудка сырая')
  await form.getByRole('button',{name:'Сохранить',exact:true}).click()
  const action=page.getByRole('dialog',{name:'Добавить покупку',exact:true})
  await expect(action).toBeVisible()
  const saved=await read(page)
  expect(saved.products).toHaveLength(before.products!.length+1)
  expect(saved.products![0]).toMatchObject({source:'off',gtin14:'0'+code,sourceId:code,fieldSources:{name:'off',package:'off',kcal:'off'},nutrition:{kcal:120,carbsG:0}})
  expect(saved.stockLots).toEqual(before.stockLots);expect(saved.mealPlans).toEqual(before.mealPlans)
  await action.getByRole('textbox',{name:/Количество/}).fill('125')
  await action.getByRole('button',{name:'Подтвердить покупку'}).click()
  await expect(scanner.getByRole('button',{name:'Купил',exact:true})).toBeVisible()
  const end=await read(page)
  expect(end.products).toHaveLength(1);expect(get).toHaveLength(1)
  expect(end.stockLots).toHaveLength(1);expect(end.stockLots![0]).toMatchObject({remainingQty:125000});expect(end.stockOperations).toHaveLength(1);expect(end.mealPlans).toEqual(before.mealPlans)
  await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
  await presentBarcode(page,code);await page.getByRole('button',{name:'Открыть сканер'}).click()
  await expect(scanner.getByRole('heading',{name:'Товар найден',exact:true})).toBeVisible()
  expect(get).toHaveLength(1)
 })
}

test('OFF 404 can be reviewed manually and canceled without records',async({page})=>{
 const calls:string[]=[]
 await page.route(api,route=>{if(route.request().method()==='GET')calls.push(route.request().url());return response(route,404,{status:'failure'})})
 const scanner=await open(page,other),before=await read(page)
 await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(/товар не найден/i)
 await scanner.getByRole('button',{name:'Купить',exact:true}).click()
 const form=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await expect(form.getByLabel('Название',{exact:true})).toHaveValue('')
 await expect(form.getByLabel('Размер упаковки')).toHaveValue('')
 await form.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(scanner.getByRole('button',{name:'Купить',exact:true})).toBeEnabled()
 expect(await read(page)).toEqual(before);expect(calls).toHaveLength(1)
})

test('delayed OFF lookup is cancelled by new scan; stale answer cannot replace current code',async({page})=>{
 let release!:()=>void,seen!:()=>void
 const gate=new Promise<void>(r=>{release=r}),started=new Promise<void>(r=>{seen=r})
 const calls:string[]=[]
 await page.route(api,async route=>{
  if(route.request().method()==='OPTIONS')return response(route,204,{})
  calls.push(route.request().url());seen();await gate;await response(route,200,found).catch(()=>{})
 })
 const scanner=await open(page),before=await read(page)
 try{
  await started;await expect(scanner.getByRole('button',{name:'Отменить онлайн-поиск'})).toBeVisible()
  await presentBarcode(page,other);await scanner.getByRole('button',{name:'Сканировать ещё'}).click()
  await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText(other)
 }finally{release()}
 await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toHaveCount(0)
 await expect(scanner.getByRole('button',{name:'Купить',exact:true})).toBeEnabled()
 expect(await read(page)).toEqual(before);expect(calls).toHaveLength(1)
})

test('partial OFF draft has no invented package or nutrition; manual decline does not write or requery',async({page})=>{
 const incomplete={status:'success',product:{code,product_name_ru:'Индейка без фасовки'}} as typeof found
 const calls=await mockFound(page,incomplete),scanner=await open(page),before=await read(page)
 await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toContainText('Индейка без фасовки')
 await scanner.getByRole('button',{name:'Записать в дневник',exact:true}).click()
 const action=page.getByRole('dialog',{name:'Записать в дневник',exact:true})
 await expect(action.getByLabel('Название',{exact:true})).toHaveValue('Индейка без фасовки')
 await expect(action.getByLabel('Количество',{exact:true})).toHaveValue('')
 await expect(action.getByRole('slider')).toHaveCount(0)
 await expect(action.getByLabel('Единица и база КБЖУ')).toHaveValue('')
 await action.getByLabel('Количество',{exact:true}).fill('50')
 await action.getByRole('button',{name:'Отмена',exact:true}).click()
 await discardChangedDraft(page)
 const product=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await scanner.getByRole('button',{name:'Без данных OFF'}).click()
 await expect(product.getByLabel('Название',{exact:true})).toHaveValue('')
 await product.getByRole('button',{name:'Отмена',exact:true}).click()
 expect(await read(page)).toEqual(before);expect(calls).toHaveLength(1)
})

test('offline rescan keeps manual actions and no network retry',async({page,context})=>{
 const calls:string[]=[]
 await page.route(api,route=>{if(route.request().method()==='GET')calls.push(route.request().url());return response(route,404,{status:'failure'})})
 const scanner=await open(page),before=await read(page)
 await expect(scanner.getByTestId('scanner-off-outcome')).toContainText(/товар не найден/i)
 await expect(page.getByTestId('pwa-status')).toHaveText('Офлайн-доступ готов',{timeout:30000})
 await context.setOffline(true)
 await expect(page.getByTestId('pwa-status')).toHaveText('Без сети',{timeout:30000})
 await presentBarcode(page,other);await scanner.getByRole('button',{name:'Сканировать ещё'}).click()
 await expect(scanner.getByRole('region',{name:'Результат сканирования'})).toContainText(other)
 await expect(scanner.getByTestId('scanner-off-outcome')).toContainText('Нет подключения')
 await expect(scanner.getByRole('button',{name:'Записать в дневник',exact:true})).toBeEnabled()
 expect(calls).toHaveLength(1);expect(await read(page)).toEqual(before)
})

test('canceling quantity after explicit product Save retains only the created card',async({page})=>{
 const calls=await mockFound(page),scanner=await open(page),before=await read(page)
 await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toContainText('Индейка тест')
 await scanner.getByRole('button',{name:'Купить',exact:true}).click()
 const form=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await chooseIngredient(form,'Ингредиент','Куриная грудка сырая')
 await form.getByRole('button',{name:'Сохранить',exact:true}).click()
 const purchase=page.getByRole('dialog',{name:'Добавить покупку'})
 await expect(purchase).toBeVisible();await purchase.getByRole('button',{name:'Отмена',exact:true}).click()
 await expect(scanner.getByRole('heading',{name:'Товар найден',exact:true})).toBeVisible()
 const end=await read(page);expect(end.products).toHaveLength(1)
 expect(end.stockLots).toEqual(before.stockLots);expect(end.stockOperations).toEqual(before.stockOperations);expect(end.mealPlans).toEqual(before.mealPlans)
 expect(calls).toHaveLength(1)
})

test('removing a reviewed barcode saves the card but requires a new explicit quick action',async({page})=>{
 const calls=await mockFound(page),scanner=await open(page),before=await read(page)
 await expect(scanner.getByRole('region',{name:'Черновик Open Food Facts'})).toContainText('Индейка тест')
 await scanner.getByRole('button',{name:'Добавить товар',exact:true}).click()
 const form=page.getByRole('dialog',{name:'Новый товар',exact:true})
 await chooseIngredient(form,'Ингредиент','Куриная грудка сырая')
 await form.getByRole('button',{name:'Удалить штрихкод'}).click()
 await form.getByRole('button',{name:'Сохранить',exact:true}).click()
 await expect(scanner.getByRole('heading',{name:'Товар найден',exact:true})).toBeVisible()
 await expect(page.getByRole('dialog',{name:'Съесть сейчас',exact:true})).toHaveCount(0)
 const end=await read(page);expect(end.products).toHaveLength(1);expect(end.products![0]).not.toHaveProperty('gtin14')
 expect(end.mealPlans).toEqual(before.mealPlans);expect(end.stockLots).toEqual(before.stockLots)
 expect(calls).toHaveLength(1)
})

test('unknown OFF barcode eat directly without ingredient or catalogue writes',async({page,isMobile})=>{
 await page.clock.setFixedTime(new Date('2026-12-29T12:30:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const get=await mockFound(page),scanner=await open(page),before=await read(page)
 await scanner.getByRole('button',{name:'Записать в дневник',exact:true}).click()
 const action=page.getByRole('dialog',{name:'Съесть сейчас',exact:true})
 await expect(action.getByLabel('Название')).toHaveValue('Индейка тест')
 const time=action.getByLabel('Время приёма пищи'),dateField=action.getByLabel('Дата употребления')
 const initial=await page.evaluate(()=>{const now=new Date();return {date:[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-'),time:String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')}})
 await expect(time).toHaveValue(initial.time)
 await dateField.fill('2026-12-27')
 await expect(time).toHaveValue('')
 await time.fill('23:05')
 await dateField.fill(initial.date)
 await expect(time).toHaveValue(initial.time)
 await time.fill('06:00')
 await expect(action.getByLabel('Количество',{exact:true})).toHaveValue('500')
 await action.getByLabel('Количество',{exact:true}).fill('125,0')
 await expect(action.getByRole('slider',{name:'Количество от упаковки'})).toHaveValue('0.25')
 await action.getByRole('slider',{name:'Количество от упаковки'}).fill('0.5')
 await action.getByRole('slider',{name:'Количество от упаковки'}).fill('0.25')
 await expect(action.getByLabel('Количество',{exact:true})).toHaveValue('125')
 const nutrition=action.getByRole('region',{name:'КБЖУ выбранного количества'})
 await expect(nutrition).toContainText('Б: 27,5 г')
 if(isMobile){
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%'})
  expect(await nutrition.evaluate(el=>{const children=[...el.children].map(x=>x.getBoundingClientRect());return children[0]!.top===children[1]!.top&&children[2]!.top===children[3]!.top&&children[0]!.left===children[2]!.left&&el.scrollWidth<=el.clientWidth})).toBe(true)
  await page.evaluate(()=>{document.documentElement.style.fontSize=''})
 }
 expect(await read(page)).toEqual(before)
 await action.getByRole('button',{name:'Записать в дневник'}).click()
 await expect(action).not.toBeVisible();await expect(scanner).not.toBeVisible()
 const end=await read(page)
 expect(end.products).toEqual(before.products);expect(end.stockLots).toEqual(before.stockLots);expect(end.stockOperations).toEqual(before.stockOperations);expect(get).toHaveLength(1)
 expect(end.mealPlans).toHaveLength(1)
 expect(end.mealPlans![0]).toMatchObject({fromOutsideStock:true,actualTime:'06:00',scannedConsumption:{gtin14:'0'+code,quantity:125000,unit:'g'},snapshot:{title:'Индейка тест',perServing:{kcal:{known:150}}}})
 await page.reload();expect((await read(page)).mealPlans).toEqual(end.mealPlans)
 await expect(page.getByTestId('daypart-morning').getByText('Съедено',{exact:true})).toBeVisible()
 await expect(page.getByTestId('daypart-morning').getByText('125 г · вне запасов',{exact:true})).toBeVisible()
 await expect(page.getByTestId('day-kcal-actual')).toHaveText('150')
 await page.getByRole('button',{name:'Настройки',exact:true}).click()
 const pending=page.waitForEvent('download')
 await page.getByRole('button',{name:'Скачать журнал',exact:true}).click()
 const download=await pending
 const log=JSON.parse(await readFile((await download.path())!,'utf8'))
 const trace=log.records.find((r:{action:string;status:string})=>r.action==='recordScannedEating'&&r.status==='success')?.traceId
 expect(trace).toBeTruthy()
 const events=log.records.filter((r:{traceId?:string})=>r.traceId===trace)
 expect(events).toEqual(expect.arrayContaining([
  expect.objectContaining({action:'session',status:'started'}),
  expect.objectContaining({action:'barcodeDetected',status:'success',context:{format:'gtin'}}),
  expect.objectContaining({action:'lookupCatalogue',status:'success',context:{outcome:'notFound'}}),
  expect.objectContaining({action:'lookupOff',status:'success',context:expect.objectContaining({outcome:'found',httpStatus:200})}),
  expect.objectContaining({action:'actionSelected',status:'success',context:{intent:'eat'}}),
  expect.objectContaining({action:'recordScannedEating',status:'success'}),
  expect.objectContaining({action:'actionCompleted',status:'success',context:{intent:'eat',outcome:'committed'}})
 ]))
 expect(JSON.stringify(log)).not.toContain(code)
 expect(JSON.stringify(log)).not.toContain('Индейка тест')
 expect(JSON.stringify(log)).not.toContain('actualTime')
 expect(JSON.stringify(log)).not.toContain('06:00')

})
