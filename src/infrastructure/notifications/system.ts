import {localizedNotificationText} from '../../i18n/notificationText'
import {beginDiagnostic} from '../diagnostics/journal'
import {notificationRoute,type NotificationRecord} from '../../domain/notifications'
export function systemPermission():NotificationPermission|'unsupported'{
 return typeof Notification==='undefined'?'unsupported':Notification.permission
}
export async function requestSystemPermission():Promise<NotificationPermission|'unsupported'>{
 const finish=beginDiagnostic('settings','requestNotifications')
 if(typeof Notification==='undefined'||typeof Notification.requestPermission!=='function'){finish('error','unavailable');return 'unsupported'}
 try{const result=await Notification.requestPermission();finish(result==='granted'?'success':result==='default'?'cancelled':'error',result==='denied'?'permission_denied':undefined);return result}catch{finish('error','unavailable');return 'unsupported'}
}
type WorkerIdentity=Pick<ServiceWorker,'scriptURL'|'state'>
type RegistrationIdentity={scope:string;active:WorkerIdentity|null}
export function expectedNotificationWorker(baseURI:string):{scope:string;script:string}{
 return {scope:new URL('./',baseURI).href,script:new URL('sw.js',baseURI).href}
}
export function matchesNotificationWorker(registration:RegistrationIdentity|undefined,controller:WorkerIdentity|null,baseURI:string):boolean{
 try{
  const expected=expectedNotificationWorker(baseURI)
  return registration?.scope===expected.scope&&registration.active?.scriptURL===expected.script&&registration.active.state==='activated'&&
   controller?.scriptURL===expected.script&&controller.state==='activated'
 }catch{return false}
}
/** A root service worker can control a project subpath. Only this PWA's
 * exact scoped active worker/controller is authorized for reminders. */
export async function verifiedNotificationRegistration(container:ServiceWorkerContainer,baseURI:string):Promise<ServiceWorkerRegistration|undefined>{
 try{
  const expected=expectedNotificationWorker(baseURI)
  const registration=await container.getRegistration(expected.scope)
  return matchesNotificationWorker(registration,container.controller,baseURI)?registration:undefined
 }catch{return undefined}
}
export async function activeNotificationRegistration():Promise<ServiceWorkerRegistration|undefined>{
 if(systemPermission()!=='granted'||!('serviceWorker' in navigator))return
 const registration=await verifiedNotificationRegistration(navigator.serviceWorker,document.baseURI)
 return registration&&typeof registration.showNotification==='function'?registration:undefined
}
export async function trustedNotificationMessage(source:MessageEventSource|null,container:ServiceWorkerContainer,baseURI:string):Promise<boolean>{
 if(!source||source!==container.controller)return false
 const registration=await verifiedNotificationRegistration(container,baseURI)
 return Boolean(registration&&source===container.controller)
}
export async function showLocalNotification(registration:ServiceWorkerRegistration,row:NotificationRecord):Promise<void>{
 if(!matchesNotificationWorker(registration,navigator.serviceWorker.controller,document.baseURI))throw Error('Notification worker unavailable')
 const {title,body}=localizedNotificationText(row.payload,document.documentElement?.lang==='en'?'en':'ru',true)
 await registration.showNotification(title,{body,tag:'more-food:'+row.dedupeKey,data:notificationRoute(row)})
}
