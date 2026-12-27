import {describe,expect,it,vi} from 'vitest'
import {createOperationStore} from './operations'

describe('unfinished operation stack',()=>{
  it('groups nested operations, suspends deepest first and resumes parent first',()=>{
    const store=createOperationStore(),events:string[]=[]
    const entry=(id:string,parent?:string)=>({id,parent,section:'products' as const,label:id,suspend:()=>events.push('hide '+id),resume:()=>events.push('show '+id),cancel:()=>events.push('cancel '+id)})
    // Child effects can register first.
    const removeChild=store.register(entry('photo','product'))
    const removeRoot=store.register(entry('product'))
    store.report('photo',{status:'running',progress:.4})
    expect(store.details('photo').progress).toBe(.4)
    store.minimize('photo')
    expect(store.minimized().map(x=>x.id)).toEqual(['product'])
    expect(store.visible('photo')).toBe(false)
    expect(events).toEqual(['hide photo','hide product'])
    store.resume('product')
    expect(events.slice(2)).toEqual(['show product','show photo'])
    expect(store.visible('photo')).toBe(true)
    store.minimize('product')
    store.cancel('product')
    expect(events.at(-1)).toBe('cancel product')
    removeChild();removeRoot()
    expect(store.hasUnfinished()).toBe(false)
  })
  it('notifies only changed metadata and retains independent section drafts',()=>{
    const store=createOperationStore(),listener=vi.fn()
    store.subscribe(listener)
    const entry={id:'recipe',section:'recipes' as const,label:'Recipe',suspend:vi.fn(),resume:vi.fn(),cancel:vi.fn()}
    const remove=store.register(entry)
    store.update('recipe',{label:'Recipe'})
    expect(listener).toHaveBeenCalledTimes(1)
    store.update('recipe',{label:'Recipe',status:'ready'})
    expect(listener).toHaveBeenCalledTimes(2)
    store.suspendSection('shopping')
    expect(entry.suspend).not.toHaveBeenCalled()
    store.suspendSection('recipes')
    expect(entry.suspend).toHaveBeenCalledOnce()
    expect(store.hasUnfinished()).toBe(true)
    remove()
    expect(store.hasUnfinished()).toBe(false)
    expect(store.minimized()).toEqual([])
  })
})
