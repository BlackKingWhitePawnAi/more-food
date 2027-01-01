/** Locale identifiers are preference/display metadata, never domain IDs. */
export type BuiltInLocale='en'|'ru'
export type LocalePreference={version:1;mode:'system'}|{version:1;mode:'manual';locale:string}
export const localeStorageKey='more-food:locale:v1'
export const defaultLocalePreference:LocalePreference={version:1,mode:'system'}
export const builtInLocales=['en','ru'] as const
export const languageNames:Record<BuiltInLocale,string>={en:'English',ru:'Русский'}
/** Stage gate: switch on only after the complete screen/content/legal audit. */
export const I18N_RELEASE_READY=false
export const i18nPreviewEnabled=I18N_RELEASE_READY||import.meta.env.VITE_I18N_PREVIEW==='true'

export function canonicalLocale(value:unknown):string|undefined{
 if(typeof value!=='string'||!value||value.length>128)return undefined
 try{return Intl.getCanonicalLocales(value)[0]}catch{return undefined}
}
export function parseLocalePreference(value:unknown):LocalePreference|undefined{
 if(!value||typeof value!=='object'||Array.isArray(value))return undefined
 const row=value as Record<string,unknown>
 if(row.version!==1)return undefined
 const keys=Object.keys(row)
 if(row.mode==='system'&&keys.length===2)return {version:1,mode:'system'}
 if(row.mode==='manual'&&keys.length===3){
  const locale=canonicalLocale(row.locale)
  if(locale){
   const language=locale.split('-')[0]
   return {version:1,mode:'manual',locale:language==='en'||language==='ru'?language:locale}
  }
 }
 return undefined
}
/** Match the first actual supported user preference, not the first unsupported language. */
export function resolveLocale(preference:LocalePreference,system:readonly string[]):BuiltInLocale{
 const candidates=preference.mode==='manual'?[preference.locale]:system
 for(const candidate of candidates){
  const canonical=canonicalLocale(candidate)
  if(!canonical)continue
  const language=canonical.split('-')[0]
  if(language==='ru'||language==='en')return language
 }
 return 'en'
}
export function browserLanguages():readonly string[]{
 if(typeof navigator==='undefined')return []
 const list=Array.isArray(navigator.languages)?navigator.languages:[]
 return [...list,...(typeof navigator.language==='string'?[navigator.language]:[])]
}
type PreferenceStorage=Pick<Storage,'getItem'|'setItem'>
function browserStorage():PreferenceStorage|undefined{try{return typeof localStorage==='undefined'?undefined:localStorage}catch{return undefined}}
export function readLocalePreference(storage=browserStorage()):LocalePreference{
 try{return parseLocalePreference(JSON.parse(storage?.getItem(localeStorageKey)??'null'))??{...defaultLocalePreference}}
 catch{return {...defaultLocalePreference}}
}
export function saveLocalePreference(pref:LocalePreference,storage=browserStorage()):boolean{
 const validated=parseLocalePreference(pref)
 if(!validated||!storage)return false
 try{const value=JSON.stringify(validated);storage.setItem(localeStorageKey,value);return storage.getItem(localeStorageKey)===value}catch{return false}
}
export function localeDirection(locale:string):'ltr'|'rtl'{
 const tag=canonicalLocale(locale)
 if(!tag)return 'ltr'
 let script=tag.split('-').find(part=>/^[A-Z][a-z]{3}$/.test(part))
 try{script=new Intl.Locale(tag).maximize().script??script}catch{/* explicit script fallback for older engines */}
 // Script, not country, determines reading direction. Built-ins are LTR.
 return ['Arab','Hebr','Thaa','Nkoo','Adlm','Rohg','Syrc','Mand','Samr'].includes(script??'')?'rtl':'ltr'
}
export function applyLocale(locale:BuiltInLocale,root:HTMLElement=document.documentElement):void{
 root.lang=locale;root.dir=localeDirection(locale)
}
