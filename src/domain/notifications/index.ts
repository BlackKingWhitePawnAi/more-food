import {DomainValidationError} from '../validationError'
import {addDays,isLocalDate} from '../forecast'
import type {BaseUnit} from '../quantities'

export type NotificationValidationReason='backupScheduleInvalid'|'timeFormat'|'settingsInvalid'|'timeOrder'
export class NotificationValidationError extends DomainValidationError {
 constructor(public readonly reason:NotificationValidationReason, legacyMessage:string){super(legacyMessage)}
}

export const NOTIFICATION_TYPES=['shopping_needed','expiring_today','calorie_deficit'] as const
export type NotificationRuleType=typeof NOTIFICATION_TYPES[number]
export type NotificationType=NotificationRuleType|'backup_reminder'
export interface BackupSchedule{enabled:boolean;days:number;time:string;nextDate:string|null;lastExportAt?:string}
export const defaultBackupSchedule=():BackupSchedule=>({enabled:false,days:7,time:'09:00',nextDate:null})
export function validateBackupSchedule(s:BackupSchedule):BackupSchedule{
 if(!s||typeof s!=='object'||Object.keys(s).some(k=>!['enabled','days','time','nextDate','lastExportAt'].includes(k))||typeof s.enabled!=='boolean'||!Number.isInteger(s.days)||s.days<1||s.days>365||typeof s.time!=='string'||s.enabled!==(s.nextDate!==null)||s.nextDate!==null&&!isLocalDate(s.nextDate)||s.lastExportAt!==undefined&&(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s.lastExportAt)||!Number.isFinite(Date.parse(s.lastExportAt))||new Date(s.lastExportAt).toISOString()!==s.lastExportAt))throw new NotificationValidationError('backupScheduleInvalid','Некорректное расписание резервных копий.')
 timeMinute(s.time);return structuredClone(s)
}
export function nextBackupDate(date:string,days:number){return addDays(date,days)}
export function backupAfterExport(schedule:BackupSchedule,at:string):BackupSchedule{
 const clock=localNotificationClock(new Date(at),true)
 return validateBackupSchedule({...schedule,lastExportAt:at,nextDate:schedule.enabled?nextBackupDate(clock.localDate,schedule.days):null})
}
export function backupDue(s:BackupSchedule,clock:NotificationClock){return s.enabled&&s.nextDate!==null&&(clock.localDate>s.nextDate||clock.localDate===s.nextDate&&clock.minute>=timeMinute(s.time))}
export interface NotificationSettings{
 id:'notifications';enabled:boolean;systemEnabled:boolean
 perType:Record<NotificationRuleType,{enabled:boolean;time:string}>;backupSchedule?:BackupSchedule
}
export const defaultNotificationSettings=():NotificationSettings=>({id:'notifications',enabled:true,systemEnabled:false,perType:{
 shopping_needed:{enabled:true,time:'09:00'},expiring_today:{enabled:true,time:'13:00'},calorie_deficit:{enabled:true,time:'19:00'},
}})
export type DeliveryStatus='not_requested'|'pending'|'shown'|'failed'|'skipped'|'uncertain'
export type ShoppingNeed={kind:'product'|'ingredient';id:string;name:string;quantity:number;unit:BaseUnit}
export type ExpiringNeed={kind:'stock'|'batch';id:string;name:string;quantity:number;unit:BaseUnit|'portion'}
export type Payload=
 |{type:'backup_reminder';first:boolean}
 |{type:'shopping_needed';items:ShoppingNeed[]}
 |{type:'expiring_today';items:ExpiringNeed[]}
 |{type:'calorie_deficit';targetKcal:number;consumedKcal:number;deficitKcal:number;deficitRatio:number;estimated:boolean;events:number}
export interface NotificationRecord{
 id:string;dedupeKey:string;type:NotificationType;localDate:string;createdAt:string
 title:string;body:string;payload:Payload;readAt?:string;deliveryStatus:DeliveryStatus
}
export interface NotificationClock{localDate:string;minute:number;now:string;active:boolean}
export interface NotificationSnapshot{
 shopping?:ShoppingNeed[];expiring?:ExpiringNeed[]
 calories?:{targetKcal:number;consumedKcal:number;complete:boolean;estimated:boolean;events:number}
}
export function localNotificationClock(now:Date,active:boolean):NotificationClock{
 return {localDate:`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`,minute:now.getHours()*60+now.getMinutes(),now:now.toISOString(),active}
}
export function timeMinute(value:string):number{
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw new NotificationValidationError('timeFormat','Укажите время в формате ЧЧ:ММ.')
 const [h,m]=value.split(':').map(Number);return h!*60+m!
}
export function validateNotificationSettings(value:NotificationSettings):NotificationSettings{
 if(!value||value.id!=='notifications'||typeof value.enabled!=='boolean'||typeof value.systemEnabled!=='boolean'||!value.perType)throw new NotificationValidationError('settingsInvalid','Некорректные настройки уведомлений.')
 const times=NOTIFICATION_TYPES.map(type=>{
  const rule=value.perType[type]
  if(!rule||typeof rule.enabled!=='boolean'||typeof rule.time!=='string')throw new NotificationValidationError('settingsInvalid','Некорректные настройки уведомлений.')
  return timeMinute(rule.time)
 })
 if(times.some((n,i)=>i>0&&n<=times[i-1]!))throw new NotificationValidationError('timeOrder','Укажите время по порядку: покупки, сроки, калории.')
 if(value.backupSchedule!==undefined)validateBackupSchedule(value.backupSchedule)
 return structuredClone(value)
}
export function notificationKey(type:NotificationType,date:string){return type+':'+date}
export function windowFor(settings:NotificationSettings,type:NotificationRuleType){
 const index=NOTIFICATION_TYPES.indexOf(type),start=timeMinute(settings.perType[type].time)
 const next=NOTIFICATION_TYPES[index+1]
 return {start,end:next?timeMinute(settings.perType[next].time):1440}
}
const format=(value:number)=>value.toFixed(1).replace(/\.0$/,'').replace('.',',')
const titles:Record<NotificationType,string>={shopping_needed:'Купить сегодня',expiring_today:'Истекает срок годности',calorie_deficit:'План калорий не выполнен',backup_reminder:'Создайте резервную копию'}
function uniqueNames(items:readonly {name:string}[]){return [...new Set(items.map(i=>i.name))]}
export function notificationText(payload:Payload,compact=false){
 let body:string
 if(payload.type==='backup_reminder')body='Скачайте копию в настройках, чтобы сохранить свои данные.'
 else if(payload.type==='calorie_deficit'){
  body=(payload.events===0?'Записано 0 ккал. ':'')+'До цели осталось '+(payload.estimated?'≈ ':'')+format(payload.deficitKcal)+' ккал ('+format(payload.deficitRatio*100)+'%).'
 }else{
  const names=uniqueNames(payload.items)
  let visible=names
  if(compact){
   visible=[]
   for(const name of names){if(visible.length>=5||[...visible,name].join(', ').length>110){if(!visible.length)visible.push(name.slice(0,105)+'…');break}visible.push(name)}
  }
  const prefix=payload.type==='expiring_today'?'Истекает срок годности у: ':''
  body=prefix+visible.join(', ')+(visible.length<names.length?(visible.length?' … и ещё ':'Ещё ')+(names.length-visible.length):'')
 }
 return {title:titles[payload.type],body}
}
/** Compare the shortest decimal representations of stored finite numbers
 * exactly (not rounded display text). Multiplication/subtraction in binary
 * floating point can otherwise exclude decimal values at precisely 30%. */
