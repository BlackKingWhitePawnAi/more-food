import {chartColors} from '../../design/render-tokens'
export {chartColors} from '../../design/render-tokens'
import {journal} from '../../infrastructure/diagnostics/journal'
export type ThemeMode='light'|'dark'|'schedule'
export type ResolvedTheme='light'|'dark'
export interface ThemePreference{version:1;mode:ThemeMode;start:string;end:string}
export const themeStorageKey='more-food:theme:v1'
export const defaultTheme:ThemePreference={version:1,mode:'schedule',start:'20:00',end:'07:00'}
export function clockMinutes(value:unknown):number|null{
 if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return null
 const [h,m]=value.split(':').map(Number);return h!*60+m!
}
export function parseTheme(value:unknown):ThemePreference{
 if(!value||typeof value!=='object')return {...defaultTheme}
 const p=value as Partial<ThemePreference>
 if(p.version!==1||!['light','dark','schedule'].includes(p.mode??'')||clockMinutes(p.start)===null||clockMinutes(p.end)===null||p.start===p.end)return {...defaultTheme}
 return {version:1,mode:p.mode!,start:p.start!,end:p.end!}
}
export function readTheme():ThemePreference{try{return parseTheme(JSON.parse(localStorage.getItem(themeStorageKey)??'null'))}catch{return {...defaultTheme}}}
export function saveTheme(p:ThemePreference):boolean{let saved=false;try{localStorage.setItem(themeStorageKey,JSON.stringify(p));saved=localStorage.getItem(themeStorageKey)===JSON.stringify(p)}catch{/* inaccessible storage */}journal.record('settings','saveTheme',saved?'success':'error',undefined,saved?undefined:'storage_unavailable');return saved}
export function resolveTheme(p:ThemePreference,now:Date):ResolvedTheme{
 if(p.mode!=='schedule')return p.mode
 const start=clockMinutes(p.start),end=clockMinutes(p.end)
 if(start===null||end===null||start===end)return resolveTheme(defaultTheme,now)
 const minute=now.getHours()*60+now.getMinutes()
 return (start<end?minute>=start&&minute<end:minute>=start||minute<end)?'dark':'light'
}
export function applyTheme(theme:ResolvedTheme){
 document.documentElement.dataset.theme=theme
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',chartColors[theme].surface)
}
export function millisecondsToNextMinute(now:Date){return Math.max(1,60000-now.getSeconds()*1000-now.getMilliseconds())}
