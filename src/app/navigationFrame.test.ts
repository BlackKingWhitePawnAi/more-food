import {describe,expect,it} from 'vitest'
import {afterNavigationFrame,initialNavigation,navigationReducer} from './navigationFrame'

describe('section selection and reveal',()=>{
  it('selects without visiting the new destination, rejects stale reveals, and preserves visited state',()=>{
    const shopping={id:'shopping',motion:'forward',intent:1} as const
    const products={id:'products',motion:'forward',intent:2} as const
    let state=navigationReducer(initialNavigation,{type:'select',selection:shopping})
    expect(state.selection).toEqual(shopping)
    expect(state.visited).toEqual(['meal-plan'])
    expect(state.revealedIntent).toBe(0)
    state=navigationReducer(state,{type:'select',selection:products})
    expect(navigationReducer(state,{type:'reveal',intent:1})).toBe(state)
    state=navigationReducer(state,{type:'reveal',intent:2})
    expect(state.visited).toEqual(['meal-plan'])
    expect(state.revealedIntent).toBe(2)
    state=navigationReducer(state,{type:'retain',id:'products'})
    expect(state.visited).toEqual(['meal-plan','products'])
    state=navigationReducer(state,{type:'select',selection:{id:'meal-plan',motion:'backward',intent:3},immediate:true})
    expect(state.revealedIntent).toBe(3)
    expect(state.visited).toEqual(['meal-plan','products'])
  })
  it('does not retain an obsolete reveal replayed before a newer urgent selection',()=>{
    let state=navigationReducer(initialNavigation,{type:'select',selection:{id:'shopping',motion:'forward',intent:1}})
    state=navigationReducer(state,{type:'reveal',intent:1})
    state=navigationReducer(state,{type:'select',selection:{id:'recipes',motion:'forward',intent:2}})
    expect(state.revealedIntent).not.toBe(state.selection.intent)
    expect(state.visited).toEqual(['meal-plan'])
  })
  it('gives the shell its own frame and cancels work between frames',()=>{
    const frames=new Map<number,FrameRequestCallback>()
    let id=0,reveals=0
    const request=(callback:FrameRequestCallback)=>{frames.set(++id,callback);return id}
    const cancel=(id:number)=>{frames.delete(id)}
    const advance=()=>{const callbacks=[...frames.values()];frames.clear();callbacks.forEach(callback=>callback(0))}
    const stop=afterNavigationFrame(request,cancel,()=>{reveals++})
    advance()
    expect(reveals).toBe(0)
    stop();advance()
    expect(reveals).toBe(0)
    afterNavigationFrame(request,cancel,()=>{reveals++})
    advance();expect(reveals).toBe(0)
    advance();expect(reveals).toBe(1)
  })
})
