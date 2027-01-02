import {useLayoutEffect,useRef,type KeyboardEvent,type ReactNode} from 'react'
import {Icon,type IconName} from '../app/Icon'
import styles from './SegmentedControl.module.css'

export type SegmentOption<T extends string> = {value:T;label:ReactNode;icon?:IconName;disabled?:boolean;testId?:string}

/** A single-choice view switch. The controlled value is authoritative;
 * the indicator is one non-interactive measured surface, never the selection state.
 * Buttons retain their pressed state for assistive technology and native activation.
 * Consumers must commit reversible requested value urgently; defer expensive content
 * separately. Guarded form transitions still own confirmation and may decline selection. */
export function SegmentedControl<T extends string>({label,value,options,onChange,disabled=false,testId}:{
 label:string;value:T|undefined;options:readonly SegmentOption<T>[];onChange:(value:T)=>void;disabled?:boolean;testId?:string
}){
 const root=useRef<HTMLDivElement>(null),indicator=useRef<HTMLSpanElement>(null)
 useLayoutEffect(()=>{
  const group=root.current,ink=indicator.current
  if(!group||!ink)return
  function measure(){
   if(!group||!ink)return
   const selected=group.querySelector<HTMLButtonElement>('button[aria-pressed=true]')
   if(!selected||!selected.offsetWidth||!selected.offsetHeight){ink.removeAttribute('data-ready');return}
   // offset geometry is in the positioned group's untransformed layout space:
   // page swipe/zoom and indicator's own in-flight transition cannot pollute it.
   ink.style.setProperty('--segment-x',selected.offsetLeft+'px')
   ink.style.setProperty('--segment-y',selected.offsetTop+'px')
   ink.style.setProperty('--segment-width',selected.offsetWidth+'px')
   ink.style.setProperty('--segment-height',selected.offsetHeight+'px')
   ink.setAttribute('data-ready','')
  }
  measure()
  const observer=new ResizeObserver(measure)
  observer.observe(group)
  group.querySelectorAll('button').forEach(button=>observer.observe(button))
  return ()=>observer.disconnect()
 })
 function navigate(event:KeyboardEvent<HTMLButtonElement>,index:number){
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key))return
  const enabled=options.map((option,i)=>option.disabled?-1:i).filter(i=>i>=0)
  if(disabled||!enabled.length)return
  event.preventDefault()
  const current=enabled.indexOf(index)
  const rtl=getComputedStyle(event.currentTarget).direction==='rtl'
  const forward=event.key==='ArrowDown'||event.key===(rtl?'ArrowLeft':'ArrowRight')
  const next=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1):enabled[(current+(forward?1:-1)+enabled.length)%enabled.length]
  if(next===undefined)return
  root.current?.querySelectorAll('button')[next]?.focus({preventScroll:true})
  if(options[next]!.value!==value)onChange(options[next]!.value)
 }
 return <div ref={root} className={styles.root} data-testid={testId} data-inspector-scope={testId} data-segmented-control="" role="group" aria-label={label}>
  <span ref={indicator} className={styles.indicator} data-segment-indicator="" aria-hidden="true"/>
  {options.map((option,index)=><button key={option.value} type="button" className={styles.option} data-testid={option.testId} data-inspector-variant={option.value}
   aria-pressed={option.value===value} disabled={disabled||option.disabled} onKeyDown={event=>navigate(event,index)}
   onClick={event=>{event.currentTarget.focus({preventScroll:true});onChange(option.value)}}>{option.icon&&<Icon name={option.icon} size={20}/>}<span>{option.label}</span></button>)}
 </div>
}
