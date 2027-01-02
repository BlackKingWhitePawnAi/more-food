import {expect,test,type Page} from '@playwright/test'
test.beforeEach(async({page})=>{
 await page.route('https://vector.openstreetmap.org/**',route=>route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:Buffer.alloc(0)}))
 // Every map test stays synthetic: specific provider mocks below override these.
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}}))
 await page.route('https://ovp.dresel.systems/**',route=>route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}}))
})
const nav=(page:Page)=>page.getByRole('navigation',{name:'Основная навигация'})
const map=(page:Page)=>page.getByRole('region',{name:'Карта',exact:true})
const mapPreference=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:map-location:v1')??'null'))
async function records(page:Page){return page.evaluate(()=>new Promise<Record<string,Record<string,unknown>[]>>((resolve,reject)=>{
 const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error)
 req.onsuccess=()=>{const db=req.result,names=['venues','recipes','recipeItems','menuImports','mealPlans','stockLots','cookedBatches','stockOperations'],tx=db.transaction(names,'readonly'),rows=names.map(n=>[n,tx.objectStore(n).getAll()] as const)
 tx.oncomplete=()=>{db.close();resolve(Object.fromEntries(rows.map(([n,r])=>[n,r.result]))) };tx.onerror=()=>{db.close();reject(tx.error)}}
}))}
test('OpenLayers header map and local restaurant menu import, explicit intake no inventory writes',async({page,isMobile})=>{
 test.setTimeout(90000)
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const external:string[]=[];page.on('request',r=>{if(r.url().startsWith('https://')&&!r.url().startsWith('https://vector.openstreetmap.org/'))external.push(r.url())})
 await page.goto('./');if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await expect(nav(page).getByRole('button')).toHaveCount(5)
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(map(page)).toBeVisible()
 await expect(map(page).getByRole('region',{name:'Интерактивная карта'})).toBeVisible()
 const before=await records(page)
 await map(page).getByRole('button',{name:'Добавить вручную'}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить заведение'})
 await dialog.getByLabel('Название',{exact:true}).fill('Кафе тест')
 await dialog.getByLabel('Что за заведение').selectOption('cafe')
 await dialog.getByLabel('Широта').fill('56,835');await dialog.getByLabel('Долгота').fill('60,603')
 expect(await records(page)).toEqual(before)
 await dialog.getByRole('button',{name:'Сохранить заведение'}).click()
 const detail=map(page).getByRole('region',{name:'Карточка заведения'})
 await expect(detail.getByRole('heading',{name:'Кафе тест'})).toBeVisible()
 await detail.getByRole('button',{name:'Импортировать меню'}).click()
 const importer=page.getByRole('dialog',{name:'Добавить меню'})
 await importer.getByRole('button',{name:'Через ChatGPT'}).click()
 await importer.getByLabel('JSON меню').fill(JSON.stringify({schemaVersion:1,venueName:null,currency:'RUB',items:[{title:'Боул тест',category:'Горячее',description:null,portion:{amount:300,unit:'g'},price:390,ingredients:[],nutrition:{kcal:469,proteinG:35,fatG:19,carbsG:null,basis:'perServing',source:'printed'},rawText:null,page:1,warnings:[]}],unparsedLines:[]}))
 await importer.getByRole('button',{name:'Предпросмотр'}).click()
 await expect(importer.getByText('Боул тест',{exact:true})).toBeVisible()
 expect((await records(page)).recipes).toEqual(before.recipes)
 await importer.getByRole('button',{name:'Начать разбор заново'}).click()
 const reviewQuestion=page.getByRole('dialog',{name:'Начать разбор меню заново?'})
 await reviewQuestion.getByRole('button',{name:'Продолжить проверку'}).click()
 await expect(importer.getByText('Боул тест',{exact:true})).toBeVisible()
 expect(await records(page)).toEqual({...before,venues:(await records(page)).venues})
 await importer.getByLabel('Сохранить исходный текст меню вместе с импортом').check()
 await importer.getByRole('button',{name:'Подтвердить выбранные блюда'}).click()
 await expect(detail.getByText('Боул тест',{exact:true})).toBeVisible()
 expect((await records(page)).menuImports).toHaveLength(1)
 // Keep a different day's planned record so charts remain selectable after
 // the only actual event is canceled.
 await detail.getByRole('button',{name:'Запланировать',exact:true}).click()
 const eating=page.getByRole('dialog',{name:'Приём пищи в ресторане'})
 await eating.getByLabel('Дата',{exact:true}).fill('2026-12-29')
 await eating.getByRole('button',{name:'Добавить в рацион',exact:true}).click()
 await expect(eating).not.toBeVisible()
 await detail.getByRole('button',{name:'Съесть',exact:true}).click()
 await eating.getByLabel('Порции').fill('0,5');await eating.getByRole('button',{name:'Съесть',exact:true}).click()
 await expect(eating).not.toBeVisible()
 const after=await records(page)
 expect(after.mealPlans).toHaveLength(2);expect(after.mealPlans?.find(m=>m.status==='cooked')).toMatchObject({eatServings:.5,cookServings:0})
 expect(after.mealPlans?.find(m=>m.status==='planned')).toMatchObject({date:'2026-12-29',cookServings:0})
 for(const key of ['stockLots','cookedBatches','stockOperations'])expect(after[key]).toEqual(before[key])
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await nav(page).getByRole('button',{name:'Графики',exact:true}).click()
 const day=page.getByRole('region',{name:'Подробности выбранного дня'})
 const event=day.getByRole('listitem').filter({hasText:'Боул тест'})
 await expect(day).toContainText('Записей в дневнике: 1')
 await expect(event).toContainText('Не все КБЖУ были доступны при записи.')
 await nav(page).getByRole('button',{name:'Рацион',exact:true}).click()
 await page.getByRole('button',{name:'Отменить запись',exact:true}).click()
 const voidQuestion=page.getByRole('dialog',{name:'Отменить запись в дневнике?'})
 await voidQuestion.getByRole('button',{name:'Отмена',exact:true}).click()
 expect(await records(page)).toEqual(after)
 await page.getByRole('button',{name:'Отменить запись',exact:true}).click()
 await voidQuestion.getByRole('button',{name:'Подтвердить отмену'}).click()
 await expect(page.getByText('Отменено',{exact:true})).toBeVisible()
 const voided=await records(page)
 expect(voided.mealPlans?.find(m=>m.status==='cooked')?.restaurant).toMatchObject({voidedAt:expect.any(String)})
 expect(voided.mealPlans?.find(m=>m.status==='planned')).toEqual(after.mealPlans?.find(m=>m.status==='planned'))
 for(const key of ['stockLots','cookedBatches','stockOperations'])expect(voided[key]).toEqual(before[key])
 await nav(page).getByRole('button',{name:'Графики',exact:true}).click()
 const date=page.getByRole('region',{name:'Калории по дням',exact:true}).getByRole('combobox',{name:'Дата / период'})
 await date.selectOption({label:'28 декабря'})
 await expect(day).toContainText('Записей в дневнике: 0')
 await expect(event).toContainText('Отменено')
 await expect(event).not.toContainText('Не все КБЖУ были доступны при записи.')
 expect(await records(page)).toEqual(voided)
 await nav(page).getByRole('button',{name:'Рецепты',exact:true}).click()
 await page.getByRole('button',{name:'Рестораны',exact:true}).click()
 await expect(page.getByRole('region',{name:'Рецепты из ресторанов'}).getByRole('heading',{name:'Боул тест'})).toBeVisible()
 expect(external).toEqual([])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('scanner opens above map and returns to same local map, no unexpected network or records',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{throw new DOMException('Denied','NotAllowedError')}}))
 const external:string[]=[];page.on('request',r=>{if(r.url().startsWith('https://')&&!r.url().startsWith('https://vector.openstreetmap.org/'))external.push(r.url())})
 await page.goto('./');if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(map(page)).toBeVisible()
 const before=await records(page),trigger=page.getByRole('button',{name:'Открыть сканер',exact:true})
 await trigger.click()
 const scanner=page.getByRole('dialog',{name:'Сканер',exact:true})
 await expect(scanner.getByTestId('scanner-error')).toContainText('Камера недоступна')
 await expect(scanner.getByText('Другие способы',{exact:true})).toHaveCount(0)
 await scanner.getByRole('button',{name:'Закрыть сканер'}).click()
 await expect(scanner).toHaveCount(0)
 await expect(trigger).toBeFocused()
 await expect(map(page)).toBeVisible()
 expect(await records(page)).toEqual(before)
 expect(external).toEqual([])
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('restaurant dish remove asks only for a populated live row and decline preserves its fields',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.goto('./');if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await map(page).getByRole('button',{name:'Добавить вручную'}).click()
 const venue=page.getByRole('dialog',{name:'Добавить заведение'})
 await venue.getByLabel('Название',{exact:true}).fill('Кафе тест')
 await venue.getByLabel('Что за заведение').selectOption('cafe')
 await venue.getByLabel('Широта').fill('56,835');await venue.getByLabel('Долгота').fill('60,603')
 await venue.getByRole('button',{name:'Сохранить заведение'}).click()
 const detail=map(page).getByRole('region',{name:'Карточка заведения'})
 await detail.getByRole('button',{name:'Добавить блюдо вручную'}).click()
 const dish=page.getByRole('dialog',{name:'Блюдо из ресторана'})
 const before=await records(page),question=page.getByRole('dialog',{name:'Убрать ингредиент?'})
 const add=dish.getByRole('button',{name:'Добавить ингредиент',exact:true})
 await add.click()
 await dish.getByRole('button',{name:'Убрать строку',exact:true}).click()
 await expect(question).toHaveCount(0)
 await expect(dish.getByLabel('Ингредиент 1: исходное название')).toHaveCount(0)
 await add.click()
 const name=dish.getByLabel('Ингредиент 1: исходное название'),qty=dish.getByLabel('Количество',{exact:true}),remove=dish.getByRole('button',{name:'Убрать строку',exact:true})
 await name.fill('Ручное название');await qty.fill('12,5')
 await remove.click()
 await expect(question.getByRole('button',{name:'Оставить строку'})).toBeFocused()
 await question.getByRole('button',{name:'Оставить строку'}).click()
 await expect(remove).toBeFocused()
 await expect(name).toHaveValue('Ручное название');await expect(qty).toHaveValue('12,5')
 expect(await records(page)).toEqual(before)
 await remove.click()
 await question.getByRole('button',{name:'Убрать строку',exact:true}).click()
 await expect(name).toHaveCount(0);await expect(question).toHaveCount(0)
 expect(await records(page)).toEqual(before)
})

