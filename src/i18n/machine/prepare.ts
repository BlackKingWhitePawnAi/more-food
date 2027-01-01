import {protectMessage,restoreMessage,protectionRevision} from './protection'
import {en} from '../en'
import type {MessageKey,MessageValue} from '../types'

/** A pack is not a supported language merely because metadata exists. Only
 * measured, licensed, verified manifests may populate a future registry. */
export type VerifiedPack={locale:string;modelVersion:string;tokenizerVersion:string;assetDigest:string;verified:true}
export type DictionaryOutput=Partial<Record<MessageKey,MessageValue>>
export type TranslationEngine={
 translate:(source:string,pack:VerifiedPack,signal:AbortSignal)=>Promise<string>
}
export type TranslationCache={
 get:(key:string)=>Promise<string|undefined>
 put:(key:string,value:string)=>Promise<void>
}
function abort(signal:AbortSignal){if(signal.aborted)throw signal.reason??new DOMException('Aborted','AbortError')}
async function digest(source:string){
  const bytes=new TextEncoder().encode(source)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),value=>value.toString(16).padStart(2,'0')).join('')
}
/** One inflight request at a time, translating only built-in English strings.
 * The caller owns the generation token and atomically applies the returned
 * bundle only if the target locale is still selected. Invalid entries fall
 * back to English, not a previous partial target dictionary. */
export async function prepareVerifiedDictionary(pack:VerifiedPack,engine:TranslationEngine,cache:TranslationCache,signal:AbortSignal,onProgress?:(done:number,total:number)=>void):Promise<DictionaryOutput>{
  const canonical=new Intl.Locale(pack.locale).language
  if(canonical==='en'||canonical==='ru'||!pack.verified)throw new Error('Built-in or unverified locale')
  if(!/^[a-f0-9]{64}$/u.test(pack.assetDigest)||!pack.modelVersion||!pack.tokenizerVersion)throw new Error('Invalid pack')
  const output:DictionaryOutput={}
  const entries=Object.entries(en) as [MessageKey,MessageValue][]
  let done=0
  onProgress?.(done,entries.length)
  async function translate(source:string):Promise<string|undefined>{
    abort(signal)
    const protectedMessage=protectMessage(source)
    const hash=await digest(protectionRevision+'\u0000'+source);abort(signal)
    const key=JSON.stringify([pack.locale,pack.modelVersion,pack.tokenizerVersion,pack.assetDigest,hash])
    // Cache stores only validated transport output, which is validated again
    // on read. A corrupted entry must not become trusted presentation.
    const cached=await cache.get(key).catch(()=>undefined);abort(signal)
    const reusable=cached===undefined?undefined:restoreMessage(protectedMessage,cached)
    if(reusable!==undefined)return reusable
    const result=await engine.translate(protectedMessage.input,pack,signal);abort(signal)
    const restored=restoreMessage(protectedMessage,result)
    if(restored!==undefined)await cache.put(key,result).catch(()=>undefined)
    abort(signal)
    return restored
  }
  for(const [key,message] of entries){
    abort(signal)
    if(typeof message==='string'){
      const result=await translate(message)
      if(result!==undefined)output[key]=result
    }else{
      // Target plural morphology cannot be produced merely by translating
      // English one/other forms, so leave such entries as known English
      // fallback until a target-specific grammar contract is verified.
      // Never advertise that target as complete.
    }
    onProgress?.(++done,entries.length)
  }
  abort(signal)
  return output
}
