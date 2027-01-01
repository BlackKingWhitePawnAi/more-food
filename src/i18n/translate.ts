import {en} from './en'
import {ru} from './ru'
import type {BuiltInLocale} from './locale'
import type {MessageKey,MessageValue,Translate,TranslationArgs} from './types'
export const dictionaries={en,ru} as const
const translatorLocales=new WeakMap<Translate,BuiltInLocale>()
export const translatorLocale=(t:Translate):BuiltInLocale=>translatorLocales.get(t)??'ru'
export function createTranslator(locale:BuiltInLocale):Translate{
 const dictionary:Record<MessageKey,MessageValue>=dictionaries[locale]
 const rules=new Intl.PluralRules(locale),numbers=new Intl.NumberFormat(locale)
 const translate:Translate=function translate<K extends MessageKey>(key:K,...args:TranslationArgs<K>):string{
  const params=(args[0]??{}) as Record<string,string|number>
  // Bundled dictionaries are checked for parity/parameters; no model/network fallback for built-ins.
  const entry=dictionary[key]??en[key]
  const text=typeof entry==='string'?entry:entry[rules.select(Number(params.count))]??entry.other
  return text.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g,(_token,name:string)=>{
   if(!Object.hasOwn(params,name))throw new Error('Missing message parameter: '+key+'.'+name)
   const value=params[name]
   return typeof value==='number'?numbers.format(value):String(value)
  })
 }
 translatorLocales.set(translate,locale)
 return translate
}
export function formatCivilDate(locale:BuiltInLocale,iso:string,options:Intl.DateTimeFormatOptions={}):string{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))throw new RangeError('Expected ISO civil date')
 const date=new Date(iso+'T00:00:00Z')
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==iso)throw new RangeError('Invalid civil date')
 return new Intl.DateTimeFormat(locale,{...options,timeZone:'UTC'}).format(date)
}
export function formatNumber(locale:BuiltInLocale,value:number,options:Intl.NumberFormatOptions={}){
 return new Intl.NumberFormat(locale,options).format(value)
}
