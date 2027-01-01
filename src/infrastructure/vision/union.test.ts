import {journal,createDiagnosticTrace} from '../diagnostics/journal'
import {describe,expect,it,vi} from 'vitest'
import {foodLabels} from './labels'
import {createUnionVisionSession,unionFoodCandidates,type UnionVisionDependencies,type UnionVisionInputs} from './union'
import type {VisionMode} from './model'

const logits=(label:string)=>{
  const result=Array(101).fill(0)
  result[foodLabels.indexOf(label as typeof foodLabels[number])]=10
  return result
}
const detection=(classId:number,score=.85)=>[{classId,score,box:[.1,.1,.8,.8]}]
const frame=(size:number)=>({width:size,height:size,data:new Uint8ClampedArray(size*size*4)} as ImageData)
const frames=():UnionVisionInputs=>({products:frame(300),dishes:frame(224)})
const candidate=(id:string,label:string,score:number)=>({id,label,score})

function mockSessions(){
  const events:string[]=[]
  const raw:Record<VisionMode,unknown>={products:detection(53),dishes:logits('pizza')}
  const failures=new Set<VisionMode>()
  let workers=0,active=0,maxActive=0
  const dependency:UnionVisionDependencies={
    download:vi.fn(async(_s,report,mode)=>{
      events.push('download:'+mode)
      report({message:'Загрузка',done:1,total:1})
      if(failures.has(mode))throw Error('Модель недоступна.')
      return Uint8Array.of(mode==='products'?0:1).buffer
    }),
    client:vi.fn(async()=>{
      let mode:VisionMode|undefined,closed=false
      workers++
      return {
        init:async(buffer:ArrayBuffer)=>{
          mode=new Uint8Array(buffer)[0]===0?'products':'dishes'
          events.push('init:'+mode)
        },
        run:async()=>{
          if(!mode||closed)throw Error('Не готово.')
          active++;maxActive=Math.max(active,maxActive);events.push('run:'+mode)
          await Promise.resolve()
          active--
          return raw[mode]
        },
        close:()=>{if(!closed){closed=true;events.push('close:'+mode)}},
      }
    }),
  }
  return {dependency,events,failures,raw,stats:()=>({workers,maxActive})}
}

describe('Union of separately accepted classes',()=>{
  it('round-robins ranks rather than comparing scores, merges only semantic duplicate ids',()=>{
    const actual=unionFoodCandidates({
      products:[candidate('apple','Яблоко',.66),candidate('donut','Пончик',.69),candidate('cake','Торт',.99)],
      dishes:[candidate('pizza','Пицца',.99),candidate('donuts','Пончики',.98),candidate('chocolate_cake','Шоколадный торт',.97)],
    })
    expect(actual).toEqual([
      {id:'apple',label:'Яблоко',sources:['products']},
      {id:'pizza',label:'Пицца',sources:['dishes']},
      {id:'donut',label:'Пончик',sources:['products','dishes']},
      {id:'cake',label:'Торт',sources:['products']},
      {id:'chocolate_cake',label:'Шоколадный торт',sources:['dishes']},
    ])
  })
  it('merges exact cross-source pizza and hot dog, returns no combined probability or fictional candidate',()=>{
    const pizza=candidate('pizza','Пицца',.8),hotDog=candidate('hot_dog','Хот-дог',.9)
    const actual=unionFoodCandidates({products:[pizza,hotDog],dishes:[hotDog,pizza]})
    expect(actual).toEqual([
      {id:'pizza',label:'Пицца',sources:['products','dishes']},
      {id:'hot_dog',label:'Хот-дог',sources:['products','dishes']},
    ])
    expect(unionFoodCandidates({})).toEqual([])
  })
})

