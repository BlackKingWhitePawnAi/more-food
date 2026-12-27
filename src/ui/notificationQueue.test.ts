import { describe, expect, it } from 'vitest'
import { enqueueNotice, type Notice } from './notificationQueue'

const success:Notice={id:1,message:'Готово',tone:'success'}
const info:Notice={id:2,message:'Информация',tone:'info'}
const error:Notice={id:3,message:'Ошибка',tone:'error'}
const secondError:Notice={id:4,message:'Другая ошибка',tone:'error'}
describe('notification queue',()=>{
  it('deduplicates same message and tone',()=>expect(enqueueNotice([success],{...success,id:99})).toEqual([success]))
  it('queues transient notices in order',()=>expect(enqueueNotice([success],info)).toEqual([success,info]))
  it('a new error preempts stale transient notice but retains pending notices',()=>expect(enqueueNotice([success,info],error)).toEqual([error,info]))
  it('persistent errors remain first until user dismisses, additional errors precede pending info',()=>expect(enqueueNotice([error,info],secondError)).toEqual([error,secondError,info]))
})
