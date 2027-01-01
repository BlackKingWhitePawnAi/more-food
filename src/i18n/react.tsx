import {refreshNativeValidationLanguage} from '../ui/formValidation'
import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useState,type ReactNode} from 'react'
import {applyLocale, browserLanguages, defaultLocalePreference, i18nPreviewEnabled, localeStorageKey, parseLocalePreference,readLocalePreference,resolveLocale,saveLocalePreference,type BuiltInLocale,type LocalePreference} from './locale'
import {createTranslator} from './translate'
import type {Translate} from './types'

type LocaleContextValue={locale:BuiltInLocale;preference:LocalePreference;t:Translate;changePreference:(preference:LocalePreference)=>boolean}
const LocaleContext=createContext<LocaleContextValue>({locale:'ru',preference:defaultLocalePreference,t:createTranslator('ru'),changePreference:()=>false})
/** Provider value changes, not root keys; mounted screens/forms retain identity. */
export function LocaleProvider({children}:{children:ReactNode}){
 const [preference,setPreference]=useState(readLocalePreference)
 const [languages,setLanguages]=useState(browserLanguages)
 const locale=i18nPreviewEnabled?resolveLocale(preference,languages):'ru'
 const t=useMemo(()=>createTranslator(locale),[locale])
 useLayoutEffect(()=>{
  applyLocale(locale);refreshNativeValidationLanguage(locale)
  document.title=t('shell.pageTitle')
  document.querySelector('meta[name=description]')?.setAttribute('content',t('shell.pageDescription'))
 },[locale,t])
 useEffect(()=>{
  const refresh=()=>setLanguages(previous=>{
   const next=browserLanguages();return previous.join('\u0000')===next.join('\u0000')?previous:next
  })
  const sync=(event:StorageEvent)=>{if(event.key!==null&&event.key!==localeStorageKey)return;setPreference(readLocalePreference());refresh()}
  window.addEventListener('languagechange',refresh);window.addEventListener('focus',refresh)
  document.addEventListener('visibilitychange',refresh);window.addEventListener('storage',sync)
  return ()=>{window.removeEventListener('languagechange',refresh);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('storage',sync)}
 },[])
 const changePreference=useCallback((value:LocalePreference)=>{
  const next=parseLocalePreference(value)
  if(!next)return false
  setPreference(next);setLanguages(browserLanguages());return saveLocalePreference(next)
 },[])
 const context=useMemo(()=>({locale,preference,t,changePreference}),[locale,preference,t,changePreference])
 return <LocaleContext.Provider value={context}>{children}</LocaleContext.Provider>
}
export function useLocale(){return useContext(LocaleContext)}