describe('Scanner-lifetime dual-model engine',()=>{
  it('initializes sequentially and reuses the two sessions on multiple frames',async()=>{
    const m=mockSessions(),progress=vi.fn(),controller=new AbortController()
    const session=await createUnionVisionSession(controller.signal,progress,m.dependency)
    expect(m.events).toEqual(['download:products','init:products','download:dishes','init:dishes'])
    expect(session.status).toEqual({products:{state:'ready'},dishes:{state:'ready'}})
    const input=frames(),result=await session.run(input)
    expect(result.candidates.map(c=>c.id)).toEqual(['apple','pizza'])
    expect(result.unavailable).toEqual([])
    expect(input.products.data.byteLength).toBe(300*300*4)
    expect(await session.run(frames())).toEqual(result)
    expect(m.stats()).toEqual({workers:2,maxActive:1})
    expect(progress).toHaveBeenCalledWith({mode:'products',message:'Загрузка',done:1,total:1})
    expect(progress).toHaveBeenCalledWith({mode:'dishes',message:'Распознавание еды',reason:'recognizing'})
    session.close()
    expect(m.events.slice(-2)).toEqual(['close:products','close:dishes'])
    await expect(session.run(frames())).rejects.toMatchObject({name:'AbortError'})
  })
  it('aggregates duration and top score separately per model, never labels or a cross-model score',async()=>{
    const m=mockSessions(),controller=new AbortController(),trace=createDiagnosticTrace()
    journal.setMode('performance')
    const spy=vi.spyOn(journal,'record')
    try{
      const session=await createUnionVisionSession(controller.signal,()=>{},m.dependency,trace)
      await session.run(frames());await session.run(frames())
      expect(spy.mock.calls.filter(c=>c[1]==='inference')).toHaveLength(0)
      session.close()
      const events=spy.mock.calls.filter(c=>c[1]==='inference')
      expect(events).toHaveLength(2)
      expect(events[0]![5]).toMatchObject({trace,context:{model:'products',processedFrames:2,failedFrames:0,detectedFrames:2,confidenceSamples:2,confidence:.85,inferenceMs:expect.any(Number)}})
      expect(events[1]![5]).toMatchObject({trace,context:{model:'dishes',processedFrames:2,failedFrames:0,detectedFrames:2,confidenceSamples:2,confidence:expect.any(Number)}})
      expect(JSON.stringify(events)).not.toMatch(/pizza|apple|Пицца|Яблоко/)
    }finally{spy.mockRestore();journal.setMode('basic')}
  })
  it('rejects an overlapping operation instead of queuing frames; abort closes both workers',async()=>{
    const m=mockSessions(),controller=new AbortController()
    const session=await createUnionVisionSession(controller.signal,()=>{},m.dependency)
    const first=session.run(frames())
    await expect(session.run(frames())).rejects.toThrow(/уже выполняется/)
    await first
    controller.abort()
    expect(m.events.slice(-2)).toEqual(['close:products','close:dishes'])
    await expect(session.retryFailed()).rejects.toMatchObject({name:'AbortError'})
  })
  it('retains healthy results despite one model loading or malformed inference failure; retry is explicit and only failed side',async()=>{
    const m=mockSessions()
    m.failures.add('dishes')
    const session=await createUnionVisionSession(new AbortController().signal,()=>{},m.dependency)
    let result=await session.run(frames())
    expect(result.candidates.map(c=>c.id)).toEqual(['apple'])
    expect(result.unavailable).toEqual(['dishes'])
    expect(result.status.dishes).toEqual({state:'error',message:'Модель недоступна.'})
    m.failures.clear()
    await session.run(frames())
    expect(m.events.filter(e=>e==='download:dishes')).toHaveLength(1)
    expect(await session.retryFailed()).toEqual({products:{state:'ready'},dishes:{state:'ready'}})
    expect(m.events.filter(e=>e==='download:products')).toHaveLength(1)
    m.raw.products=[{classId:53,score:NaN,box:[.1,.1,.8,.8]}]
    result=await session.run(frames())
    expect(result.candidates.map(c=>c.id)).toEqual(['pizza'])
    expect(result.unavailable).toEqual(['products'])
    expect(result.status.products.state).toBe('error')
    expect(m.events).toContain('close:products')
    session.close()
  })
  it('distinguishes both failures from valid unknown and cannot restart automatically',async()=>{
    const m=mockSessions();m.failures.add('products');m.failures.add('dishes')
    const session=await createUnionVisionSession(new AbortController().signal,()=>{},m.dependency)
    const failed=await session.run(frames())
    expect(failed.candidates).toEqual([])
    expect(failed.unavailable).toEqual(['products','dishes'])
    expect(m.stats().workers).toBe(0)
    m.failures.clear()
    m.raw.products=detection(1)
    m.raw.dishes=Array(101).fill(0)
    await session.retryFailed()
    const unknown=await session.run(frames())
    expect(unknown.candidates).toEqual([])
    expect(unknown.unavailable).toEqual([])
    session.close()
  })
  it('aborts in-flight inference, discards partial results and never runs the second side',async()=>{
    const m=mockSessions(),controller=new AbortController()
    let calls=0,closed=0
    const dependency:UnionVisionDependencies={
      ...m.dependency,
      client:async(signal)=>{
        const order=++calls
        let rejectRun:((error:Error)=>void)|undefined,done=false
        return {
          init:async()=>{},
          run:()=>{
            m.events.push('run:'+order)
            return new Promise((_resolve,reject)=>{
              rejectRun=reject
              signal.addEventListener('abort',()=>reject(new DOMException('Отменено','AbortError')),{once:true})
            })
          },
          close:()=>{
            if(done)return
            done=true;closed++
            rejectRun?.(new DOMException('Отменено','AbortError'))
          },
        }
      },
    }
    const session=await createUnionVisionSession(controller.signal,()=>{},dependency)
    const pending=session.run(frames())
    controller.abort()
    await expect(pending).rejects.toMatchObject({name:'AbortError'})
    expect(m.events).toContain('run:1')
    expect(m.events).not.toContain('run:2')
    expect(closed).toBe(2)
  })
  it('aborts during sequential initialization without starting the next side',async()=>{
    const m=mockSessions(),controller=new AbortController()
    const dependency:UnionVisionDependencies={
      ...m.dependency,
      download:vi.fn(async(signal)=>{
        controller.abort()
        expect(signal.aborted).toBe(true)
        throw new DOMException('Отменено','AbortError')
      }),
    }
    await expect(createUnionVisionSession(controller.signal,()=>{},dependency)).rejects.toMatchObject({name:'AbortError'})
    expect(dependency.download).toHaveBeenCalledTimes(1)
    expect(m.stats().workers).toBe(0)
  })
})
