import { describe, expect, it } from 'vitest'
import { enqueueNotice, visibleNoticeCount, type Notice } from './notificationQueue'

const success:Notice={id:1,message:'Готово',tone:'success'}
const info:Notice={id:2,message:'Информация',tone:'info'}
const error:Notice={id:3,message:'Ошибка',tone:'error'}
const secondError:Notice={id:4,message:'Другая ошибка',tone:'error'}
describe('notification queue',()=>{
  it('deduplicates same message and tone',()=>expect(enqueueNotice([success],{...success,id:99})).toEqual([success]))
  it('does not deduplicate different tones',()=>expect(enqueueNotice([success],{...success,id:2,tone:'error'})).toHaveLength(2))
  it('keeps arrival order across all tones, without eviction',()=>expect(enqueueNotice([success,info],error)).toEqual([success,info,error]))
  it('persistent errors never evict other errors or pending info',()=>expect(enqueueNotice([error,info],secondError)).toEqual([error,info,secondError]))
  it('adds action to deduplicated notice without replacing its id or existing callback',()=>{
    const action={label:'Сообщить',onSelect:()=>{}}
    const next=enqueueNotice([error],{...error,id:9,action})
    expect(next).toEqual([{...error,action}])
    expect(enqueueNotice(next,{...error,id:10,action:{label:'Другой',onSelect:()=>{}}})).toEqual(next)
  })
  it('keeps separate undo identities even for identical confirmation text',()=>{
    const first={...success,action:{label:'Отменить',actionKey:'first',onSelect:()=>{}}}
    const second={...success,id:99,action:{label:'Отменить',actionKey:'second',onSelect:()=>{}}}
    expect(enqueueNotice([first],second)).toEqual([first,second])
  })
  it('fits up to three newest cards, reserving the indicator only for hidden rows',()=>{
    expect(visibleNoticeCount([60,60,60],196,8,48)).toBe(3)
    expect(visibleNoticeCount([60,60,60,60],196,8,48)).toBe(2)
    expect(visibleNoticeCount([60,60,60,60],252,8,48)).toBe(3)
    expect(visibleNoticeCount([60,60,120],170,8,48)).toBe(1)
    expect(visibleNoticeCount([240],100,8,48)).toBe(1)
    expect(visibleNoticeCount([],100,8,48)).toBe(0)
  })
})
