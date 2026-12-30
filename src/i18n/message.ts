import type {MessageKey,Translate,TranslationArgs} from './types'

/** Translation identity survives asynchronous operations and language changes.
 * Raw text is reserved for original data and unmigrated legacy error payloads. */
export type MessageDescriptor={readonly key:MessageKey;readonly args?:readonly [Readonly<Record<string,string|number>>]}
export type MessageInput=string|MessageDescriptor
export function message<K extends MessageKey>(key:K,...args:TranslationArgs<K>):MessageDescriptor{
  const params=args[0] as Readonly<Record<string,string|number>>|undefined
  return params===undefined?{key}:{key,args:[params]}
}
export function renderMessage(t:Translate,input:MessageInput):string{
  if(typeof input==='string')return input
  // The typed factory validates the key and parameters together when created.
  const render=t as (key:MessageKey,...args:Readonly<Record<string,string|number>>[])=>string
  return render(input.key,...(input.args??[]))
}
