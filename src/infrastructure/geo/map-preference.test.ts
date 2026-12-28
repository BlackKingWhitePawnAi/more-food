import {afterEach,describe,expect,it,vi} from 'vitest'
import {DEFAULT_MAP_VIEW,MAP_LOCATION_KEY,clearMapPreference,parseMapPreference,readMapPreference,writeMapPreference} from './map-preference'

afterEach(()=>vi.unstubAllGlobals())

describe('device-only map preference',()=>{
 const value={version:1 as const,view:{point:{lat:56.8,lng:60.6},zoom:15},point:{lat:56.84,lng:60.61},city:'Yekaterinburg · RU',tiles:false}
 it('round trips distinct viewport and reference point, city and tile choice',()=>{
  const store=new Map<string,string>()
  vi.stubGlobal('localStorage',{getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v)}})
  expect(readMapPreference()).toBeUndefined()
  writeMapPreference(value);expect(readMapPreference()).toEqual(value)
  writeMapPreference({version:1,view:DEFAULT_MAP_VIEW,tiles:false})
  expect(readMapPreference()).toEqual({version:1,view:DEFAULT_MAP_VIEW,tiles:false})
  expect(store.has(MAP_LOCATION_KEY)).toBe(true)
 })
 it('ignores corrupt JSON, unsupported versions and invalid spatial coordinates',()=>{
  vi.stubGlobal('localStorage',{getItem:()=>'{',setItem:vi.fn()})
  expect(readMapPreference()).toBeUndefined()
  for(const invalid of [null,{...value,version:2},{...value,point:{lat:91,lng:0}},{...value,view:{...value.view,zoom:99}},{...value,view:{point:{lat:'56',lng:60},zoom:15}},{...value,view:{...value.view,zoom:NaN}}])expect(parseMapPreference(invalid)).toBeUndefined()
 })
 it('removes the old position if writes fail and reports when deletion is blocked',()=>{
  let stored:string|null=JSON.stringify(value)
  vi.stubGlobal('localStorage',{getItem:()=>stored,setItem:()=>{throw Error('quota')},removeItem:()=>{stored=null}})
  expect(clearMapPreference(false)).toBe('removed')
  expect(stored).toBeNull()
  stored=JSON.stringify(value)
  vi.stubGlobal('localStorage',{getItem:()=>stored,setItem:()=>{throw Error('quota')},removeItem:()=>{throw Error('blocked')}})
  expect(clearMapPreference(false)).toBe('failed')
  expect(readMapPreference()).toEqual(value)
 })
 it('never blocks map usage when device storage throws',()=>{
  vi.stubGlobal('localStorage',{getItem:()=>{throw Error('blocked')},setItem:()=>{throw Error('blocked')}})
  expect(readMapPreference()).toBeUndefined()
  expect(writeMapPreference(value)).toBe(false)
  expect(clearMapPreference(false)).toBe('failed')
 })
})
