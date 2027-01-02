import {createTranslator,formatCivilDate} from '../../i18n/translate'
import {renderMessage,type MessageDescriptor} from '../../i18n/message'
import type {BuiltInLocale} from '../../i18n/locale'

export type ShareLotPresentation =
 | {kind:'cooked-date'|'purchased-date';date:string}
 | {kind:'group-batch';title:string;date:string}
 | {kind:'unavailable'}

/** Transient display metadata only. No transfer payload or lot selection uses
 * these labels; the same draft can be resumed in a different language. */
export function shareLotLabel(lot:{label?:string;presentation?:ShareLotPresentation},locale:BuiltInLocale):string{
 const t=createTranslator(locale),p=lot.presentation
 if(!p)return lot.label??''
 if(p.kind==='unavailable')return t('meal.batchUnavailable')
 const date=formatCivilDate(locale,p.date,{weekday:'short',day:'numeric',month:'short'})
 if(p.kind==='group-batch')return t('qr.groupBatchLabel',{name:p.title,date})
 return t(p.kind==='cooked-date'?'meal.batchFrom':'shopping.batchFrom',{date})
}
export function shareTargetTitle(target:{title:string;titleMessage?:MessageDescriptor},locale:BuiltInLocale):string{
 return target.titleMessage?renderMessage(createTranslator(locale),target.titleMessage):target.title
}
export function shareUnitLabel(target:{unitLabel?:string;purchaseMode?:'packaged'|'loose'},locale:BuiltInLocale):string{
 const t=createTranslator(locale)
 return target.purchaseMode?t(target.purchaseMode==='packaged'?'shopping.pack':'common.unit.pcs'):target.unitLabel??''
}
