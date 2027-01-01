import type {Payload} from '../domain/notifications'
import type {BuiltInLocale} from './locale'
import {createTranslator,formatNumber} from './translate'

/** Read-only presentation from stable payload. Historical stored title/body
 * remain unchanged for backup integrity and delivery audit. */
export function localizedNotificationText(payload:Payload,locale:BuiltInLocale,compact=false){
  const t=createTranslator(locale)
  const title=t(`notifications.title.${payload.type}`)
  if(payload.type==='backup_reminder')return {title,body:t('notifications.backupBody')}
  if(payload.type==='calorie_deficit'){
    const amount=(payload.estimated?'≈ ':'')+formatNumber(locale,payload.deficitKcal,{maximumFractionDigits:1,useGrouping:false})
    const ratio=formatNumber(locale,payload.deficitRatio*100,{maximumFractionDigits:1,useGrouping:false})
    return {title,body:t(payload.events===0?'notifications.deficitEmpty':'notifications.deficit',{amount,ratio})}
  }
  const names=[...new Set(payload.items.map(item=>item.name))]
  let visible=names
  if(compact){
    visible=[]
    for(const name of names){if(visible.length>=5||[...visible,name].join(', ').length>110){if(!visible.length)visible.push(name.slice(0,105)+'…');break}visible.push(name)}
  }
  let body=visible.join(', ')
  if(visible.length<names.length){
    body=visible.length?t('notifications.more',{names:body,count:names.length-visible.length}):t('notifications.moreOnly',{count:names.length-visible.length})
  }
  if(payload.type==='expiring_today')body=t('notifications.expiryNames',{names:body})
  return {title,body}
}
