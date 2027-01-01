import {expect,it,vi} from 'vitest'
import {MachineLocaleCoordinator,translateOriginalText,type LocalTextPair} from './orchestration'
import type {DictionaryOutput,VerifiedPack} from './prepare'
import {en} from '../en'

const syntheticTarget=Object.fromEntries(Object.entries(en).map(([key,value])=>[key,typeof value==='string'?value:{...value,few:value.other,many:value.other}])) as DictionaryOutput
const pack:VerifiedPack={locale:'uk',modelVersion:'proof',tokenizerVersion:'proof',assetDigest:'a'.repeat(64),verified:true}
function deferred<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}

it('does not call a model for built-ins or unverified languages and rejects stale progress/results',async()=>{
 const pending=deferred<DictionaryOutput>(),publish=vi.fn(),prepare=vi.fn(async(_pack:VerifiedPack,signal:AbortSignal,progress:(done:number,total:number)=>void)=>{
  expect(signal.aborted).toBe(false)
  progress(1,3)
  const value=await pending.promise
  progress(3,3)
  return value
 })
 const current=new MachineLocaleCoordinator(prepare,publish,new Map([['uk',pack]]))
 await current.select('ru-RU');expect(current.snapshot.displayLocale).toBe('ru')
 await current.select('fr-FR');expect(current.snapshot.status).toBe('unsupported')
 expect(prepare).not.toHaveBeenCalled()
 const old=current.select('uk-UA')
 expect(current.snapshot.status).toBe('preparing')
 await current.select('en-GB')
 pending.resolve(en);await old
 expect(current.snapshot).toMatchObject({selected:'en',displayLocale:'en',status:'builtin'})
 expect(prepare).toHaveBeenCalledTimes(1)
})
it('refuses incomplete target without advertising success, handles cancellation and retries',async()=>{
 const pending=deferred<DictionaryOutput>(),prepare=vi.fn().mockResolvedValueOnce({'nav.recipes':'Рецепти'}).mockImplementationOnce(()=>pending.promise).mockResolvedValueOnce(syntheticTarget)
 const c=new MachineLocaleCoordinator(prepare,()=>undefined,new Map([['uk',pack]]))
 await c.select('uk');expect(c.snapshot).toMatchObject({selected:'uk',displayLocale:'en',status:'incomplete',completed:1})
 const request=c.select('uk');c.cancel();pending.resolve(en);await request
 expect(c.snapshot.status).toBe('cancelled')
 await c.select('uk')
 // Synthetic complete dictionary only tests orchestration, not real quality.
 expect(c.snapshot).toMatchObject({selected:'uk',displayLocale:'uk',status:'ready'})
})
it('keeps original text, explicit source pair and structural markers separate from UI locale',async()=>{
 const original=Object.freeze({text:'Raw milk {count} 450 ml',sourceLocale:'en-US',origin:'user' as const})
 const translate=vi.fn(async (text:string)=>text.replace('Raw milk','Молоко'))
 const pair:LocalTextPair={source:'en',target:'uk',verified:true,translate}
 const result=await translateOriginalText(original,'uk',pair,new AbortController().signal)
 expect(result).toMatchObject({status:'translated',display:'Молоко {count} 450 ml'})
 expect(result.original).toBe(original)
 expect(original.text).toBe('Raw milk {count} 450 ml')
 expect((await translateOriginalText({...original,sourceLocale:undefined},'uk',pair,new AbortController().signal)).status).toBe('unsupported')
 expect((await translateOriginalText({...original,sourceLocale:'ru'},'uk',pair,new AbortController().signal)).status).toBe('unsupported')
 expect(translate).toHaveBeenCalledTimes(1)
 const broken={...pair,translate:async()=>'<script>unsafe</script>'}
 expect((await translateOriginalText(original,'uk',broken,new AbortController().signal)).display).toBe(original.text)
})