test('map markers and venue list count same-dish nutrition matches and distinguish unavailable data',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 const external:string[]=[];page.on('request',r=>{if(r.url().startsWith('https://')&&!r.url().startsWith('https://vector.openstreetmap.org/'))external.push(r.url())})
 await page.goto('./');if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 async function cafe(name:string,latitude:string){
  await map(page).getByRole('button',{name:'Добавить вручную'}).click()
  const venue=page.getByRole('dialog',{name:'Добавить заведение'})
  await venue.getByLabel('Название',{exact:true}).fill(name)
  await venue.getByLabel('Что за заведение').selectOption('cafe')
  await venue.getByLabel('Широта').fill(latitude);await venue.getByLabel('Долгота').fill('60,603')
  await venue.getByRole('button',{name:'Сохранить заведение'}).click()
  const detail=map(page).getByRole('region',{name:'Карточка заведения'})
  await expect(detail.getByRole('heading',{name,exact:true})).toBeVisible()
  return detail
 }
 async function importDishes(detail:ReturnType<Page['getByRole']>,rows:readonly [string,number|null,number|null][]){
  await detail.getByRole('button',{name:'Импортировать меню'}).click()
  const importer=page.getByRole('dialog',{name:'Добавить меню'})
  await importer.getByRole('button',{name:'Через ChatGPT'}).click()
  await importer.getByLabel('JSON меню').fill(JSON.stringify({schemaVersion:1,venueName:null,currency:null,items:rows.map(([title,kcal,proteinG])=>({title,category:null,description:null,portion:{amount:300,unit:'g'},price:null,ingredients:[],nutrition:{kcal,proteinG,fatG:null,carbsG:null,basis:'perServing',source:'printed'},rawText:null,page:1,warnings:[]})),unparsedLines:[]}))
  await importer.getByRole('button',{name:'Предпросмотр'}).click()
  await importer.getByRole('button',{name:'Подтвердить выбранные блюда'}).click()
  await expect(importer).toHaveCount(0)
 }
 await cafe('Нет меню','56,837')
 const known=await cafe('Только калории','56,836')
 await importDishes(known,[['Лёгкий салат',180,2]])
 const detail=await cafe('Разное меню','56,835')
 await importDishes(detail,[['Лёгкое',180,2],['Белковое',900,55],['Оба условия',190,30],['Неизвестное',null,null]])
 const region=map(page).getByRole('region',{name:'Интерактивная карта'})
 await expect(region.getByRole('button',{name:'Метка Разное меню: с меню',exact:true})).toBeVisible()
 const before=await records(page)
 await map(page).getByText('Подходит под мой запрос',{exact:true}).click()
 const kcal=map(page).getByLabel('Ккал до'),protein=map(page).getByLabel('Белок от, г')
 await kcal.fill('200')
 await expect(region.getByRole('button',{name:'Метка Разное меню: подходит 2, неизвестно 1'})).toHaveText(/2 \+ \?/)
 await kcal.fill('');await protein.fill('25')
 await expect(region.getByRole('button',{name:'Метка Разное меню: подходит 2, неизвестно 1'})).toHaveText(/2 \+ \?/)
 await kcal.fill('200')
 const marker=region.getByRole('button',{name:'Метка Разное меню: подходит 1, неизвестно 1'})
 await expect(marker).toHaveText(/1 \+ \?/)
 await expect(region.getByRole('button',{name:'Метка Только калории: подходит 0, неизвестно 0'})).toHaveText(/0$/)
 await expect(region.getByRole('button',{name:'Метка Нет меню: нет данных меню'})).toHaveText(/\?$/)
 await expect(detail.getByText('Подходит: 1',{exact:true})).toBeVisible()
 await expect(detail.getByText('Неизвестно: 1',{exact:true})).toBeVisible()
 // Actual marker is a focusable OpenLayers overlay, not only a count elsewhere.
 await marker.click()
 await expect(detail.getByRole('heading',{name:'Разное меню'})).toBeVisible()
 const box=await marker.boundingBox();expect(box?.width).toBeGreaterThanOrEqual(48);expect(box?.height).toBeGreaterThanOrEqual(48)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
 expect(await records(page)).toEqual(before);expect(external).toEqual([])
 // Synthetic local routing, no real Overpass or tile call. The contributor
 // attribution is shown for POIs even when the OSM raster layer stays off.
 await expect(map(page).getByRole('link',{name:'© OpenStreetMap contributors'})).toHaveCount(1)
 await page.route(/https:\/\/overpass\.private\.coffee\/api\/interpreter/,route=>route.fulfill({json:{elements:[{type:'node',id:987654321,lat:56.835,lon:60.603,tags:{name:'OSM тест',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}}))
 await map(page).getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByRole('button',{name:'Метка OSM тест: нет данных меню'})).toBeVisible()
 await expect(map(page).getByRole('link',{name:'© OpenStreetMap contributors'})).toHaveAttribute('href','https://www.openstreetmap.org/copyright')
 await expect(map(page).getByRole('button',{name:'Скрыть подложку'})).toHaveAttribute('aria-pressed','true')
 expect(external).toHaveLength(1);expect(external[0]).toContain('https://overpass.private.coffee/api/interpreter')
 expect(await records(page)).toEqual(before)
})

test('city search uses verified local data and bounded POI failure without restricted fallback',async({page})=>{
 const external:string[]=[];page.on('request',r=>{if(r.url().startsWith('https://'))external.push(r.url())})
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  const data=new URLSearchParams(route.request().postData()??'').get('data')!,b=data.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  expect(Number(b[1])).toBeGreaterThan(56);expect(Number(b[2])).toBeGreaterThan(60)
  expect(route.request().method()).toBe('POST')
  return route.fulfill({status:503,headers:{'access-control-allow-origin':'*'}})
 })
 await page.route('https://overpass-api.de/api/interpreter*',route=>route.abort())
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),before=await records(page)
 const citySearch=region.getByLabel('Найти город');await citySearch.fill('Екатеринбург')
 await region.getByRole('button',{name:'Очистить поиск города',exact:true}).click();await expect(citySearch).toHaveValue('');await expect(citySearch).toBeFocused();await citySearch.fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await expect(region.getByRole('alert')).toContainText(/недоступен|недоступна|не удалось/i)
 expect(external.some(url=>url.startsWith('https://vector.openstreetmap.org/'))).toBe(true)
 expect(external.filter(url=>!url.startsWith('https://vector.openstreetmap.org/')).map(url=>new URL(url).hostname)).toEqual(['overpass.private.coffee','ovp.dresel.systems'])
 expect(await records(page)).toEqual(before)
})

