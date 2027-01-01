import {journal} from '../diagnostics/journal'
import 'fake-indexeddb/auto'
import {describe,it,expect,vi} from 'vitest'
import {canSearch,distanceKm,parseOverpass,OverpassProvider,buildOverpassQuery,VenueSearchInputError,matchesVenueCandidate,DexieVenueCache,type VenueCache,type VenueCacheEntry} from './overpass'
const bounds={south:56.834,west:60.6,north:56.837,east:60.607},time='2026-12-27T10:00:00.000Z'
const elements=[{type:'node',id:1,lat:56.835,lon:60.603,tags:{name:'Кафе',amenity:'cafe'}},{type:'way',id:1,center:{lat:56.835,lon:60.603},tags:{name:'<img>',shop:'supermarket'}},{type:'node',id:2,lat:900,lon:0,tags:{name:'invalid',amenity:'cafe'}}]
const ok=()=>new Response(JSON.stringify({elements}))
describe('bounded local map provider',()=>{
 it('safe bounds, unique source type ids and no fabricated points',()=>{
  expect(canSearch(bounds)).toBe(true);expect(canSearch({south:0,west:0,north:2,east:2})).toBe(false)
  expect(distanceKm({lat:0,lng:0},{lat:0,lng:1})).toBeCloseTo(111.195,2)
  const rows=parseOverpass({elements},bounds,time)
  expect(rows.map(x=>x.sourceId)).toEqual(['node/1','way/1']);expect(rows[1]).toMatchObject({name:'<img>',approximate:true})
 })
 it('Cyrillic alias/brand matching, expanded tags and safe metadata',()=>{
  const rows=parseOverpass({elements:[{type:'relation',id:10,center:{lat:56.835,lon:60.603},tags:{name:'Pykh', 'name:ru':'Пых',brand:'Пятёрочка',alt_name:'Пекарня',shop:'bakery','addr:city':'Екатеринбург','addr:street':'Мира','addr:housenumber':'1',website:'javascript:alert(1)',phone:'+7 1',opening_hours:'24/7'}}]},bounds,time)
  expect(rows[0]).toMatchObject({name:'Пых',kind:'grocery',address:'Екатеринбург, Мира 1',metadata:{brand:'Пятёрочка',altNames:['Pykh','Пекарня'],phone:'+7 1',openingHours:'24/7'}})
  expect(rows[0]?.metadata?.website).toBeUndefined()
  for(const query of ['пятерочка','ПЕКАРНЯ','Pykh'])expect(matchesVenueCandidate(rows[0]!,query)).toBe(true)
 })
 it('explicit POST only, memory cache and limit, no network on invalid bounds',async()=>{
  const request=vi.fn<typeof fetch>(async()=>ok());let now=Date.parse(time)
  const provider=new OverpassProvider(request,()=>now)
  await expect(provider.search({south:0,west:0,north:2,east:2})).rejects.toThrow();expect(request).not.toHaveBeenCalled()
  expect(await provider.search(bounds)).toHaveLength(2);expect(request).toHaveBeenCalledTimes(1)
  const [url,opts]=request.mock.calls[0]!;expect(String(url)).toBe('https://overpass.private.coffee/api/interpreter')
  expect(opts?.body).toBeInstanceOf(URLSearchParams);expect((opts?.body as URLSearchParams).get('data')).toContain('out center 81')
  expect(opts).toMatchObject({method:'POST',credentials:'omit',redirect:'error'})
  await provider.search(bounds);expect(request).toHaveBeenCalledTimes(1)
  await expect(provider.search({...bounds,east:60.608})).rejects.toThrow(/ограничил/)
  now+=15000;await provider.search({...bounds,east:60.608});expect(request).toHaveBeenCalledTimes(2)
 })
 it('query and category use fixed selectors, escaped literal, never raw QL',()=>{
  const q=buildOverpassQuery(bounds,{category:'grocery',query:'ПЯТЁРОЧКА" ]; out; .+*?'})
  expect(q).toContain('[пП][яЯ][тТ][еЕёЁ]')
  expect(q).toContain('["brand"~')
  expect(q).not.toContain('fast_food')
  expect(q).not.toContain('"]; out;')
  expect(q).toContain('out center 81;')
  expect(()=>buildOverpassQuery(bounds,{query:'a'})).toThrow()
  expect(()=>buildOverpassQuery(bounds,{query:'a'.repeat(81)})).toThrow()
 })
 it('truncation probe, query cache identity, and final normalized match',async()=>{
  const rows=Array.from({length:81},(_,i)=>({...elements[0],id:i+1,tags:{name:'Кафе Ёж',amenity:'cafe'}}))
  const request=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify({elements:rows})))
  const provider=new OverpassProvider(request)
  const result=await provider.searchDetailed(bounds,{category:'food',query:'еж'})
  expect(result).toMatchObject({truncated:true,stale:false,fromCache:false});expect(result.rows).toHaveLength(80)
  expect(await provider.searchDetailed(bounds,{category:'food',query:'ЁЖ'})).toMatchObject({fromCache:true});expect(request).toHaveBeenCalledTimes(1)
 })
 it('never falls back or bypasses retry-after on temporary failure and 429',async()=>{
  let now=Date.parse(time)
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('',{status:504,headers:{'Retry-After':'120'}})).mockResolvedValueOnce(ok())
  const provider=new OverpassProvider(request,()=>now)
  await expect(provider.search(bounds)).rejects.toMatchObject({retryAt:now+120000})
  now+=15000;await expect(provider.search({...bounds,east:60.608})).rejects.toThrow();expect(request).toHaveBeenCalledTimes(1)
  now+=105000;await expect(provider.search(bounds)).resolves.toHaveLength(2)
  const limited=vi.fn<typeof fetch>().mockResolvedValue(new Response('',{status:429}))
  await expect(new OverpassProvider(limited).search(bounds)).rejects.toThrow(/ограничил/)
  expect(limited).toHaveBeenCalledTimes(1)
  const canceled=new AbortController();canceled.abort()
  await expect(new OverpassProvider(limited).search(bounds,canceled.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(limited).toHaveBeenCalledTimes(1)
 })
 it('only one active request, abort does not cache or start another provider',async()=>{
  let finish!: (response:Response)=>void
  const request=vi.fn<typeof fetch>(()=>new Promise(resolve=>{finish=resolve})),provider=new OverpassProvider(request)
  const ctl=new AbortController(),pending=provider.search(bounds,ctl.signal)
  await vi.waitFor(()=>expect(request).toHaveBeenCalledTimes(1))
  await expect(provider.search({...bounds,east:60.608})).rejects.toThrow(/текущего/)
  ctl.abort();finish(ok());await expect(pending).rejects.toMatchObject({name:'AbortError'})
  expect(request).toHaveBeenCalledTimes(1)
 })
 it('distinguishes provider timeout from explicit cancellation',async()=>{
  vi.useFakeTimers()
  try{
   const request=vi.fn<typeof fetch>((_url,opts)=>new Promise((_resolve,reject)=>opts?.signal?.addEventListener('abort',()=>reject(new DOMException('timeout','AbortError')))))
   const operation=new OverpassProvider(request).search(bounds)
   const assertion=expect(operation).rejects.toThrow(/не успел ответить/)
   await vi.advanceTimersByTimeAsync(12000);await assertion
   expect(request).toHaveBeenCalledTimes(1)
  }finally{vi.useRealTimers()}
 })
 it('rejects corrupted cache fields, metadata, timestamp and unsafe source IDs',async()=>{
  const at=Date.parse(time),key='osm-v1|https://overpass.private.coffee/api/interpreter|'+buildOverpassQuery(bounds)
  const row=parseOverpass({elements},bounds,time)[0]!
  const valid:VenueCacheEntry={key,at,result:{rows:[row],fetchedAt:time,truncated:false}}
  const bad=[
   {...valid,result:{...valid.result,extra:true}},
   {...valid,result:{...valid.result,rows:[{...row,privateField:'x'}]}},
   {...valid,result:{...valid.result,rows:[{...row,metadata:{hidden:'x'}}]}},
   {...valid,result:{...valid.result,fetchedAt:'2026-12-27T10:00:00Z',rows:[{...row,fetchedAt:'2026-12-27T10:00:00Z'}]}},
   {...valid,result:{...valid.result,rows:[{...row,sourceId:'node/99999999999999999999999999',sourceUrl:'https://www.openstreetmap.org/node/99999999999999999999999999'}]}}
  ]
  const request=vi.fn<typeof fetch>(async()=>ok())
  for(const entry of bad){
   const cache:VenueCache={get:async()=>entry as unknown as VenueCacheEntry,put:async()=>{},clear:async()=>{}}
   expect(await new OverpassProvider(request,()=>at,cache).searchDetailed(bounds)).toMatchObject({fromCache:false})
  }
  expect(request).toHaveBeenCalledTimes(bad.length)
 })
 it('diagnoses transport failure and stale cache fallback without a query or coordinates',async()=>{
  let now=Date.parse(time)
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(ok()).mockRejectedValue(new TypeError('secret provider URL'))
  const provider=new OverpassProvider(request,()=>now)
  const spy=vi.spyOn(journal,'record')
  try{
   await provider.searchDetailed(bounds)
   now+=86400001
   expect(await provider.searchDetailed(bounds)).toMatchObject({stale:true,fromCache:true})
   const stale=spy.mock.calls.filter(c=>c[0]==='map'&&c[1]==='search'&&c[2]==='success').at(-1)
   expect(stale?.[5]?.context).toMatchObject({endpoint:'poi-search',cache:'hit',network:'error',outcome:'partial'})
   now+=7*86400000
   await expect(provider.searchDetailed(bounds)).rejects.toMatchObject({code:'network'})
   expect(JSON.stringify(spy.mock.calls)).not.toMatch(/secret provider|56\.834|60\.607/)
  }finally{spy.mockRestore()}
 })
 it('persistent cache survives new provider and serves stale when offline, expires after seven days',async()=>{
  let now=Date.parse(time)
  const cache=new DexieVenueCache('poi-test-'+crypto.randomUUID()),request=vi.fn<typeof fetch>(async()=>ok()),offline=vi.fn<typeof fetch>().mockRejectedValue(new TypeError('network'))
  try{
   const first=await new OverpassProvider(request,()=>now,cache).searchDetailed(bounds)
   expect(first.fromCache).toBe(false)
   expect(await new OverpassProvider(offline,()=>now,cache).searchDetailed(bounds)).toMatchObject({fromCache:true,stale:false});expect(offline).not.toHaveBeenCalled()
   now+=86400001;const stale=await new OverpassProvider(offline,()=>now,cache).searchDetailed(bounds)
   expect(stale).toMatchObject({fromCache:true,stale:true,fetchedAt:first.fetchedAt,rows:first.rows})
   now+=7*86400000;await expect(new OverpassProvider(offline,()=>now,cache).search(bounds)).rejects.toThrow(/недоступен/)
   // Expired rows are physically evicted on read, even while offline.
   now=Date.parse(time);await expect(new OverpassProvider(offline,()=>now,cache).search(bounds)).rejects.toThrow(/недоступен/)
   expect(await new OverpassProvider(offline,()=>now,cache).clearCache()).toBe(true)
   now=Date.parse(time);await expect(new OverpassProvider(offline,()=>now,cache).search(bounds)).rejects.toThrow(/недоступен/)
  }finally{cache.close()}
 })
})

