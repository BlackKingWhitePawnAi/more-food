import {canonicalLocale,type BuiltInLocale} from '../locale'
import {en} from '../en'
import type {MessageKey,MessageValue} from '../types'
import type {DictionaryOutput,VerifiedPack} from './prepare'
import {protectMessage,restoreMessage} from './protection'

export type MachineLocaleStatus='builtin'|'unsupported'|'preparing'|'incomplete'|'ready'|'failed'|'cancelled'
export interface MachineLocaleState {
 selected:string
 displayLocale:string
 status:MachineLocaleStatus
 completed:number
 total:number
 dictionary?:DictionaryOutput
}
export type PreparePack=(pack:VerifiedPack,signal:AbortSignal,progress:(done:number,total:number)=>void)=>Promise<DictionaryOutput>
const language=(tag:unknown)=>canonicalLocale(tag)?.split('-')[0]
/** Current production registry is deliberately empty. Model metadata or a
 * technically successful experiment is not proof of a language's quality. */
export const verifiedUiPacks:ReadonlyMap<string,VerifiedPack>=new Map()

const parameterSignature=(text:string)=>[...text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(m=>m[1]).sort().join('|')
function matchesForm(value:unknown,source:string):value is string{
 return typeof value==='string'&&value.trim().length>0&&parameterSignature(value)===parameterSignature(source)
}
function validEntry(source:MessageValue,target:unknown,locale:string):boolean{
 if(typeof source==='string')return matchesForm(target,source)
 if(typeof target!=='object'||target===null||!('kind' in target)||target.kind!=='plural')return false
 const forms=target as Partial<Record<Intl.LDMLPluralRule,unknown>>&{kind:unknown}
 try{return new Intl.PluralRules(locale).resolvedOptions().pluralCategories.every(category=>matchesForm(forms[category],source.other))}
 catch{return false}
}

/** Own cancellation/generation outside React rendering. This coordinator
 * never calls a backend for bundled en/ru or an unverified locale, and never
 * allows an old asynchronous result to switch the selected language. */
export class MachineLocaleCoordinator {
 private generation=0
 private controller?:AbortController
 private state:MachineLocaleState={selected:'en',displayLocale:'en',status:'builtin',completed:0,total:0}
 constructor(private readonly prepare:PreparePack,private readonly publish:(state:MachineLocaleState)=>void,
   private readonly registry:ReadonlyMap<string,VerifiedPack>=verifiedUiPacks){}
 get snapshot():MachineLocaleState{return this.state}
 private update(state:MachineLocaleState){this.state=state;this.publish(state)}
 private invalidate(){this.generation++;this.controller?.abort();this.controller=undefined;return this.generation}
 async select(tag:string):Promise<MachineLocaleState>{
  const sequence=this.invalidate(),selected=language(tag)??'en'
  const builtin=selected==='en'||selected==='ru'
  const initial={selected,displayLocale:(builtin?selected:'en') as BuiltInLocale,completed:0,total:0}
  if(builtin){this.update({...initial,status:'builtin'});return this.state}
  const pack=this.registry.get(selected)
  if(!pack?.verified||language(pack.locale)!==selected){this.update({...initial,status:'unsupported'});return this.state}
  const controller=new AbortController();this.controller=controller
  this.update({...initial,status:'preparing'})
  const current=()=>sequence===this.generation&&!controller.signal.aborted
  try{
   const dictionary=await this.prepare(pack,controller.signal,(done,total)=>{
    if(current())this.update({...initial,status:'preparing',completed:Math.max(0,Math.min(done,total)),total:Math.max(0,total)})
   })
   if(current()){
    const keys=Object.keys(en) as MessageKey[]
    const completed=keys.reduce((count,key)=>count+(validEntry(en[key],dictionary[key],selected)?1:0),0)
    // No target advertised as ready if source protection or target plural
    // morphology leaves any key missing. This gate is independent of runtime
    // transport success; the release registry also requires fluent review.
    if(completed!==keys.length||Object.keys(dictionary).length!==keys.length)this.update({...initial,status:'incomplete',completed,total:keys.length})
    else this.update({selected,displayLocale:selected,status:'ready',completed,total:keys.length,dictionary})
   }
  }catch{
   if(current())this.update({...initial,status:'failed'})
  }finally{if(current())this.controller=undefined}
  return this.state
 }
 cancel(){
  if(this.state.status!=='preparing')return
  const {selected}=this.state
  this.invalidate();this.update({selected,displayLocale:'en',status:'cancelled',completed:0,total:0})
 }
 dispose(){this.invalidate()}
}

/** Free-text translation is NOT UI dictionary translation. Keep the original
 * exactly as supplied; if its language is unknown do not guess from location
 * or the selected app language. A verified explicit source→target pair and an
 * intentional user action are mandatory. The returned display text is never
 * written back to an ingredient, product, recipe, receipt, OCR or backup. */
export type OriginalText={readonly text:string;readonly sourceLocale?:string;readonly origin:'user'|'import'|'ocr'|'starter'}
export type LocalTextPair={source:string;target:string;verified:true;translate:(text:string,signal:AbortSignal)=>Promise<string>}
export type FreeTextResult={original:OriginalText;display:string;status:'original'|'translated'|'unsupported'|'invalid'|'failed'|'cancelled'}
export async function translateOriginalText(original:OriginalText,targetLocale:string,pair:LocalTextPair|undefined,signal:AbortSignal):Promise<FreeTextResult>{
 const source=language(original.sourceLocale),target=language(targetLocale)
 const fallback=(status:FreeTextResult['status']):FreeTextResult=>({original,display:original.text,status})
 if(signal.aborted)return fallback('cancelled')
 if(!source||!target||!pair?.verified||language(pair.source)!==source||language(pair.target)!==target)return fallback('unsupported')
 if(source===target)return fallback('original')
 // This adapter is deliberately bounded even when a backend allows longer
 // requests. The original is retained regardless of the translation result.
 if(!original.text.trim()||new TextEncoder().encode(original.text).length>16000)return fallback('invalid')
 try{
  const protectedText=protectMessage(original.text)
  const translated=await pair.translate(protectedText.input,signal)
  if(signal.aborted)return fallback('cancelled')
  const restored=restoreMessage(protectedText,translated)
  return restored===undefined?fallback('invalid'):{original,display:restored,status:'translated'}
 }catch{return fallback(signal.aborted?'cancelled':'failed')}
}