test('closing or superseding pending geolocation preserves tile choice and searches only the applied area',async({page})=>{
 await page.addInitScript(()=>{
  type Pending={success:PositionCallback;failure?:PositionErrorCallback|null}
  const callbacks:Pending[]=[]
  Object.defineProperty(navigator.geolocation,'getCurrentPosition',{configurable:true,value:(success:PositionCallback,failure?:PositionErrorCallback|null)=>{callbacks.push({success,failure})}})
  Object.defineProperty(window,'__mapGeoCallbacks',{value:callbacks})
 })
 const completeGeo=(index:number)=>page.evaluate(i=>{
  const pending=(window as unknown as {__mapGeoCallbacks:{success:PositionCallback}[]}).__mapGeoCallbacks[i]
  pending!.success({coords:{latitude:40.7128,longitude:-74.006,accuracy:1,altitude:null,altitudeAccuracy:null,heading:null,speed:null},timestamp:Date.now()} as GeolocationPosition)
 },index)
 const requests:string[]=[],tileRequests:string[]=[]
 page.on('request',r=>{if(r.url().startsWith('https://vector.openstreetmap.org/'))tileRequests.push(r.url())})
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  const data=new URLSearchParams(route.request().postData()??'').get('data')!
  requests.push(data)
  const b=data.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  return route.fulfill({json:{elements:[{type:'node',id:987654323,lat:(Number(b[1])+Number(b[3]))/2,lon:(Number(b[2])+Number(b[4]))/2,tags:{name:'Кафе первой области',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),locate=()=>region.getByRole('button',{name:'Моё местоположение'})
 await expect(region.getByRole('button',{name:'Скрыть подложку'})).toHaveAttribute('aria-pressed','true')
 await locate().click()
 await expect(region.getByRole('button',{name:'Определяем…'})).toBeDisabled()
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(region.getByRole('button',{name:'Скрыть подложку'})).toHaveAttribute('aria-pressed','true')
 await completeGeo(0)
 // A callback from the previous opening cannot select a location.
 await expect.poll(async()=>(await mapPreference(page))?.point??null).toBeNull()
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
 await locate().click()
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await expect(locate()).toBeEnabled()
 await completeGeo(1)
 await expect(region.getByLabel('Выбранный город')).toHaveText('Yekaterinburg · RU')
 await expect.poll(async()=>(await mapPreference(page)).point.lat).toBeCloseTo(56.84,1)
 await expect.poll(async()=>(await mapPreference(page)).point.lng).toBeCloseTo(60.61,1)
 // Search immediately after applying the programmatic viewport. Only the
 // chosen city, never the previous world view or deferred geolocation, is sent.
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByRole('button',{name:'Кафе первой области',exact:true})).toBeVisible()
 expect(requests).toHaveLength(1)
 const b=requests[0]!.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
 expect((Number(b[1])+Number(b[3]))/2).toBeCloseTo(56.84,1)
 expect((Number(b[2])+Number(b[4]))/2).toBeCloseTo(60.61,1)
 // New explicit area removes old unsaved candidates, including old details.
 await region.getByLabel('Найти город').fill('Paris')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Paris · FR',exact:true}).click()
 await expect(region.getByLabel('Выбранный город')).toHaveText('Paris · FR')
 await expect.poll(async()=>(await mapPreference(page)).point.lat).toBeCloseTo(48.86,1)
 await expect(region.getByRole('button',{name:'Кафе первой области',exact:true})).toHaveCount(0)
 await expect(region.getByRole('heading',{name:'Результаты поиска'})).toHaveCount(0)
 // A successful later location also respects a manually hidden raster layer.
 await locate().click()
 await completeGeo(2)
 await expect.poll(async()=>(await mapPreference(page)).point).toEqual({lat:40.7128,lng:-74.006})
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
 expect(tileRequests.filter(url=>Number(new URL(url).pathname.split('/')[1])>=14)).toEqual([])
 const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:map-location:v1')??'null'))
 expect(saved).toMatchObject({point:{lat:40.7128,lng:-74.006},tiles:false})
 await page.reload()
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect.poll(async()=>(await mapPreference(page)).point).toEqual({lat:40.7128,lng:-74.006})
 expect(await page.evaluate(()=>Reflect.get(window,'__mapGeoCallbacks').length)).toBe(0)
 await locate().click()
 await page.evaluate(()=>{
  const pending=Reflect.get(window,'__mapGeoCallbacks')[0]
  pending.failure({code:1,message:'Denied'})
 })
 await expect(region.getByRole('alert')).toContainText('разрешение отклонено')
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:map-location:v1')??'null').point)).toEqual(saved.point)
})

test('zooming out does not send an earlier selected point as the current search area',async({page})=>{
 const requests:string[]=[]
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{requests.push(route.request().url());return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page)
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await expect(region.getByRole('button',{name:'Искать здесь'})).toBeEnabled()
 await expect.poll(()=>requests.length).toBe(1)
 const zoomOut=region.locator('.ol-zoom-out')
 for(let i=0;i<7;i++){await zoomOut.click();await page.waitForTimeout(350)}
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByRole('alert')).toHaveText('Выберите город или приблизьте карту к нужному району.')
 expect(requests).toHaveLength(1)
})

test('map location, viewport and hidden tiles restore across navigation and reload without GPS or repeated POI requests',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 await page.addInitScript(()=>{
  Object.defineProperty(window,'__mapRestoreGeoCalls',{value:0,writable:true})
  Object.defineProperty(navigator.geolocation,'getCurrentPosition',{configurable:true,value:()=>{Reflect.set(window,'__mapRestoreGeoCalls',Reflect.get(window,'__mapRestoreGeoCalls')+1)}})
 })
 const requests:string[]=[]
 page.on('request',r=>{if(r.url().startsWith('https://vector.openstreetmap.org/')||r.url().includes('/api/interpreter'))requests.push(r.url())})
 const searchCenters:{lat:number;lng:number}[]=[]
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  const query=new URLSearchParams(route.request().postData()??'').get('data')!
  const b=query.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  searchCenters.push({lat:(Number(b[1])+Number(b[3]))/2,lng:(Number(b[2])+Number(b[4]))/2})
  return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})
 })
 const open=()=>page.getByRole('button',{name:'Карта',exact:true}).click()
 const stored=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:map-location:v1')??'null'))
 await page.goto('./')
 await open()
 const region=map(page)
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await expect(region.getByLabel('Выбранный город')).toHaveText('Yekaterinburg · RU')
 await expect.poll(stored).toMatchObject({version:1,view:{zoom:15},point:{lat:expect.any(Number),lng:expect.any(Number)},city:'Yekaterinburg · RU',tiles:false})
 await expect(region.getByRole('status').filter({hasText:'В этом районе ничего не найдено.'})).toBeVisible()
 const point=(await stored()).point
 expect(searchCenters).toHaveLength(1)
 expect(searchCenters[0]!.lat).toBeCloseTo(point.lat,1)
 expect(searchCenters[0]!.lng).toBeCloseTo(point.lng,1)
 await region.locator('.ol-zoom-in').click()
 await expect.poll(async()=> (await stored()).view.zoom).toBeCloseTo(16,1)
 const saved=await stored()
 expect(saved.point).toEqual(point)
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await open()
 await expect(region.getByLabel('Выбранный город')).toHaveText('Yekaterinburg · RU')
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
 requests.length=0
 await page.reload()
 await open()
 await expect(region.getByRole('region',{name:'Интерактивная карта'})).toBeVisible()
 await expect(region.getByLabel('Выбранный город')).toHaveText('Yekaterinburg · RU')
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
 await expect.poll(async()=>(await stored()).point).toEqual(point)
 await expect.poll(async()=> (await stored()).view.zoom).toBeCloseTo(saved.view.zoom,1)
 expect(requests).toEqual([])
 expect(await page.evaluate(()=>Reflect.get(window,'__mapRestoreGeoCalls'))).toBe(0)
 await expect(region.getByRole('status').filter({hasText:'В этом районе ничего не найдено.'})).toBeVisible()
 expect(searchCenters).toHaveLength(1);expect(requests).toEqual([])
 await region.getByRole('button',{name:'Сбросить местоположение'}).click()
 const question=page.getByRole('dialog',{name:'Сбросить местоположение?'})
 await question.getByRole('button',{name:'Отмена',exact:true}).click()
 expect((await stored()).point).toEqual(point)
 await region.getByRole('button',{name:'Сбросить местоположение'}).click()
 await question.getByRole('button',{name:'Сбросить',exact:true}).click()
 await expect.poll(async()=>(await stored()).point??null).toBeNull()
 await expect(region.getByLabel('Выбранный город')).toHaveCount(0)
 expect(await stored()).not.toHaveProperty('point')
 expect((await stored()).tiles).toBe(false)
})

