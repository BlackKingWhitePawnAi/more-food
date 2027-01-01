import {expect,it} from 'vitest'
import {localizedNotificationText} from './notificationText'
it('uses stable facts with original names and no historical mutation',()=>{
 const payload={type:'expiring_today' as const,items:[{kind:'stock' as const,id:'a',name:'Мой товар',quantity:1000,unit:'g' as const}]}
 const before=structuredClone(payload)
 expect(localizedNotificationText(payload,'en')).toEqual({title:'Expiry approaching',body:'Expiry date for: Мой товар'})
 expect(localizedNotificationText(payload,'ru')).toEqual({title:'Истекает срок годности',body:'Истекает срок годности у: Мой товар'})
 expect(payload).toEqual(before)
})
