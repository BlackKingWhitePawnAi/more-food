import {defaultSection,type SectionId} from './navigation'

export interface NavigationSelection {id:SectionId;motion:'forward'|'backward'|'none';intent:number}
interface NavigationState {selection:NavigationSelection;revealedIntent:number;visited:SectionId[]}
type NavigationAction={type:'select';selection:NavigationSelection;immediate?:boolean}|{type:'reveal';intent:number}|{type:'retain';id:SectionId}
export const initialNavigation:NavigationState={selection:{id:defaultSection,motion:'none',intent:0},revealedIntent:0,visited:[defaultSection]}

export function navigationReducer(state:NavigationState,action:NavigationAction):NavigationState{
  if(action.type==='retain')return state.visited.includes(action.id)?state:{...state,visited:[...state.visited,action.id]}
  if(action.type==='select'){
    if(action.selection.intent<=state.selection.intent)return state
    const next={...state,selection:action.selection}
    return action.immediate?navigationReducer(next,{type:'reveal',intent:next.selection.intent}):next
  }
  if(action.intent!==state.selection.intent||action.intent===state.revealedIntent)return state
  return {...state,revealedIntent:action.intent}
}

/** Two animation-frame callbacks leave a paint opportunity between the urgent
 * selected shell commit and expensive section reconciliation. Cancellable even
 * between the two callbacks. The reducer also rejects stale queued reveals. */
export function afterNavigationFrame(request:(callback:FrameRequestCallback)=>number,cancel:(id:number)=>void,reveal:()=>void){
  let canceled=false
  let frame=request(()=>{
    if(canceled)return
    frame=request(()=>{if(!canceled)reveal()})
  })
  return ()=>{canceled=true;cancel(frame)}
}
