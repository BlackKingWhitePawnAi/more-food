import type {BuiltInLocale} from './locale'
import {createTranslator,translatorLocale} from './translate'
import type {MessageKey,MessageParams,Translate,TranslationArgs} from './types'

/** Translation identity survives asynchronous operations and language changes.
 * Raw text is reserved for original data and unmigrated legacy error payloads. */
export type LocalizedValue={readonly kind:'localized';readonly en:string;readonly ru:string}
export type MessageParameter=string|number|MessageDescriptor|LocalizedValue
export type MessageDescriptor={readonly key:MessageKey;readonly args?:readonly [Readonly<Record<string,MessageParameter>>]}
export type MessageInput=string|MessageDescriptor
export function message<K extends MessageKey>(key:K,...args:TranslationArgs<K>):MessageDescriptor{
  const params=args[0] as Readonly<Record<string,string|number>>|undefined
  return params===undefined?{key}:{key,args:[{...params}]}
}
/** Compose typed nested messages without capturing a rendered locale. Numeric
 * plural counts remain numeric; original user text remains a literal string. */
export function messageWith<K extends MessageKey>(key:K,params:{[P in keyof MessageParams<K>]:P extends 'count'?number:MessageParameter}):MessageDescriptor{
  return {key,args:[{...params} as Readonly<Record<string,MessageParameter>>]}
}
/** Snapshot only the presentation of an immutable formatted value in the two
 * bundled locales. Never retain a callback, query mutable data or translate
 * user-provided text. Both values participate in locale-independent identity. */
export function localizedValue(render:(t:Translate,locale:BuiltInLocale)=>string):LocalizedValue{
  return {kind:'localized',en:render(createTranslator('en'),'en'),ru:render(createTranslator('ru'),'ru')}
}
function renderParameter(t:Translate,value:MessageParameter):string|number{
  if(typeof value!=='object')return value
  return 'kind' in value?value[translatorLocale(t)]:renderMessage(t,value)
}
export function renderMessage(t:Translate,input:MessageInput):string{
  if(typeof input==='string')return input
  // Factories validate the key and parameters together when created.
  const render=t as (key:MessageKey,...args:Readonly<Record<string,string|number>>[])=>string
  const params=input.args?.[0]
  return params?render(input.key,Object.fromEntries(Object.entries(params).map(([name,value])=>[name,renderParameter(t,value)]))):render(input.key)
}
function parameterIdentity(value:MessageParameter):unknown{
  if(typeof value!=='object')return value
  return 'kind' in value?['localized',value.en,value.ru]:descriptorIdentity(value)
}
function descriptorIdentity(input:MessageDescriptor):unknown{
  return ['key',input.key,Object.entries(input.args?.[0]??{}).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,value])=>[name,parameterIdentity(value)])]
}
/** Locale-independent identity for queue deduplication. */
export function messageIdentity(input:MessageInput):string{
  return JSON.stringify(typeof input==='string'?['raw',input]:descriptorIdentity(input))
}
