import {describe,it,expect,vi} from 'vitest'
import {canSearch,distanceKm,parseOverpass,OverpassProvider} from './overpass'
const bounds={south:56.834,west:60.6,north:56.837,east:60.607},time='2026-12-27T10:00:00.000Z'
const elements=[{type:'node',id:1,lat:56.835,lon:60.603,tags:{name:'Кафе',amenity:'cafe'}},{type:'way',id:1,center:{lat:56.835,lon:60.603},tags:{name:'<img>',shop:'supermarket'}},{type:'node',id:2,lat:900,lon:0,tags:{name:'invalid',amenity:'cafe'}}]
describe('bounded local map provider',()=>{
 it('safe bounds, unique source type ids and no fabricated points',()=>{
  expect(canSearch(bounds)).toBe(true);expect(canSearch({south:0,west:0,north:2,east:2})).toBe(false)
  expect(distanceKm({lat:0,lng:0},{lat:0,lng:1})).toBeCloseTo(111.195,2)
  const rows=parseOverpass({elements},bounds,time)
  expect(rows.map(x=>x.sourceId)).toEqual(['node/1','way/1']);expect(rows[1]).toMatchObject({name:'<img>',approximate:true})
 })
 it('explicit GET only, memory cache and limit, no network on invalid bounds',async()=>{
  const request=vi.fn<typeof fetch>(async()=>new Response(JSON.stringify({elements})));let now=Date.parse(time)
  const provider=new OverpassProvider(request,()=>now)
  await expect(provider.search({south:0,west:0,north:2,east:2})).rejects.toThrow();expect(request).not.toHaveBeenCalled()
  expect(await provider.search(bounds)).toHaveLength(2);expect(request).toHaveBeenCalledTimes(1)
  const [url,opts]=request.mock.calls[0]!;expect(new URL(String(url)).searchParams.get('data')).toContain('out center 80')
  expect(opts).toMatchObject({credentials:'omit',redirect:'error'})
  await provider.search(bounds);expect(request).toHaveBeenCalledTimes(1)
  await expect(provider.search({...bounds,east:60.608})).rejects.toThrow(/15 секунд/)
  now+=15000;await provider.search({...bounds,east:60.608});expect(request).toHaveBeenCalledTimes(2)
 })
})
it('falls back once on availability failure, never on rate limit or cancellation',async()=>{
 const request=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(new Response(JSON.stringify({elements})))
 expect(await new OverpassProvider(request).search(bounds)).toHaveLength(2)
 expect(request.mock.calls.map(c=>new URL(String(c[0])).hostname)).toEqual(['overpass.private.coffee','overpass-api.de'])
 const limited=vi.fn<typeof fetch>().mockResolvedValue(new Response('',{status:429}))
 await expect(new OverpassProvider(limited).search(bounds)).rejects.toThrow(/ограничил/)
 expect(limited).toHaveBeenCalledTimes(1)
 const canceled=new AbortController();canceled.abort()
 await expect(new OverpassProvider(limited).search(bounds,canceled.signal)).rejects.toThrow()
 expect(limited).toHaveBeenCalledTimes(1)
})