function decimalParts(value:number):{digits:bigint;power:number}{
 const [mantissa,exponent='0']=value.toString().toLowerCase().split('e')
 const [whole,fraction='']=mantissa!.split('.')
 return {digits:BigInt(whole!+fraction),power:Number(exponent)-fraction.length}
}
export function calorieDeficitEligible(target:number,consumed:number):boolean{
 if(!Number.isFinite(target)||target<=0||target>Number.MAX_SAFE_INTEGER||!Number.isFinite(consumed)||consumed<0||consumed>Number.MAX_SAFE_INTEGER)return false
 const t=decimalParts(target),c=decimalParts(consumed),power=Math.min(t.power,c.power)
 return 10n*c.digits*10n**BigInt(c.power-power)<=7n*t.digits*10n**BigInt(t.power-power)
}
function candidate(type:NotificationRuleType,snapshot:NotificationSnapshot):Payload|undefined{
 if(type==='shopping_needed')return snapshot.shopping?.length?{type,items:snapshot.shopping}:undefined
 if(type==='expiring_today')return snapshot.expiring?.length?{type,items:snapshot.expiring}:undefined
 const c=snapshot.calories
 if(!c||!c.complete||!calorieDeficitEligible(c.targetKcal,c.consumedKcal))return
 const deficitKcal=Math.max(0,c.targetKcal-c.consumedKcal)
 return {type,targetKcal:c.targetKcal,consumedKcal:c.consumedKcal,deficitKcal,deficitRatio:deficitKcal/c.targetKcal,estimated:c.estimated,events:c.events}
}
export function evaluateNotifications(clock:NotificationClock,settings:NotificationSettings,snapshot:NotificationSnapshot,systemAvailable:boolean):NotificationRecord[]{
 if(!clock.active||!isLocalDate(clock.localDate)||!Number.isInteger(clock.minute)||clock.minute<0||clock.minute>=1440)return []
 if(!settings.enabled)return []
 validateNotificationSettings(settings)
 return NOTIFICATION_TYPES.flatMap(type=>{
  if(!settings.perType[type].enabled)return []
  const {start,end}=windowFor(settings,type)
  if(clock.minute<start)return []
  const payload=candidate(type,snapshot)
  if(!payload)return []
  const id=notificationKey(type,clock.localDate)
  const deliveryStatus=clock.minute>=end?'skipped':settings.systemEnabled&&systemAvailable?'pending':'not_requested'
  return [{id,dedupeKey:id,type,localDate:clock.localDate,createdAt:clock.now,...notificationText(payload),payload,deliveryStatus}]
 })
}
export const FIRST_BACKUP_ID='backup_reminder:first'
export function backupReminder(clock:NotificationClock,first:boolean,system:boolean):NotificationRecord{
 const payload={type:'backup_reminder',first} as const,id=first?FIRST_BACKUP_ID:notificationKey(payload.type,clock.localDate)
 return {id,dedupeKey:id,type:payload.type,localDate:clock.localDate,createdAt:clock.now,...notificationText(payload),payload,deliveryStatus:system?'pending':'not_requested'}
}
export interface NotificationRoute{type:NotificationType;date:string;id:string}
export function notificationRoute(row:NotificationRecord):NotificationRoute{return {type:row.type,date:row.localDate,id:row.id}}
export function validNotificationRoute(value:unknown):value is NotificationRoute{
 if(!value||typeof value!=='object')return false
 const r=value as NotificationRoute
 return (r.type==='backup_reminder'||NOTIFICATION_TYPES.includes(r.type as NotificationRuleType))&&typeof r.date==='string'&&isLocalDate(r.date)&&(r.id===notificationKey(r.type,r.date)||r.type==='backup_reminder'&&r.id===FIRST_BACKUP_ID)
}