test('cannot claim saved location was removed when the browser blocks both storage mutations',async({page})=>{
 await page.addInitScript(()=>{
  const key='more-food:map-location:v1'
  localStorage.setItem(key,JSON.stringify({version:1,view:{point:{lat:40.7128,lng:-74.006},zoom:16},point:{lat:40.7128,lng:-74.006},tiles:false}))
  const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem
  Storage.prototype.setItem=function(k,v){if(k===key)throw Error('Quota');set.call(this,k,v)}
  Storage.prototype.removeItem=function(k){if(k===key)throw Error('Blocked');remove.call(this,k)}
 })
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page)
 await expect.poll(async()=>(await mapPreference(page)).point).toEqual({lat:40.7128,lng:-74.006})
 await region.getByRole('button',{name:'Сбросить местоположение'}).click()
 await page.getByRole('dialog',{name:'Сбросить местоположение?'}).getByRole('button',{name:'Сбросить',exact:true}).click()
 await expect(page.getByRole('alert').filter({hasText:'Не удалось удалить сохранённое местоположение. Проверьте настройки хранилища браузера.'})).toBeVisible()
 await expect.poll(async()=>(await mapPreference(page)).point).toEqual({lat:40.7128,lng:-74.006})
 await expect(region.getByRole('button',{name:'Сбросить местоположение'})).toBeVisible()
 await region.getByRole('button',{name:'Добавить вручную'}).click()
 const editor=page.getByRole('dialog',{name:'Добавить заведение'})
 await expect(editor.getByLabel('Широта')).toHaveValue('40.7128')
 await expect(editor.getByLabel('Долгота')).toHaveValue('-74.006')
 await editor.getByRole('button',{name:'Отмена',exact:true}).click()
 expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('more-food:map-location:v1')??'null').point)).toEqual({lat:40.7128,lng:-74.006})
})

test('explicit named POI search preserves metadata and archive identity; no requests while typing',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 let calls=0
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  calls++
  const data=new URLSearchParams(route.request().postData()??'').get('data')!
  expect(route.request().method()).toBe('POST')
  const b=data.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  const lat=(Number(b[1])+Number(b[3]))/2,lon=(Number(b[2])+Number(b[4]))/2
  return route.fulfill({json:{elements:[{type:'node',id:123456,lat,lon,tags:{name:'Тестовый магазин',brand:'Ёлочка',shop:'supermarket','name:ru':'Тестовый магазин',opening_hours:'24/7',website:'https://example.com',phone:'+70000000000'}}]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.goto('./');if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),before=await records(page)
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await region.getByRole('searchbox',{name:'Найти место',exact:true}).fill('елочка')
 expect(calls).toBe(0)
 await region.getByRole('button',{name:'Искать по названию'}).click()
 await expect(region.getByRole('button',{name:'Тестовый магазин',exact:true})).toBeVisible()
 expect(calls).toBe(1)
 await region.getByRole('button',{name:'Тестовый магазин',exact:true}).click()
 const detail=region.getByRole('region',{name:'Карточка заведения'})
 await expect(detail).toContainText('Бренд: Ёлочка')
 await expect(detail).toContainText('Часы работы по источнику: 24/7')
 await expect(detail.getByRole('link',{name:'Сайт заведения'})).toHaveAttribute('href','https://example.com/')
 expect(await records(page)).toEqual(before)
 await detail.getByRole('button',{name:'Сохранить место'}).click()
 await page.getByRole('dialog',{name:'Добавить заведение'}).getByRole('button',{name:'Сохранить заведение'}).click()
 await expect(detail.getByRole('button',{name:'В архив'})).toBeVisible()
 const stored=(await records(page)).venues!
 expect(stored).toHaveLength(1);expect(stored[0]).toMatchObject({sourceId:'node/123456',metadata:{brand:'Ёлочка'}})
 await detail.getByRole('button',{name:'В архив'}).click()
 await page.getByRole('dialog',{name:'Архивировать заведение?'}).getByRole('button',{name:'Архивировать'}).click()
 await region.getByRole('button',{name:'Открыть из архива'}).click()
 await detail.getByRole('button',{name:'Восстановить'}).click()
 await expect(detail.getByRole('button',{name:'В архив'})).toBeVisible()
 expect((await records(page)).venues).toHaveLength(1)
 expect((await records(page)).venues![0]!.id).toBe(stored[0]!.id)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)).toBe(true)
})

test('rate-limited external search retains previous POIs and local filter does not fetch',async({page})=>{
 let calls=0
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  calls++
  if(calls>1)return route.fulfill({status:429,headers:{'access-control-allow-origin':'*','access-control-expose-headers':'Retry-After','retry-after':'60'}})
  const data=new URLSearchParams(route.request().postData()??'').get('data')!,b=data.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  return route.fulfill({json:{elements:[{type:'node',id:123457,lat:(Number(b[1])+Number(b[3]))/2,lon:(Number(b[2])+Number(b[4]))/2,tags:{name:'Кафе тест',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),before=await records(page)
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByRole('button',{name:'Кафе тест',exact:true})).toBeVisible()
 await region.getByRole('searchbox',{name:'Найти место',exact:true}).fill('кафе')
 expect(calls).toBe(1)
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:20Z'))
 await region.getByRole('searchbox',{name:'Найти место',exact:true}).press('Enter')
 await expect(region.getByRole('alert')).toContainText('ограничил число запросов')
 await expect(region.getByRole('button',{name:'Кафе тест',exact:true})).toBeVisible()
 expect(calls).toBe(2)
 expect(await records(page)).toEqual(before)
})

test('bounded POI cache marks truncation, survives reload and resets with location',async({page})=>{
 let requests=0
 await page.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'))
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  requests++
  const data=new URLSearchParams(route.request().postData()??'').get('data')!,b=data.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/)!
  expect(data).toContain('out center 81;')
  const lat=(Number(b[1])+Number(b[3]))/2,lon=(Number(b[2])+Number(b[4]))/2
  return route.fulfill({json:{elements:Array.from({length:81},(_,i)=>({type:'node',id:i+1000,lat,lon,tags:{name:'Кафе '+i,amenity:'cafe'}}))},headers:{'access-control-allow-origin':'*'}})
 })
 const open=()=>page.getByRole('button',{name:'Карта',exact:true}).click(),region=map(page)
 await page.goto('./');await open()
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByText('Показана часть результатов.',{exact:false})).toBeVisible()
 await expect(region.getByRole('button',{name:'Кафе 79',exact:true})).toBeVisible()
 await expect(region.getByRole('button',{name:'Кафе 80',exact:true})).toHaveCount(0)
 expect(requests).toBe(1)
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByText('сохранённая выдача',{exact:false})).toBeVisible()
 expect(requests).toBe(1)
 await page.reload();await open()
 await expect(region.getByRole('region',{name:'Интерактивная карта'})).toBeVisible()
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByText('сохранённая выдача',{exact:false})).toBeVisible()
 expect(requests).toBe(1)
 await region.getByRole('button',{name:'Сбросить местоположение'}).click()
 await page.getByRole('dialog',{name:'Сбросить местоположение?'}).getByRole('button',{name:'Сбросить',exact:true}).click()
 await expect(region.getByLabel('Выбранный город')).toHaveCount(0)
 const entries=await page.evaluate(()=>new Promise<number>((resolve,reject)=>{
  const request=indexedDB.open('more-food-poi-cache');request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{const db=request.result,tx=db.transaction('results','readonly'),count=tx.objectStore('results').count();tx.oncomplete=()=>{db.close();resolve(count.result)};tx.onerror=()=>reject(tx.error)}
 }))
 expect(entries).toBe(0)
})

