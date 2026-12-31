import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {applyTheme,defaultTheme,millisecondsToNextMinute,readTheme,resolveTheme,saveTheme,themeStorageKey,type ResolvedTheme,type ThemePreference} from './theme'
const ThemeContext=createContext<{preference:ThemePreference;resolved:ResolvedTheme;change:(p:ThemePreference)=>Promise<boolean>}>({preference:defaultTheme,resolved:'light',change:async()=>false})
export function ThemeProvider({children}:{children:ReactNode}){
 const [preference,setPreference]=useState(readTheme)
 const [now,setNow]=useState(()=>new Date())
 const confirmed=useRef(preference),latest=useRef(0),pending=useRef<{id:number;value:ThemePreference;finish:(saved:boolean)=>void}|null>(null)
 const [revision,setRevision]=useState(0)
 const resolved=resolveTheme(preference,now)
 useLayoutEffect(()=>applyTheme(resolved),[resolved])
 useEffect(()=>{
  let timer:ReturnType<typeof setTimeout>|undefined
  const refresh=()=>{if(timer!==undefined)clearTimeout(timer);const date=new Date();setNow(date);if(preference.mode==='schedule')timer=setTimeout(refresh,millisecondsToNextMinute(date))}
  refresh()
  const sync=(event:StorageEvent)=>{if(pending.current||event.key!==null&&event.key!==themeStorageKey)return;const next=readTheme();confirmed.current=next;setPreference(next);refresh()}
  window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);window.addEventListener('storage',sync)
  return()=>{if(timer!==undefined)clearTimeout(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.removeEventListener('storage',sync)}
 },[preference.mode])
 const change=useCallback((value:ThemePreference)=>new Promise<boolean>(finish=>{
  pending.current?.finish(false)
  const id=++latest.current;pending.current={id,value,finish}
  setPreference(value);setNow(new Date());setRevision(id)
 }),[])
 // The requested theme and its aria state have committed before persistence.
 // No animation delay; only the still-current write may confirm or roll back.
 useEffect(()=>{
  const request=pending.current
  if(!request||request.id!==revision)return
  void Promise.resolve().then(()=>{
   if(pending.current!==request)return
   const saved=saveTheme(request.value)
   if(saved)confirmed.current=request.value
   else setPreference(confirmed.current)
   pending.current=null;request.finish(saved)
  })
 },[revision])
 const value=useMemo(()=>({preference,resolved,change}),[preference,resolved,change])
 return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}
export function useTheme(){return useContext(ThemeContext)}
