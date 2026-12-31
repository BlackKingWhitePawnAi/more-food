import {useEffect,useRef,type KeyboardEvent,type MouseEvent,type PointerEvent} from 'react'

const PRESS_MS=500,MOVE_PX=10
const interactive=(target:EventTarget|null)=>target instanceof Element&&Boolean(target.closest('button,a,input,select,textarea,[role="button"]'))
/** Leave native carousel drag and vertical scroll untouched. One long press
 * consumes only its own following click, never the next independent tap. */
export function useLongPressSelection(toggle:()=>void,selectionMode:boolean,disabled:boolean){
 const pending=useRef<(()=>void)|undefined>(undefined),suppress=useRef(false)
 const cancel=()=>{pending.current?.();pending.current=undefined}
 useEffect(()=>()=>{pending.current?.();pending.current=undefined},[])
 useEffect(()=>{if(disabled){pending.current?.();pending.current=undefined}},[disabled])
 function onPointerDown(event:PointerEvent<HTMLElement>){
  cancel()
  if(!event.isPrimary){suppress.current=true;return}
  suppress.current=false
  if(disabled||event.button!==0||interactive(event.target))return
  const {pointerId,clientX,clientY}=event
  // A queued scroll event from revealing the card can arrive after pointerdown.
  // Cancel only for actual movement of this card's scroll ancestors.
  const scrollOrigins: {element:Element;x:number;y:number}[]=[]
  for(let element:Element|null=event.currentTarget;element;element=element.parentElement)scrollOrigins.push({element,x:element.scrollLeft,y:element.scrollTop})
  const scrollX=window.scrollX,scrollY=window.scrollY
  const end=()=>cancel()
  const moved=()=>{suppress.current=true;cancel()}
  const move=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointerId&&Math.hypot(e.clientX-clientX,e.clientY-clientY)>MOVE_PX)moved()}
  const another=(e:globalThis.PointerEvent)=>{if(e.pointerId!==pointerId)moved()}
  const scrolled=()=>{if(window.scrollX!==scrollX||window.scrollY!==scrollY||scrollOrigins.some(({element,x,y})=>element.scrollLeft!==x||element.scrollTop!==y))moved()}
  const timer=setTimeout(()=>{cancel();suppress.current=true;toggle()},PRESS_MS)
  pending.current=()=>{clearTimeout(timer);window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerdown',another,true);window.removeEventListener('pointerup',end,true);window.removeEventListener('pointercancel',moved,true);window.removeEventListener('scroll',scrolled,true);window.removeEventListener('blur',moved)}
  window.addEventListener('pointermove',move,true);window.addEventListener('pointerdown',another,true);window.addEventListener('pointerup',end,true);window.addEventListener('pointercancel',moved,true);window.addEventListener('scroll',scrolled,true);window.addEventListener('blur',moved)
 }
 function onClick(event:MouseEvent<HTMLElement>){
  if(interactive(event.target))return
  if(suppress.current){suppress.current=false;event.preventDefault();return}
  if(selectionMode&&!disabled)toggle()
 }
 function onKeyDown(event:KeyboardEvent<HTMLElement>){
  if(disabled||event.target!==event.currentTarget||event.repeat)return
  if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle()}
 }
 function onContextMenu(event:MouseEvent<HTMLElement>){if(!interactive(event.target))event.preventDefault()}
 return {onPointerDown,onPointerLeave:()=>{if(pending.current)suppress.current=true;cancel()},onClick,onKeyDown,onContextMenu}
}