test('cache cleanup remains available after blocked location reset; pending cleanup prevents new search',async({page})=>{
 let calls=0
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{calls++;return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})})
 await page.addInitScript(()=>{
  const clear=IDBObjectStore.prototype.clear
  Reflect.set(window,'__blockPoiClear',false)
  IDBObjectStore.prototype.clear=function(){if(this.name==='results'&&Reflect.get(window,'__blockPoiClear'))throw Error('blocked');return clear.call(this)}
 })
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page)
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await region.getByRole('button',{name:'Искать здесь'}).click()
 await expect(region.getByText('В этом районе ничего не найдено.',{exact:true})).toBeVisible()
 expect(calls).toBe(1)
 await page.evaluate(()=>Reflect.set(window,'__blockPoiClear',true))
 await region.getByRole('button',{name:'Сбросить местоположение'}).click()
 await page.getByRole('dialog',{name:'Сбросить местоположение?'}).getByRole('button',{name:'Сбросить',exact:true}).click()
 await expect(page.getByRole('alert').filter({hasText:'Не удалось очистить кэш результатов поиска.'})).toBeVisible()
 await page.getByRole('button',{name:'Закрыть уведомление',description:/Не удалось очистить кэш результатов поиска/}).click()
 await expect(region.getByRole('button',{name:'Сбросить местоположение'})).toHaveCount(0)
 const clear=region.getByRole('button',{name:'Очистить кэш поиска'})
 await expect(clear).toBeEnabled()
 await page.evaluate(()=>Reflect.set(window,'__blockPoiClear',false))
 // Keep a read-write transaction active so the real Dexie clear must wait.
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open('more-food-poi-cache');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,tx=db.transaction('results','readwrite'),store=tx.objectStore('results')
   Reflect.set(window,'__holdPoiTx',true)
   const next=()=>{if(!Reflect.get(window,'__holdPoiTx'))return;const r=store.count();r.onsuccess=next};next()
   tx.oncomplete=()=>db.close();resolve()}
 }))
 await clear.click()
 await page.getByRole('dialog',{name:'Очистить кэш поиска?'}).getByRole('button',{name:'Очистить',exact:true}).click()
 await expect(region.getByRole('status').filter({hasText:'Очищаем кэш поиска…'})).toBeVisible()
 await expect(region.getByRole('button',{name:'Искать здесь'})).toBeDisabled()
 await expect(region.getByRole('button',{name:'Моё местоположение'})).toBeDisabled()
 expect(calls).toBe(1)
 await page.evaluate(()=>Reflect.set(window,'__holdPoiTx',false))
 await expect(clear).toBeEnabled()
 await expect(page.getByRole('status').filter({hasText:'Кэш поиска очищен.'})).toBeVisible()
 expect(await page.evaluate(()=>new Promise<number>((resolve,reject)=>{const req=indexedDB.open('more-food-poi-cache');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction('results','readonly'),count=tx.objectStore('results').count();tx.oncomplete=()=>{db.close();resolve(count.result)};tx.onerror=()=>reject(tx.error)}}))).toBe(0)
})

test('map area uses city, map point and zoom without raw coordinate fields',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:390,height:760})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),canvas=region.getByRole('region',{name:'Интерактивная карта'})
 await expect(region.getByText('Выбрать область вручную',{exact:true})).toHaveCount(0)
 await expect(region.getByLabel('Широта области')).toHaveCount(0)
 await expect(region.getByLabel('Долгота области')).toHaveCount(0)
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await region.getByLabel('Найти город').fill('Екатеринбург')
 await region.getByRole('group',{name:'Города'}).getByRole('button',{name:'Yekaterinburg · RU',exact:true}).click()
 await expect(region.getByLabel('Выбранный город')).toHaveText('Yekaterinburg · RU')
 await expect.poll(async()=>(await mapPreference(page)).view.zoom).toBeCloseTo(15,1)
 const old=await mapPreference(page),box=await canvas.boundingBox()
 expect(box).not.toBeNull()
 const pos={x:Math.floor(box!.width*.75),y:Math.floor(box!.height*.65)}
 if(isMobile)await canvas.tap({position:pos});else await canvas.click({position:pos})
 await expect(region.getByLabel('Выбранный город')).toHaveCount(0)
 await expect.poll(async()=>(await mapPreference(page)).point).not.toEqual(old.point)
 const selected=(await mapPreference(page)).point
 await region.locator('.ol-zoom-in').click()
 await expect.poll(async()=>(await mapPreference(page)).view.zoom).toBeCloseTo(16,1)
 expect((await mapPreference(page)).point).toEqual(selected)
 await page.reload();await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(canvas).toBeVisible()
 await expect.poll(async()=>(await mapPreference(page)).point).toEqual(selected)
 await expect.poll(async()=>(await mapPreference(page)).view.zoom).toBeCloseTo(16,1)
})

test('navigator fills the viewport, keeps search ready, collapses the sheet and anchors place details',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:390,height:844})
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
 let calls=0
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  calls++
  if(calls===1)return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})
  return route.fulfill({json:{elements:[{type:'node',id:987654,lat:56.835,lon:60.603,tags:{name:'Метка тест',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:16},point:{lat:56.835,lng:60.603},tiles:false}))})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),canvas=region.getByRole('region',{name:'Интерактивная карта'}),sheet=region.getByTestId('map-bottom-sheet'),search=region.getByRole('searchbox',{name:'Найти место',exact:true})
 await expect(search).toBeInViewport()
 await expect(canvas).toBeVisible()
 await expect.poll(()=>calls).toBe(1)
 const full=await canvas.boundingBox(),panel=await sheet.boundingBox()
 expect(full!.width).toBeGreaterThan((await page.evaluate(()=>innerWidth))*.95)
 expect(full!.height).toBeGreaterThan(220)
 expect(panel!.y).toBeGreaterThan(full!.y)
 expect(panel!.y+panel!.height).toBeLessThanOrEqual((await page.evaluate(()=>innerHeight))+1)
 await region.getByRole('button',{name:'Свернуть панель'}).click()
 await expect(search).toBeInViewport()
 await expect(region.getByRole('button',{name:'Добавить вручную'})).not.toBeVisible()
 await expect(region.getByRole('button',{name:'Искать здесь'})).not.toBeVisible()
 await expect(region.getByRole('button',{name:'Искать по названию'})).not.toBeVisible()
 await expect.poll(async()=>(await canvas.boundingBox())!.height).toBeGreaterThan(full!.height)
 const drag=async(label:string,dy:number)=>{
  // Ordinary gestures use the settled hitbox; the separate pointer test covers interruption.
  await expect(sheet).not.toHaveAttribute('data-motion',/./)
  const handle=region.getByRole('button',{name:label}),box=(await handle.boundingBox())!
  const x=box.x+box.width/2,y=box.y+box.height/2
  if(isMobile){
   const cdp=await page.context().newCDPSession(page)
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+dy}]})
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
   await cdp.detach()
  }else{
   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x,y+dy,{steps:4});await page.mouse.up()
  }
 }
 await drag('Развернуть панель',-60)
 await expect(region.getByRole('button',{name:'Свернуть панель'})).toHaveAttribute('aria-expanded','true')
 await drag('Свернуть панель',60)
 await expect(region.getByRole('button',{name:'Развернуть панель'})).toHaveAttribute('aria-expanded','false')
 await expect(sheet).not.toHaveAttribute('data-motion',/./)
 await expect(search).toBeInViewport()

 await search.fill('Метка тест');expect(calls).toBe(1)
 const clearSearch=region.getByRole('button',{name:'Очистить поиск мест',exact:true})
 const clearSize=await clearSearch.boundingBox();expect(clearSize!.width).toBeGreaterThanOrEqual(48);expect(clearSize!.height).toBeGreaterThanOrEqual(48)
 expect(await search.evaluate(el=>getComputedStyle(el).outlineStyle)).toBe('solid')
 expect(await search.evaluate(el=>getComputedStyle(el).appearance)).toBe('none')
 await clearSearch.click();await expect(search).toHaveValue('');await expect(search).toBeFocused();expect(calls).toBe(1)
 await search.fill('Метка тест');expect(calls).toBe(1)
 await expect(search).toBeFocused();await expect(sheet).toHaveAttribute('data-expanded','true')
 await expect(sheet).not.toHaveAttribute('data-motion',/./)
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:16Z'))
 await region.getByRole('button',{name:'Искать по названию'}).click()
 const marker=region.getByRole('button',{name:'Метка Метка тест',exact:true})
 await expect(marker).toBeVisible();expect(calls).toBe(2)
 await marker.click()
 const detail=region.getByRole('region',{name:'Карточка заведения'})
 await expect(detail).toBeInViewport()
 await expect.poll(async()=>{const card=await detail.boundingBox(),bounds=await canvas.boundingBox();return Boolean(card&&bounds&&card.y>=bounds.y&&card.y+card.height<=bounds.y+bounds.height-12)}).toBe(true)
 const pos=await marker.boundingBox(),card=await detail.boundingBox(),bounds=await canvas.boundingBox()
 expect(card!.y+card!.height).toBeLessThanOrEqual(pos!.y+4)
 expect(card!.x).toBeGreaterThanOrEqual(bounds!.x-1)
 expect(card!.x+card!.width).toBeLessThanOrEqual(bounds!.x+bounds!.width+1)
 const before=await records(page)
 await detail.getByRole('button',{name:'Закрыть карточку заведения'}).click()
 await expect(detail).toHaveCount(0)
 await marker.click()
 await expect(detail).toBeVisible()
 await marker.press('Escape')
 await expect(detail).toHaveCount(0)
 const beforeDismiss=await mapPreference(page)
 const background=async()=>{
  const box=(await canvas.boundingBox())!,position={x:4,y:Math.floor(box.height*.5)}
  if(isMobile)await canvas.tap({position});else await canvas.click({position})
  await expect(detail).toHaveCount(0)
  // OpenLayers also dispatches a delayed singleclick after its 250 ms
  // double-click window. The dismiss gesture must not move the chosen
  // point or accidentally zoom after the card is already gone.
  await page.waitForTimeout(300)
  const after=await mapPreference(page)
  expect(after.point).toEqual(beforeDismiss.point)
  expect(after.view.zoom).toBeCloseTo(beforeDismiss.view.zoom,5)
 }
 if(isMobile)await marker.tap();else await marker.click()
 await expect(detail).toBeVisible()
 await background()
 // Cover the settled singleclick separately, not only the rapid pair.
 if(isMobile)await marker.tap();else await marker.click()
 await expect(detail).toBeVisible()
 await page.waitForTimeout(300)
 await background()
 expect(await records(page)).toEqual(before)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await expect(nav(page)).toBeVisible()
})

