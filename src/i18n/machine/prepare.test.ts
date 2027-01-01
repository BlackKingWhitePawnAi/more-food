import {describe,expect,it,vi} from 'vitest'
import {prepareVerifiedDictionary,type VerifiedPack} from './prepare'
const pack:VerifiedPack={locale:'de',modelVersion:'synthetic',tokenizerVersion:'synthetic',assetDigest:'a'.repeat(64),verified:true}
const cache=()=>{const rows=new Map<string,string>();return {rows,get:async(key:string)=>rows.get(key),put:async(key:string,value:string)=>{rows.set(key,value)}}}
const engine=()=>({translate:vi.fn(async(source:string)=>source)})
describe('local machine dictionary preparation contract (synthetic engine only)',()=>{
 it('refuses built-in English and Russian before loading or calling any engine',async()=>{
  const model=engine(),storage=cache(),signal=new AbortController().signal
  for(const locale of ['en','en-US','ru-RU'])await expect(prepareVerifiedDictionary({...pack,locale},model,storage,signal)).rejects.toThrow(/Built-in/)
  expect(model.translate).not.toHaveBeenCalled();expect(storage.rows.size).toBe(0)
 })
 it('reuses validated cached strings, never guesses plural morphology, rekeys model revisions',async()=>{
  const model=engine(),storage=cache(),signal=new AbortController().signal,progress:number[]=[]
  const first=await prepareVerifiedDictionary(pack,model,storage,signal,n=>progress.push(n))
  const count=model.translate.mock.calls.length
  expect(count).toBeGreaterThan(100);expect(first['diagnostics.lastCount']).toBeUndefined()
  expect(first['settings.version']).toBe('Version {version}')
  expect(progress[0]).toBe(0)
  expect(await prepareVerifiedDictionary(pack,model,storage,signal)).toEqual(first)
  expect(model.translate.mock.calls.length).toBe(count)
  await prepareVerifiedDictionary({...pack,modelVersion:'next'},model,storage,signal)
  expect(model.translate.mock.calls.length).toBeGreaterThan(count)
 })
 it('cancels before applying or caching late engine output',async()=>{
  const controller=new AbortController(),storage=cache()
  const model={translate:vi.fn(async(source:string)=>{controller.abort();return source})}
  await expect(prepareVerifiedDictionary(pack,model,storage,controller.signal)).rejects.toBeDefined()
  expect(model.translate).toHaveBeenCalledTimes(1)
  expect(storage.rows.size).toBe(0)
 })
})
