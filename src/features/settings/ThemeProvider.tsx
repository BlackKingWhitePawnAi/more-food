import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useState,type ReactNode} from 'react'
import {applyTheme,defaultTheme,millisecondsToNextMinute,readTheme,resolveTheme,saveTheme,themeStorageKey,type ResolvedTheme,type ThemePreference} from './theme'
const ThemeContext=createContext<{preference:ThemePreference;resolved:ResolvedTheme;change:(p:ThemePreference)=>boolean}>({preference:defaultTheme,resolved:'light',change:()=>false})
export function ThemeProvider({children}:{children:ReactNode}){
 const [preference,setPreference]=useState(readTheme)
 const [now,setNow]=useState(()=>new Date())
 const resolved=resolveTheme(preference,now)
 useLayoutEffect(()=>applyTheme(resolved),[resolved])
 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>|undefined
  const refresh=()=>{if(timer!==undefined)clearTimeout(timer);const date=new Date();setNow(date);if(preference.mode==='schedule')timer=setTimeout(refresh,millisecondsToNextMinute(date))}
  refresh()
  const sync=(event:StorageEvent)=>{if(event.key!==null&&event.key!==themeStorageKey)return;setPreference(readTheme());refresh()}
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);window.addEventListener('storage',sync)
  return()=>{if(timer!==undefined)clearTimeout(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('storage',sync)}
 },[preference.mode])
 const change=useCallback((p:ThemePreference)=>{if(!saveTheme(p))return false;setPreference(p);setNow(new Date());return true},[])
 const value=useMemo(()=>({preference,resolved,change}),[preference,resolved,change])
 return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
export function useTheme(){return useContext(ThemeContext)}