test('sheet follows the pointer before release and settles, cancels and exposes compact privacy help',async({page,isMobile})=>{
 await page.setViewportSize({width:390,height:844})
 let requests=0
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{requests++;return route.fulfill({json:{elements:[]}})})
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:16},point:{lat:56.835,lng:60.603},tiles:false}))})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),sheet=region.getByTestId('map-bottom-sheet'),handle=sheet.getByRole('button',{name:/панель/}),search=region.getByRole('searchbox',{name:'Найти место',exact:true})
 const help=sheet.getByRole('button',{name:'Приватность карты и поиск — пояснение'}),note=sheet.getByRole('note',{name:'Приватность карты и поиск — пояснение'})
 await expect(help).toBeInViewport()
 await expect(note).not.toBeVisible()
 await help.click();await expect(note).toBeVisible();await expect(note).toContainText('Private.coffee');await expect(note).toContainText('Подложка OSM выключена');await expect(note).toContainText('до 7 суток')
 await page.keyboard.press('Escape');await expect(note).not.toBeVisible()
 const before=await records(page),location=await mapPreference(page)
 const expanded=(await sheet.boundingBox())!.height
 const cdp=await page.context().newCDPSession(page)
 const drag=async(dy:number,cancel=false,waitForSettle=true,interrupt=false)=>{
  // Stabilize only the synthetic pointer's hitbox: sample and pause the
  // actual in-flight height transition, then use genuine CDP input to take it
  // over. The ordinary drags remain unpaused.
  const {x,y}=interrupt?await sheet.evaluate(el=>{
   const motion=el.getAnimations().find(animation=>animation instanceof CSSTransition&&animation.transitionProperty==='height')
   if(!motion||el.getAttribute('data-motion')!=='settle')throw new Error('Expected active height transition')
   motion.pause();motion.currentTime=80
   const button=el.querySelector('button[aria-expanded]')!,rect=button.getBoundingClientRect()
   const x=rect.x+rect.width*.8,y=rect.y+rect.height*.5,hit=document.elementFromPoint(x,y)
   if(hit!==button&&!button.contains(hit))throw new Error('Synthetic pointer must hit sheet handle')
   button.addEventListener('pointerdown',event=>Reflect.set(button,'__testPointerId',(event as PointerEvent).pointerId),{once:true})
   return {x,y}
  }):await handle.boundingBox().then(box=>({x:box!.x+box!.width*.8,y:box!.y+box!.height*.5}))
  if(interrupt){const height=(await sheet.boundingBox())!.height;expect(height).toBeGreaterThan(collapsed+1);expect(height).toBeLessThan(expanded-1)}
  if(isMobile)await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
  else await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1})
  if(interrupt){
   await expect(sheet).toHaveAttribute('data-motion','drag')
   expect(await handle.evaluate(button=>button.hasPointerCapture(Number(Reflect.get(button,'__testPointerId'))))).toBe(true)
  }
  const start=(await sheet.boundingBox())!.height
  if(isMobile)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+dy}]})
  else await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y:y+dy,button:'left',buttons:1})
  await expect(sheet).toHaveAttribute('data-motion','drag')
  const intermediate=(await sheet.boundingBox())!.height
  expect(Math.abs(intermediate-(start-dy))).toBeLessThanOrEqual(2)
  if(isMobile)await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
  else{
   if(cancel)await handle.evaluate(node=>{node.dispatchEvent(new PointerEvent('pointercancel',{pointerId:1,bubbles:true}))})
   await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y:y+dy,button:'left',buttons:0,clickCount:1})
  }
  if(waitForSettle)await expect(sheet).not.toHaveAttribute('data-motion',/./)
 }
 await drag(60)
 await expect(handle).toHaveAttribute('aria-expanded','false')
 const collapsed=(await sheet.boundingBox())!.height
 expect(collapsed).toBeLessThan(expanded-60)
 await expect(search).toBeInViewport();await expect(help).toBeInViewport()
 await drag(-60,true)
 await expect(handle).toHaveAttribute('aria-expanded','false')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(collapsed,0)
 await drag(-60)
 await expect(handle).toHaveAttribute('aria-expanded','true')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(expanded,0)
 // A second gesture takes control before the previous animation settles.
 await drag(60,false,false)
 await expect(sheet).toHaveAttribute('data-motion','settle')
 await drag(-40,false,true,true)
 await expect(handle).toHaveAttribute('aria-expanded','true')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(expanded,0)
 // Also interrupt an expansion from the compact detent in the opposite direction.
 await drag(60)
 await expect(handle).toHaveAttribute('aria-expanded','false')
 await drag(-60,false,false)
 await expect(sheet).toHaveAttribute('data-motion','settle')
 await drag(40,false,true,true)
 await expect(handle).toHaveAttribute('aria-expanded','false')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(collapsed,0)
 await drag(-60)
 await expect(handle).toHaveAttribute('aria-expanded','true')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(expanded,0)
 // The independent content area scrolls without changing either detent.
 const scroll=sheet.getByTestId('map-sheet-scroll'),scrollBox=(await scroll.boundingBox())!
 const sx=scrollBox.x+scrollBox.width*.8,sy=scrollBox.y+scrollBox.height*.8
 if(isMobile){
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:sx,y:sy}]})
  for(const dy of [25,50,75,100])await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:sx,y:sy-dy}]})
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
 }else{await page.mouse.move(sx,sy);await page.mouse.wheel(0,200)}
 await expect.poll(()=>scroll.evaluate(node=>node.scrollTop)).toBeGreaterThan(0)
 await expect(handle).toHaveAttribute('aria-expanded','true')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(expanded,0)
 await cdp.detach()
 await page.emulateMedia({reducedMotion:'reduce'})
 await handle.click();await expect(handle).toHaveAttribute('aria-expanded','false')
 await expect(sheet).not.toHaveAttribute('data-motion',/./)
 await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})
 await expect(search).toBeInViewport();await expect(help).toBeInViewport()
 await help.click();await expect(note).toBeVisible()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 expect(requests).toBe(1);expect(await records(page)).toEqual(before);expect((await mapPreference(page)).point).toEqual(location.point)
})

test('map search stays usable when the keyboard reduces only visualViewport',async({page})=>{
 await page.setViewportSize({width:390,height:844})
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
 let calls=0
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>{
  calls++
  return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:16},point:{lat:56.835,lng:60.603},tiles:false}))})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),canvas=region.getByRole('region',{name:'Интерактивная карта'}),sheet=region.getByTestId('map-bottom-sheet'),search=region.getByRole('searchbox',{name:'Найти место',exact:true})
 await expect(canvas).toBeVisible()
 await region.getByRole('button',{name:'Свернуть панель'}).click()
 const layoutHeight=await page.evaluate(()=>innerHeight)
 await search.focus()
 await expect(sheet).toHaveAttribute('data-expanded','true')
 await page.evaluate(()=>{
  const viewport=window.visualViewport!
  Object.defineProperty(viewport,'height',{configurable:true,get:()=>280})
  viewport.dispatchEvent(new Event('resize'))
 })
 await expect.poll(async()=>{const input=await search.boundingBox(),panel=await sheet.boundingBox(),mapBox=await canvas.boundingBox();return Boolean(input&&panel&&mapBox&&mapBox.height>=32&&input.y>=panel.y&&input.y+input.height<=panel.y+panel.height&&panel.y+panel.height<=281)}).toBe(true)
 expect(await page.evaluate(()=>innerHeight)).toBe(layoutHeight)
 await expect(search).toBeFocused()
 await search.fill('Тест')
 expect(calls).toBe(1)
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:16Z'))
 await search.press('Enter')
 await expect.poll(()=>calls).toBe(2)
 await search.blur()
 await page.evaluate(()=>{
  const viewport=window.visualViewport!
  Reflect.deleteProperty(viewport,'height')
  viewport.dispatchEvent(new Event('resize'))
 })
 await expect.poll(async()=>(await canvas.boundingBox())!.height).toBeGreaterThan(220)
 await expect(search).toBeInViewport()
})

