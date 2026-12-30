import {expect,test,type Page} from '@playwright/test'
import {fromLonLat,toLonLat} from 'ol/proj.js'
import {createXYZ} from 'ol/tilegrid.js'
const grid=createXYZ({maxZoom:14,tileSize:512}),tile=grid.getTileCoordForCoordAndZ(fromLonLat([60.605,56.836]),14),extent=grid.getTileCoordExtent(tile)
const [lng,lat]=toLonLat([(extent[0]!+extent[2]!)/2,(extent[1]!+extent[3]!)/2])
const point={lng:lng!,lat:lat!}
const endpoint='https://overpass.private.coffee/api/interpreter'
const third='https://ovp.dresel.systems/api-as/interpreter'
const map=(page:Page)=>page.getByRole('region',{name:'Карта заведений'})
const places=(page:Page)=>map(page).getByRole('region',{name:'Места на карте'})
const reportAction=(page:Page)=>page.locator('[data-notification-host]').getByRole('button',{name:'Сообщить об ошибке',exact:true})
const incidentCount=(page:Page)=>page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith('more-food:diagnostics:incident:v1:')).length)
async function assertNoMapIncident(page:Page){
 // The report provider uses a zero-delay timer for generic notices.
 await page.evaluate(()=>new Promise<void>(resolve=>setTimeout(resolve,0)))
 await expect(reportAction(page)).toHaveCount(0)
 expect(await incidentCount(page)).toBe(0)
}
function fixtureTile(){
 const v=(n:number)=>{const result=[];do{const b=n&127;n>>>=7;result.push(b|(n?128:0))}while(n);return Buffer.from(result)}
 const field=(tag:number,data:Buffer)=>Buffer.concat([v(tag*8+2),v(data.length),data])
 const num=(tag:number,value:number)=>Buffer.concat([v(tag*8),v(value)])
 const packed=(ns:number[])=>Buffer.concat(ns.map(v))
 const stringValue=(s:string)=>field(1,Buffer.from(s))
 const feature=(tags:number[],x:number,y:number)=>Buffer.concat([field(2,packed(tags)),num(3,1),field(4,packed([9,2*x,2*y]))])
 return field(3,Buffer.concat([num(15,2),field(1,Buffer.from('pois')),
  field(2,feature([0,0,1,1],2048,2048)),field(2,feature([0,0,1,1],2048,2048)),
  field(2,feature([0,2,2,3],2070,2048)),field(2,feature([0,4,2,5],2048,2060)),
  ...['name','amenity','shop'].map(k=>field(3,Buffer.from(k))),
  ...['Кафе с карты','cafe','Магазин с карты','supermarket','Не продуктовый','clothes'].map(x=>field(4,stringValue(x))),num(5,4096)]))
}
async function setup(page:Page){
 const tiles:string[]=[]
 await page.addInitScript(p=>{
  localStorage.setItem('more-food:onboarding:v2',JSON.stringify({version:2,enabled:false,seen:[]}))
  if(!localStorage.getItem('more-food:map-location:v1'))localStorage.setItem('more-food:map-location:v1',JSON.stringify({version:1,point:p,view:{point:p,zoom:15},tiles:true}))
 },point)
 await page.route('https://vector.openstreetmap.org/**',route=>{
  tiles.push(route.request().url())
  return route.fulfill({contentType:'application/vnd.mapbox-vector-tile',headers:{'access-control-allow-origin':'*'},body:route.request().url().endsWith('/'+tile.join('/')+'.mvt')?fixtureTile():Buffer.alloc(0)})
 })
 await page.goto('./');return tiles
}
async function open(page:Page){
 await page.getByRole('button',{name:'Карта',exact:true}).click()
 await expect(map(page)).toBeVisible()
}
test('automatic opening uses bounded provider then independent outage fallback then visible tiles; local save keeps honest provenance',async({page})=>{
 const calls:string[]=[]
 const tiles=await setup(page)
 await page.route(endpoint+'*',route=>{calls.push('primary');return route.fulfill({status:504,headers:{'access-control-allow-origin':'*','Retry-After':'15'},body:'unavailable'})})
 await page.route(third+'*',route=>{calls.push('dresel');return route.fulfill({status:503,headers:{'access-control-allow-origin':'*','Retry-After':'15'},body:'unavailable'})})
 await open(page)
 await expect.poll(()=>calls).toEqual(['primary','dresel'])
 await expect(places(page).getByRole('button',{name:'Кафе с карты',exact:true})).toHaveCount(1)
 await expect(places(page).getByRole('button',{name:'Магазин с карты',exact:true})).toBeVisible()
 await expect(places(page).getByText('Не продуктовый')).toHaveCount(0)
 await expect(places(page)).toContainText('неполная выборка')
 await expect(map(page).getByRole('alert')).toContainText('Поиск заведений')
 await expect(reportAction(page)).toHaveCount(1)
 expect(await incidentCount(page)).toBe(1)
 await page.locator('[data-notification-host] [data-notice-id]').filter({has:page.getByRole('button',{name:'Сообщить об ошибке',exact:true})}).getByRole('button',{name:'Закрыть уведомление'}).click()
 const count=tiles.length
 const search=map(page).getByRole('searchbox',{name:'Поиск мест'})
 await search.fill('Кафе с карты');await expect(places(page).getByRole('button',{name:'Магазин с карты',exact:true})).toHaveCount(0)
 await search.clear();await expect(places(page).getByRole('button',{name:'Магазин с карты',exact:true})).toBeVisible()
 // Local filter/action never fetches a search endpoint or requests additional tiles.
 await expect.poll(()=>calls).toEqual(['primary','dresel'])
 expect(tiles.length).toBe(count)
 await places(page).getByRole('listitem').filter({hasText:'Кафе с карты'}).getByRole('button',{name:'Сохранить место'}).click()
 const dialog=page.getByRole('dialog',{name:'Добавить заведение'})
 await expect(dialog.getByLabel('Название',{exact:true})).toHaveValue('Кафе с карты')
 await expect(dialog).toContainText('без идентификатора объекта')
 await dialog.getByRole('button',{name:'Сохранить заведение'}).click()
 await expect(dialog).toHaveCount(0)
 const rows=await page.evaluate(()=>new Promise<Record<string,unknown>[]>((resolve,reject)=>{
  const req=indexedDB.open('more-food');req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,r=db.transaction('venues','readonly').objectStore('venues').getAll();r.onsuccess=()=>{db.close();resolve(r.result)};r.onerror=()=>reject(r.error)}
 }))
 expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({name:'Кафе с карты',source:'other',sourceUrl:'https://www.openstreetmap.org/copyright'})
 expect(rows[0]).not.toHaveProperty('sourceId');expect(rows[0]).not.toHaveProperty('fetchedAt')
 expect(calls).toEqual(['primary','dresel'])
})
test('initial nearby search caches and restores results, third-source attribution visible and no request on typing',async({page})=>{
 const calls:string[]=[]
 await setup(page)
 await page.route(endpoint+'*',route=>{calls.push('primary');return route.fulfill({status:504,headers:{'access-control-allow-origin':'*'}})})
 await page.route(third+'*',route=>{calls.push('dresel');return route.fulfill({json:{elements:[{type:'node',id:123456,lat:point.lat,lon:point.lng,tags:{name:'Кафе независимого поиска',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})})
 await open(page)
 await expect(map(page).getByRole('button',{name:'Кафе независимого поиска',exact:true})).toBeVisible()
 await expect(map(page).getByText(/Dresel · Получено/)).toBeVisible()
 await assertNoMapIncident(page)
 expect(calls).toEqual(['primary','dresel'])
 await map(page).getByRole('searchbox',{name:'Поиск мест'}).fill('Кафе')
 await map(page).getByRole('searchbox',{name:'Поиск мест'}).clear()
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await open(page)
 await expect(map(page).getByRole('button',{name:'Кафе независимого поиска',exact:true})).toBeVisible()
 expect(calls).toEqual(['primary','dresel'])
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 await page.context().setOffline(true)
 await open(page)
 await expect(map(page).getByRole('button',{name:'Кафе независимого поиска',exact:true})).toBeVisible()
 await expect.poll(()=>calls).toEqual(['primary','dresel'])
 await page.context().setOffline(false)
})
test('stale recovered cache retains provider error diagnostics without report action',async({page})=>{
 const start=new Date('2026-12-30T10:00:00Z'),calls:string[]=[]
 let unavailable=false
 await page.clock.setFixedTime(start)
 await setup(page)
 await page.route(endpoint+'*',route=>{
  calls.push('primary')
  if(unavailable)return route.fulfill({status:504,headers:{'access-control-allow-origin':'*'}})
  return route.fulfill({json:{elements:[{type:'node',id:123458,lat:point.lat,lon:point.lng,tags:{name:'Сохранённое кафе',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
 })
 await page.route(third+'*',route=>{calls.push('dresel');return route.abort()})
 await open(page)
 await expect(map(page).getByRole('button',{name:'Сохранённое кафе',exact:true})).toBeVisible()
 await page.getByRole('button',{name:'Назад к разделу'}).click()
 unavailable=true
 await page.clock.setFixedTime(new Date(start.getTime()+24*3600_000+1000))
 await open(page)
 await expect(map(page).getByRole('button',{name:'Сохранённое кафе',exact:true})).toBeVisible()
 await expect(map(page).getByText('Устаревшие результаты. Сервис поиска недоступен.',{exact:true})).toBeVisible()
 expect(calls).toEqual(['primary','primary'])
 await assertNoMapIncident(page)
})

test('automatic initial 429 never invokes independent endpoint, local map remains',async({page})=>{
 let primary=0,secondary=0
 await setup(page)
 await page.route(endpoint+'*',route=>{primary++;return route.fulfill({status:429,headers:{'access-control-allow-origin':'*','Retry-After':'60'}})})
 await page.route(third+'*',route=>{secondary++;return route.abort()})
 await open(page)
 await expect(places(page).getByRole('button',{name:'Кафе с карты',exact:true})).toBeVisible()
 await expect(map(page).getByRole('alert')).toContainText('ограничил')
 await assertNoMapIncident(page)
 expect(primary).toBe(1);expect(secondary).toBe(0)
})

test('simultaneous map openings share the active lookup and avoid concurrent remote requests',async({page,context})=>{
 let calls=0,secondary=0,release=()=>{}
 await setup(page)
 const second=await context.newPage()
 try{
  await setup(second)
  await page.route(endpoint+'*',async route=>{
   calls++;await new Promise<void>(resolve=>{release=resolve})
   return route.fulfill({json:{elements:[{type:'node',id:123457,lat:point.lat,lon:point.lng,tags:{name:'Общий поиск',amenity:'cafe'}}]},headers:{'access-control-allow-origin':'*'}})
  })
  await second.route(endpoint+'*',route=>{calls++;return route.fulfill({json:{elements:[]}})})
  for(const tab of [page,second])await tab.route(third+'*',route=>{secondary++;return route.abort()})
  await open(page);await expect.poll(()=>calls).toBe(1)
  await open(second)
  await expect(places(second).getByRole('button',{name:'Кафе с карты',exact:true})).toBeVisible()
  await expect(map(second).getByRole('alert')).toContainText(/другом окне|ограничил/)
  expect(calls).toBe(1);expect(secondary).toBe(0)
  release()
  await expect(map(page).getByRole('button',{name:'Общий поиск',exact:true})).toBeVisible()
  await second.getByRole('button',{name:'Назад к разделу'}).click()
  await open(second)
  await expect(map(second).getByRole('button',{name:'Общий поиск',exact:true})).toBeVisible()
  expect(calls).toBe(1);expect(secondary).toBe(0)
 }finally{release();await second.close()}
})
