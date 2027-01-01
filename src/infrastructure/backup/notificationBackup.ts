import {NotificationValidationError,NOTIFICATION_TYPES,FIRST_BACKUP_ID,validateBackupSchedule,type BackupSchedule,type NotificationRuleType,notificationKey,notificationText,validateNotificationSettings,calorieDeficitEligible,type NotificationSettings,type NotificationRecord,type Payload,type ShoppingNeed,type ExpiringNeed,type DeliveryStatus,type NotificationType} from '../../domain/notifications'
import {isLocalDate} from '../../domain/forecast'
import {BackupError,asObject,exactKeys,stringField,finiteNumber,rowsField,requireUnique,isoTimestamp} from './format'
export interface NotificationBackupData{notifications:NotificationRecord[];notificationSettings:NotificationSettings[]}
const bool=(value:unknown,path:string)=>{if(typeof value!=='boolean')throw new BackupError(path+': ожидается логическое значение.',{kind:'bool',path});return value}
const number=(value:unknown,path:string)=>{const n=finiteNumber(value,path);if(n<0||n>Number.MAX_SAFE_INTEGER)throw new BackupError(path+': некорректное число.',{kind:'invalidNumber',path});return n}
const integer=(value:unknown,path:string)=>{const n=number(value,path);if(!Number.isSafeInteger(n))throw new BackupError(path+': ожидается целое число.',{kind:'integer',path});return n}
function readSettings(raw:unknown,allowBackup:boolean):NotificationSettings{
 const r=asObject(raw,'notificationSettings');exactKeys(r,['id','enabled','systemEnabled','perType',...(allowBackup?['backupSchedule']:[])],'notificationSettings')
 if(r.id!=='notifications')throw new BackupError('Некорректный ключ настроек уведомлений.',{kind:'notificationSettingsId'})
 const per=asObject(r.perType,'perType');exactKeys(per,NOTIFICATION_TYPES,'perType')
 const perType=Object.fromEntries(NOTIFICATION_TYPES.map(type=>{const rule=asObject(per[type],type);exactKeys(rule,['enabled','time'],type);return [type,{enabled:bool(rule.enabled,type),time:stringField(rule.time,type,true)}]})) as NotificationSettings['perType']
 try{return validateNotificationSettings({id:'notifications',enabled:bool(r.enabled,'enabled'),systemEnabled:bool(r.systemEnabled,'systemEnabled'),perType,...(r.backupSchedule===undefined?{}:{backupSchedule:validateBackupSchedule(r.backupSchedule as BackupSchedule)})})}catch(e){if(e instanceof BackupError)throw e;throw new BackupError(e instanceof Error?e.message:'Некорректные настройки уведомлений.',{kind:e instanceof NotificationValidationError?({backupScheduleInvalid:'notificationBackupScheduleInvalid',timeFormat:'notificationTimeFormat',settingsInvalid:'notificationSettingsInvalid',timeOrder:'notificationTimeOrder'} as const)[e.reason]:'notificationSettingsInvalid'})}
}
function readPayload(raw:unknown,type:NotificationType):Payload{
 const r=asObject(raw,'payload')
 if(r.type!==type)throw new BackupError('Тип уведомления не соответствует данным.',{kind:'notificationTypeData'})
 if(type==='backup_reminder'){exactKeys(r,['type','first'],'payload');return {type,first:bool(r.first,'first')}}
 if(type==='calorie_deficit'){
  exactKeys(r,['type','targetKcal','consumedKcal','deficitKcal','deficitRatio','estimated','events'],'payload')
  const targetKcal=number(r.targetKcal,'targetKcal'),consumedKcal=number(r.consumedKcal,'consumedKcal'),deficitKcal=number(r.deficitKcal,'deficitKcal'),deficitRatio=number(r.deficitRatio,'deficitRatio'),events=integer(r.events,'events'),estimated=bool(r.estimated,'estimated')
  if(targetKcal<=0||deficitKcal!==Math.max(0,targetKcal-consumedKcal)||deficitRatio!==deficitKcal/targetKcal||!calorieDeficitEligible(targetKcal,consumedKcal)||events===0&&(consumedKcal!==0||estimated))throw new BackupError('Некорректное уведомление о калориях.',{kind:'notificationCalories'})
  return {type,targetKcal,consumedKcal,deficitKcal,deficitRatio,events,estimated}
 }
 exactKeys(r,['type','items'],'payload')
 const items=rowsField(r.items,'items').map(raw=>{
  const item=asObject(raw,'item');exactKeys(item,['kind','id','name','quantity','unit'],'item')
  const id=stringField(item.id,'id',true),name=stringField(item.name,'name',true),quantity=integer(item.quantity,'quantity'),kind=item.kind,unit=item.unit
  if(quantity<=0||!['g','ml','pcs','portion'].includes(String(unit)))throw new BackupError('Некорректное количество уведомления.',{kind:'notificationQuantity'})
  if(type==='shopping_needed'&&kind!=='ingredient'&&kind!=='product'||type==='expiring_today'&&kind!=='stock'&&kind!=='batch'||(kind==='batch')!==(unit==='portion'))throw new BackupError('Некорректный тип позиции.',{kind:'notificationItem'})
  return {id,name,quantity,kind,unit} as ShoppingNeed|ExpiringNeed
 })
 if(!items.length)throw new BackupError('Пустое уведомление.',{kind:'notificationEmpty'})
 requireUnique(items,i=>i.kind+':'+i.id,'items')
 return type==='shopping_needed'?{type,items:items as ShoppingNeed[]}:{type,items:items as ExpiringNeed[]}
}
function readRow(raw:unknown,allowBackup:boolean):NotificationRecord{
 const r=asObject(raw,'notification');exactKeys(r,['id','dedupeKey','type','localDate','createdAt','title','body','payload','readAt','deliveryStatus'],'notification')
 const type=r.type as NotificationType,date=stringField(r.localDate,'localDate',true)
 if(!(allowBackup&&type==='backup_reminder')&&!NOTIFICATION_TYPES.includes(type as NotificationRuleType)||!isLocalDate(date))throw new BackupError('Некорректные тип или дата уведомления.',{kind:'notificationTypeDate'})
 const payload=readPayload(r.payload,type)
 const id=payload.type==='backup_reminder'&&payload.first?FIRST_BACKUP_ID:notificationKey(type,date)
 if(r.id!==id||r.dedupeKey!==id)throw new BackupError('Некорректный ключ уведомления.',{kind:'notificationKey'})
 const createdAt=isoTimestamp(r.createdAt,'createdAt'),readAt=r.readAt===undefined?undefined:isoTimestamp(r.readAt,'readAt')
 if(readAt&&readAt<createdAt)throw new BackupError('Некорректное время прочтения.',{kind:'notificationReadDate'})
 const deliveryStatus=r.deliveryStatus as DeliveryStatus
 if(!['not_requested','pending','shown','failed','skipped'].includes(deliveryStatus)&&!(allowBackup&&id===FIRST_BACKUP_ID&&deliveryStatus==='uncertain'))throw new BackupError('Некорректный статус уведомления.',{kind:'notificationStatus'})
 const text=notificationText(payload)
 if(r.title!==text.title||r.body!==text.body)throw new BackupError('Текст уведомления не соответствует данным.',{kind:'notificationText'})
 return {id,dedupeKey:id,type,localDate:date,createdAt,...text,payload,deliveryStatus,...(readAt?{readAt}:{})}
}
export function readNotificationBackup(tables:Record<string,unknown>,allowBackup=false):NotificationBackupData{
 const notifications=rowsField(tables.notifications,'notifications').map(row=>readRow(row,allowBackup)),notificationSettings=rowsField(tables.notificationSettings,'notificationSettings').map(row=>readSettings(row,allowBackup))
 requireUnique(notifications,r=>r.dedupeKey,'notifications');requireUnique(notificationSettings,r=>r.id,'notificationSettings')
 return {notifications,notificationSettings}
}
export function mergeRestoredNotifications(local:NotificationRecord[],incoming:NotificationRecord[]):NotificationRecord[]{
 const recover=(row:NotificationRecord):DeliveryStatus=>row.deliveryStatus==='pending'?(row.id===FIRST_BACKUP_ID?'uncertain':'skipped'):row.deliveryStatus
 const rows=new Map(incoming.map(row=>[row.id,{...row,deliveryStatus:recover(row)}]))
 for(const current of local){
  const other=rows.get(current.id),localStatus=recover(current)
  // A restored confirmed first presentation is evidence, but a restored
  // uncertain attempt must never become a replayable failure.
  const deliveryStatus=current.id===FIRST_BACKUP_ID&&other?.deliveryStatus==='shown'?'shown':current.id===FIRST_BACKUP_ID&&localStatus!=='shown'&&other?.deliveryStatus==='uncertain'?'uncertain':localStatus==='not_requested'&&other?other.deliveryStatus:localStatus
  const readAt=[current.readAt,other?.readAt].filter((t):t is string=>Boolean(t)).sort().at(-1)
  rows.set(current.id,{...current,deliveryStatus,...(readAt?{readAt:readAt<current.createdAt?current.createdAt:readAt}:{})})
 }
 return [...rows.values()]
}