test('collapsed map sheet ends at search and preserves pending results, errors and focus',async({page},info)=>{
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:00Z'))
 await page.setViewportSize({width:390,height:844})
 let calls=0,release:()=>void=()=>{}
 await page.route('https://overpass.private.coffee/api/interpreter*',async route=>{
  const call=++calls
  if(call===1)return route.fulfill({json:{elements:[]},headers:{'access-control-allow-origin':'*'}})
  await new Promise<void>(resolve=>{release=resolve})
  if(call===2)return route.fulfill({json:{elements:[{type:'node',id:987621,lat:56.835,lon:60.603,tags:{name:'Кафе тест',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
  return route.fulfill({status:503,body:'Service unavailable',headers:{'access-control-allow-origin':'*'}})
 })
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:16},point:{lat:56.835,lng:60.603},tiles:false}))})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),sheet=region.getByTestId('map-bottom-sheet'),canvas=region.getByRole('region',{name:'Интерактивная карта'}),handle=sheet.getByRole('button',{name:/панель/}),input=region.getByRole('searchbox',{name:'Найти место',exact:true})
 const details=sheet.locator('#map-search-details'),content=sheet.locator('#map-panel-content'),help=region.getByRole('button',{name:'Приватность карты и поиск — пояснение'})
 const collapse=async()=>{
  await expect(sheet).not.toHaveAttribute('data-motion',/./)
  await handle.click();await expect(handle).toHaveAttribute('aria-expanded','false')
  await expect(sheet).not.toHaveAttribute('data-motion',/./)
  for(const part of [details,content]){await expect(part).toHaveAttribute('hidden','');await expect(part).toHaveAttribute('inert','');await expect(part).not.toBeVisible()}
  await expect(input).toBeInViewport();await expect(help).toBeInViewport()
  await expect(region.getByRole('button',{name:'Искать по названию'})).not.toBeVisible()
  await expect(region.getByRole('button',{name:'Искать здесь'})).not.toBeVisible()
  await expect(region.getByText('При открытии карты с выбранным районом ищем поблизости. Не вводите личные данные.',{exact:true})).not.toBeVisible()
  const panel=(await sheet.boundingBox())!,field=(await input.boundingBox())!,question=(await help.boundingBox())!
  expect(panel.y+panel.height-Math.max(field.y+field.height,question.y+question.height)).toBeLessThanOrEqual(24)
  return panel.height
 }
 const focusSearch=async()=>{
  await input.focus();await expect(input).toBeFocused();await expect(handle).toHaveAttribute('aria-expanded','true')
  await expect(sheet).not.toHaveAttribute('data-motion',/./)
  await expect(details).toBeVisible();await expect(details).not.toHaveAttribute('inert','')
 }
 await expect(canvas).toBeVisible()
 const before=await records(page),location=await mapPreference(page),expanded=(await sheet.boundingBox())!.height
 const compact=await collapse()
 expect(compact).toBeLessThanOrEqual(128);expect(compact).toBeLessThan(expanded-100)
 expect(calls).toBe(1)
 await sheet.screenshot({path:info.outputPath('map-search-collapsed-390.png')})
 await focusSearch();await input.fill('Кафе');await expect(input).toBeFocused();expect(calls).toBe(1)
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:16Z'))
 await region.getByRole('button',{name:'Искать по названию'}).click();await expect.poll(()=>calls).toBe(2)
 expect(await collapse()).toBeCloseTo(compact,0)
 await expect(region.getByRole('button',{name:'Отменить поиск'})).not.toBeVisible()
 release()
 await expect(region.getByRole('button',{name:'Метка Кафе тест',exact:true})).toBeVisible()
 await expect(handle).toHaveAttribute('aria-expanded','false')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(compact,0)
 await expect(region.getByRole('heading',{name:'Результаты поиска'})).not.toBeVisible()
 await focusSearch();await expect(input).toHaveValue('Кафе')
 await expect(region.getByRole('heading',{name:'Результаты поиска'})).toBeVisible()
 await input.fill('Другое место');expect(calls).toBe(2)
 // Advance wall clock through the provider's existing 15-second limiter.
 await page.clock.setFixedTime(new Date('2026-12-29T12:00:32Z'))
 await region.getByRole('button',{name:'Искать по названию'}).click();await expect.poll(()=>calls).toBe(3)
 expect(await collapse()).toBeCloseTo(compact,0)
 release()
 const error=details.locator('[role=alert]')
 await expect(error).toHaveCount(1);await expect(error).not.toBeVisible()
 await expect(handle).toHaveAttribute('aria-expanded','false')
 expect((await sheet.boundingBox())!.height).toBeCloseTo(compact,0)
 // A query, result and error are not reset by collapse or focus.
 await input.focus();await expect(input).toBeFocused();await expect(input).toHaveValue('Другое место')
 await expect(handle).toHaveAttribute('aria-expanded','true');await expect(error).toBeVisible()
 await expect(region.getByRole('heading',{name:'Результаты поиска'})).toBeVisible()
 expect(calls).toBe(3)
 await page.emulateMedia({reducedMotion:'reduce'})
 await expect(sheet).not.toHaveAttribute('data-motion',/./);await collapse()
 await page.setViewportSize({width:320,height:760});await page.addStyleTag({content:'html{font-size:200%}'})
 await expect(input).toBeInViewport();await expect(help).toBeInViewport();await expect(error).not.toBeVisible()
 const narrow=(await sheet.boundingBox())!,field=(await input.boundingBox())!,question=(await help.boundingBox())!
 expect(narrow.y+narrow.height-Math.max(field.y+field.height,question.y+question.height)).toBeLessThanOrEqual(24)
 await expect(sheet).not.toHaveAttribute('data-motion',/./)
 await sheet.screenshot({path:info.outputPath('map-search-collapsed-320-large.png')})
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
 expect(await records(page)).toEqual(before)
 expect((await mapPreference(page)).point).toEqual(location.point)
})

test('one map tap selects an area after a selected marker is filtered out',async({page,isMobile})=>{
 await page.route('https://overpass.private.coffee/api/interpreter*',route=>route.fulfill({json:{elements:[{type:'node',id:987655,lat:56.835,lon:60.603,tags:{name:'Кафе тест',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}}))
 await page.addInitScript(()=>{localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}));localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:16},point:{lat:56.835,lng:60.603},tiles:false}))})
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),canvas=region.getByRole('region',{name:'Интерактивная карта'}),search=region.getByRole('searchbox',{name:'Найти место',exact:true})
 await expect(canvas).toBeVisible()
 await region.getByRole('button',{name:'Искать здесь'}).click()
 const marker=region.getByRole('button',{name:'Метка Кафе тест',exact:true})
 await expect(marker).toBeVisible();await marker.click()
 await expect(region.getByRole('region',{name:'Карточка заведения'})).toBeVisible()
 // Type as a person would, rather than emulating a second map click within
 // OpenLayers' 250 ms single/double-click window.
 await search.pressSequentially('Ничего похожего',{delay:25})
 await expect(marker).toHaveCount(0)
 await expect(region.getByRole('region',{name:'Карточка заведения'})).toHaveCount(0)
 const before=(await mapPreference(page)).point
 const box=(await canvas.boundingBox())!
 const position={x:30,y:Math.floor(box.height/2)}
 if(isMobile)await canvas.tap({position});else await canvas.click({position})
 await expect.poll(async()=>(await mapPreference(page)).point).not.toEqual(before)
})