describe('nearby cache and independent outage fallback',()=>{
 it('chooses only verified region and never rotates for 429, empty or abort',async()=>{
  const {VenueSearchCoordinator}=await import('./overpass'),{dreselRegion}=await import('./dresel-region')
  expect(dreselRegion(bounds)).toBe('asia')
  expect(dreselRegion({south:55.747,west:37.602,north:55.759,east:37.625})).toBe('europe')
  expect(dreselRegion({south:-23.55,west:-46.64,north:-23.54,east:-46.63})).toBeUndefined()
  const request=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('',{status:504,headers:{'Retry-After':'120'}})).mockResolvedValueOnce(ok())
  const now=Date.parse(time),provider=new VenueSearchCoordinator(request,()=>now)
  const result=await provider.searchDetailed(bounds)
  expect(result).toMatchObject({provider:'dresel',fromCache:false});expect(result.rows).toHaveLength(2)
  expect(request.mock.calls.map(c=>String(c[0]))).toEqual(['https://overpass.private.coffee/api/interpreter','https://ovp.dresel.systems/api-as/interpreter'])
  // Cached independent result is reused without touching the failed endpoint.
  expect(await provider.searchDetailed(bounds)).toMatchObject({provider:'dresel',fromCache:true})
  await expect(provider.searchDetailed({...bounds,east:60.608})).rejects.toMatchObject({retryAt:now+120000});expect(request).toHaveBeenCalledTimes(2)
  for(const response of [new Response('',{status:429,headers:{'Retry-After':'100'}}),new Response('',{status:503,headers:{'X-RateLimit-Remaining':'0','Retry-After':'100'}}),new Response(JSON.stringify({elements:[]})),new Response('',{status:404})]){
   const fn=vi.fn<typeof fetch>(async()=>response),other=new VenueSearchCoordinator(fn)
   if(response.status===200)expect(await other.searchDetailed(bounds)).toMatchObject({rows:[],provider:'privateCoffee'})
   else await expect(other.searchDetailed(bounds)).rejects.toThrow()
   expect(fn).toHaveBeenCalledTimes(1)
  }
  const controller=new AbortController(),abort=vi.fn<typeof fetch>(async()=>{controller.abort();throw new DOMException('aborted','AbortError')})
  await expect(new VenueSearchCoordinator(abort).searchDetailed(bounds,{},controller.signal)).rejects.toMatchObject({name:'AbortError'})
  expect(abort).toHaveBeenCalledTimes(1)
 })
 it('honors Retry-After on an independent 502 outage and other non-success statuses',async()=>{
  const {VenueSearchCoordinator}=await import('./overpass')
  let now=Date.parse(time)
  const search=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('',{status:502,headers:{'Retry-After':'120'}})).mockResolvedValueOnce(ok())
  const coordinator=new VenueSearchCoordinator(search,()=>now)
  expect(await coordinator.searchDetailed(bounds)).toMatchObject({provider:'dresel'})
  now+=16000
  await expect(coordinator.searchDetailed({...bounds,east:60.608})).rejects.toMatchObject({retryAt:Date.parse(time)+120000})
  expect(search).toHaveBeenCalledTimes(2)
  const unexpected=vi.fn<typeof fetch>().mockResolvedValue(new Response('',{status:500,headers:{'Retry-After':'120'}}))
  const other=new VenueSearchCoordinator(unexpected,()=>now)
  await expect(other.searchDetailed(bounds)).rejects.toMatchObject({retryAt:now+120000})
  await expect(other.searchDetailed({...bounds,east:60.608})).rejects.toMatchObject({retryAt:now+120000})
  expect(unexpected).toHaveBeenCalledTimes(1)
 })
 it('reuses stale nearby independent cache on a throttle without a remote rotation',async()=>{
  const {VenueSearchCoordinator}=await import('./overpass')
  const at=Date.parse(time),cache=new DexieVenueCache('nearby-stale-'+crypto.randomUUID())
  try{
   const seed=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('',{status:504})).mockResolvedValueOnce(ok())
   await new VenueSearchCoordinator(seed,()=>at,cache).searchDetailed(bounds)
   const search=vi.fn<typeof fetch>().mockResolvedValue(new Response('',{status:429,headers:{'Retry-After':'60'}}))
   const result=await new VenueSearchCoordinator(search,()=>at+86400001,cache).searchDetailed({...bounds,east:60.6075},{nearby:true})
   expect(result).toMatchObject({provider:'dresel',nearby:true,fromCache:true,stale:true})
   expect(search).toHaveBeenCalledTimes(1)
  }finally{cache.close()}
 })
 it('bounds memory cache across providers even when persistent storage fails',async()=>{
  const {VenueSearchCoordinator}=await import('./overpass')
  let now=Date.parse(time),index=0
  const unavailable=async():Promise<never>=>{throw new Error('storage blocked')}
  const cache:VenueCache={get:unavailable,put:unavailable,list:unavailable,clear:unavailable}
  const search=vi.fn<typeof fetch>(async input=>String(input).includes('private.coffee')&&index%2===1?new Response('',{status:504}):new Response(JSON.stringify({elements:[]})))
  const coordinator=new VenueSearchCoordinator(search,()=>now,cache)
  for(index=0;index<9;index++){await coordinator.searchDetailed(bounds,{query:'Тест '+index});now+=16000}
  const count=search.mock.calls.length
  expect(await coordinator.searchDetailed(bounds,{query:'Тест 8'})).toMatchObject({fromCache:true});expect(search).toHaveBeenCalledTimes(count)
  index=10;expect(await coordinator.searchDetailed(bounds,{query:'Тест 0'})).toMatchObject({fromCache:false});expect(search).toHaveBeenCalledTimes(count+1)
 })
 it('fresh overlapping nearby cache is clipped and labelled partial, expires and does not match another query/category',async()=>{
  const {VenueSearchCoordinator}=await import('./overpass')
  const at=Date.parse(time),cache=new DexieVenueCache('nearby-'+crypto.randomUUID()),fn=vi.fn<typeof fetch>(async()=>ok())
  try{
   await new VenueSearchCoordinator(fn,()=>at,cache).searchDetailed(bounds)
   const expanded={...bounds,east:60.6075}
   const prior=await new VenueSearchCoordinator(fn,()=>at,cache).searchDetailed(expanded,{nearby:true})
   expect(prior).toMatchObject({provider:'privateCoffee',nearby:true,truncated:true,fromCache:true});expect(prior.rows).toHaveLength(2)
   expect(fn).toHaveBeenCalledTimes(1)
   await new VenueSearchCoordinator(fn,()=>at,cache).searchDetailed(expanded,{category:'food',nearby:true})
   expect(fn).toHaveBeenCalledTimes(2)
   await new VenueSearchCoordinator(fn,()=>at+86400001,cache).searchDetailed(expanded,{nearby:true})
   expect(fn).toHaveBeenCalledTimes(3)
  }finally{cache.close()}
 })
})

it('preserves typed input reasons without parsing localized message text',()=>{
 try{buildOverpassQuery(bounds,{query:'a'});throw new Error('expected validation')}catch(error){
  expect(error).toBeInstanceOf(VenueSearchInputError)
  expect(error).toMatchObject({reason:'searchNameLength',message:'Укажите от 2 до 80 символов названия.'})
 }
})
