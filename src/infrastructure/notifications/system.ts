import {notificationRoute,notificationText,type NotificationRecord} from '../../domain/notifications'
export function systemPermission():NotificationPermission|'unsupported'{
 return typeof Notification==='undefined'?'unsupported':Notification.permission
}
export async function requestSystemPermission():Promise<NotificationPermission|'unsupported'>{
 if(typeof Notification==='undefined'||typeof Notification.requestPermission!=='function')return 'unsupported'
 try{return await Notification.requestPermission()}catch{return 'unsupported'}
}
export async function activeNotificationRegistration():Promise<ServiceWorkerRegistration|undefined>{
 if(systemPermission()!=='granted'||!('serviceWorker' in navigator))return
 try{
  const registration=await navigator.serviceWorker.getRegistration()
  return registration?.active&&typeof registration.showNotification==='function'?registration:undefined
 }catch{return undefined}
}
export async function showLocalNotification(registration:ServiceWorkerRegistration,row:NotificationRecord):Promise<void>{
 const {title,body}=notificationText(row.payload,true)
 await registration.showNotification(title,{body,tag:'more-food:'+row.dedupeKey,data:notificationRoute(row)})
}