test('vector map requests only the visible official MVT basemap after navigation and keeps attribution',async({page,isMobile})=>{
 if(isMobile)await page.setViewportSize({width:320,height:760})
 // At view zoom 4, the 512px source tile 3/4/4 is centered exactly on
 // this Mercator coordinate. Three separated horizontal line geometries
 // let us observe actual rendered canvas pixels, not just a mock request.
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lng:22.5,lat:Math.atan(Math.sinh(-Math.PI/8))*180/Math.PI},zoom:4},tiles:true}))
 })
 const varint=(value:number)=>{const bytes:number[]=[];do{let byte=value&127;value>>>=7;if(value)byte|=128;bytes.push(byte)}while(value);return Buffer.from(bytes)}
 const field=(n:number,b:Buffer)=>Buffer.concat([varint((n<<3)|2),varint(b.length),b])
 const num=(n:number,v:number)=>Buffer.concat([varint(n<<3),varint(v)])
 const pack=(values:number[])=>Buffer.concat(values.map(varint))
 const feature=(tag:number,offset:number)=>Buffer.concat([field(2,pack([0,tag])),num(3,2),field(4,pack([9,512,offset*2,10,6144,0]))])
 const layer=(name:string,key:string,values:Buffer[],features:Buffer[])=>field(3,Buffer.concat([num(15,2),field(1,Buffer.from(name)),...features.map(f=>field(2,f)),field(3,Buffer.from(key)),...values.map(v=>field(4,v)),num(5,4096)]))
 const tile=Buffer.concat([layer('boundaries','admin_level',[num(4,2),num(4,4)],[feature(0,1280),feature(1,2048)]),layer('streets','kind',[field(1,Buffer.from('primary'))],[feature(0,2688)])])
 const requests:string[]=[]
 await page.route('https://vector.openstreetmap.org/**',route=>{
  requests.push(route.request().url())
  return route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:route.request().url().endsWith('/3/4/4.mvt')?tile:Buffer.alloc(0)})
 })
 await page.goto('./');expect(requests).toHaveLength(0)
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),viewport=region.getByRole('region',{name:'Интерактивная карта'})
 await expect.poll(()=>requests.some(url=>url.endsWith('/3/4/4.mvt'))).toBe(true)
 const attribution=viewport.getByRole('link',{name:'OpenStreetMap contributors',exact:true})
 await expect(attribution).toBeVisible()
 // Collapse the panel to ensure the always-on-map attribution is not just
 // present in the accessibility tree, but actually reachable above it.
 await region.getByRole('button',{name:'Свернуть панель'}).click()
 await expect(region.getByRole('button',{name:'Развернуть панель'})).toHaveAttribute('aria-expanded','false')
 if(isMobile)await page.addStyleTag({content:'html{font-size:200%}'})
 const attributionReachable=()=>attribution.evaluate(link=>{
  const rects=[...link.getClientRects()]
  return rects.length>0&&rects.every(r=>{const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===link||link.contains(hit)})
 })
 await expect.poll(attributionReachable).toBe(true)
 // The transparent OL tile canvas has no other synthetic features. A strip
 // samples 64 CSS pixels around each line; even a dashed antialiased stroke
 // should have nontransparent pixels. National line must leave none.
 await expect.poll(()=>viewport.evaluate(host=>{
  const canvas=host.querySelector<HTMLCanvasElement>('.ol-layer canvas')
  if(!canvas)return null
  const h=host.getBoundingClientRect(),r=canvas.getBoundingClientRect(),ctx=canvas.getContext('2d')
  if(!ctx||!r.width||!r.height)return null
  const sx=canvas.width/r.width,sy=canvas.height/r.height
  return [-96,0,80].map(offset=>{
   const x=Math.round((h.x+h.width/2-32-r.x)*sx),y=Math.round((h.y+h.height/2+offset-4-r.y)*sy)
   const w=Math.round(64*sx),hh=Math.round(8*sy)
   if(x<0||y<0||x+w>canvas.width||y+hh>canvas.height)return null
   const rgba=ctx.getImageData(x,y,w,hh).data
   for(let i=3;i<rgba.length;i+=4)if(rgba[i]!>0)return true
   return false
  })
 })).toEqual([false,true,true])
 await expect(region.getByText('Часть подложки недоступна.',{exact:true})).toHaveCount(0)
 await region.getByRole('button',{name:'Развернуть панель'}).click()
 // A marker card must not cover the attribution either.
 await region.getByRole('button',{name:'Добавить вручную'}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить заведение'})
 await dialog.getByLabel('Название',{exact:true}).fill('Кафе тест')
 await dialog.getByLabel('Что за заведение').selectOption('cafe')
 await dialog.getByLabel('Широта').fill('-21,94');await dialog.getByLabel('Долгота').fill('22,5')
 await dialog.getByRole('button',{name:'Сохранить заведение'}).click()
 const popup=region.getByRole('region',{name:'Карточка заведения'})
 await expect(popup.getByRole('heading',{name:'Кафе тест'})).toBeVisible()
 await expect.poll(async()=>{
  const link=await attribution.boundingBox(),card=await popup.boundingBox()
  return Boolean(link&&card&&link.y+link.height<=card.y)
 }).toBe(true)
 await expect.poll(attributionReachable).toBe(true)
 await popup.getByRole('button',{name:'Закрыть карточку заведения'}).click()
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 const count=requests.length
 await page.waitForTimeout(300);expect(requests).toHaveLength(count)
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true)
})

test('failed tile-disable persistence never re-enables external tile intent on a later pan or reload',async({page})=>{
 await page.addInitScript(()=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  if(!localStorage.getItem('more-food:map-location:v1'))localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,view:{point:{lat:56.835,lng:60.603},zoom:15},point:{lat:56.835,lng:60.603},tiles:true}))
 })
 await page.goto('./');await page.getByRole('button',{name:'Карта',exact:true}).click()
 const region=map(page),canvas=region.getByRole('region',{name:'Интерактивная карта'})
 await expect(canvas).toBeVisible()
 await page.evaluate(()=>{
  const original=Storage.prototype.setItem
  Storage.prototype.setItem=function(key,value){
   if(key==='more-food:map-location:v1'&&JSON.parse(value).tiles===false){Storage.prototype.setItem=original;throw new DOMException('synthetic storage failure','QuotaExceededError')}
   return original.call(this,key,value)
  }
 })
 await region.getByRole('button',{name:'Скрыть подложку'}).click()
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
 await expect(page.getByText('Не удалось сохранить настройки карты.').first()).toBeVisible()
 await canvas.focus();await canvas.press('ArrowRight')
 await expect.poll(async()=>(await mapPreference(page)).tiles).toBe(false)
 await page.reload();await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(region.getByRole('button',{name:'Показать подложку OSM'})).toHaveAttribute('aria-pressed','false')
})

test('explicit venue and imported menu source language annotations preserve durable original text',async({page})=>{
 await page.goto('./')
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await map(page).getByRole('button',{name:'Добавить вручную'}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить заведение'})
 await dialog.getByLabel('Название',{exact:true}).fill('Test cafe')
 await dialog.getByLabel('Что за заведение').selectOption('cafe')
 await dialog.getByLabel('Широта').fill('56,835')
 await dialog.getByLabel('Долгота').fill('60,603')
 await dialog.getByTestId('original-language-editor').locator('summary').click()
 await dialog.getByRole('combobox',{name:'Язык: Название'}).fill('English')
 await dialog.getByRole('option',{name:/English/i}).first().click()
 await dialog.getByRole('button',{name:'Сохранить заведение'}).click()
 const detail=map(page).getByRole('region',{name:'Карточка заведения'})
 await expect(detail.getByRole('heading',{name:'Test cafe',exact:true})).toBeVisible()
 await expect(detail.getByText(/Оригинал: English/i)).toBeVisible()
 await detail.getByRole('button',{name:'Импортировать меню'}).click()
 const importer=page.getByRole('dialog',{name:'Добавить меню'})
 await importer.getByRole('button',{name:'Через ChatGPT'}).click()
 const supplied={schemaVersion:1,venueName:null,currency:'RUB',items:[{title:'Test dish',category:null,description:'Mixed original note',portion:{amount:300,unit:'g'},price:null,ingredients:[{name:'Rice',amount:100,unit:'g',source:'printed',amountSource:'printed'}],nutrition:null,rawText:null,page:1,warnings:[]}],unparsedLines:[]}
 await importer.getByLabel('JSON меню').fill(JSON.stringify(supplied))
 await importer.getByRole('button',{name:'Предпросмотр'}).click()
 await expect(importer.getByText('Test dish',{exact:true})).toBeVisible()
 await importer.getByText('Язык исходного текста',{exact:true}).first().click()
 await importer.getByTestId('original-language-editor').first().locator('summary').click()
 await importer.getByRole('combobox',{name:'Язык: Название блюда'}).fill('English')
 await importer.getByRole('option',{name:/English/i}).first().click()
 await importer.getByRole('button',{name:'Подтвердить выбранные блюда'}).click()
 await expect(detail.getByText('Test dish',{exact:true})).toBeVisible()
 await expect(detail.getByText(/Оригинал: English/i)).toHaveCount(2)
 const domain=await records(page)
 expect(domain.venues).toEqual([expect.objectContaining({name:'Test cafe'})])
 expect(domain.recipes).toContainEqual(expect.objectContaining({title:'Test dish',description:'Mixed original note'}))
 expect(domain.recipeItems).toContainEqual(expect.objectContaining({ingredientName:'Rice'}))
 const annotations=await page.evaluate(()=>new Promise<{key:string;locale:string;sourceHash:string}[]>((resolve,reject)=>{
  const req=indexedDB.open('more-food-original-text');req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{const db=req.result,rows=db.transaction('annotations','readonly').objectStore('annotations').getAll();rows.onsuccess=()=>{db.close();resolve(rows.result)};rows.onerror=()=>reject(rows.error)}
 }))
 expect(annotations.map(({key,locale})=>({key:JSON.parse(key),locale}))).toEqual(expect.arrayContaining([
  {key:['venue',domain.venues![0]!.id,'name'],locale:'en'},
  {key:['menu',domain.recipes!.find(row=>row.title==='Test dish')!.id,'title'],locale:'en'},
 ]))
 expect(annotations).toHaveLength(2)
 expect(annotations.every(row=>Object.keys(row).sort().join(',')==='key,locale,sourceHash'&&/^[a-f0-9]{64}$/.test(row.sourceHash))).toBe(true)
})
