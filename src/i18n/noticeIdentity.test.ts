import {expect,it} from 'vitest'
import {enqueueNotice} from '../ui/notificationQueue'
import {message,renderMessage} from './message'
import {createTranslator} from './translate'
it('deduplicates structured notices by stable keys and parameter values',()=>{
 const first=message('tour.progress',{index:1,count:3})
 const again=message('tour.progress',{count:3,index:1})
 const queue=enqueueNotice([{id:1,message:first,tone:'info'}],{id:2,message:again,tone:'info'})
 expect(queue).toHaveLength(1)
 expect(queue[0]?.id).toBe(1)
 expect(renderMessage(createTranslator('en'),queue[0]!.message)).toBe('Step 1 of 3')
 expect(renderMessage(createTranslator('ru'),queue[0]!.message)).toBe('Шаг 1 из 3')
 expect(enqueueNotice(queue,{id:3,message:message('tour.progress',{index:2,count:3}),tone:'info'})).toHaveLength(2)
})
