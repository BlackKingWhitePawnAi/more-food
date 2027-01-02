import {useEffect,useId,useLayoutEffect,useRef,useState,type KeyboardEvent,type MouseEvent} from 'react'
import {Icon,type IconName} from '../app/Icon'
import {Button,IconButton} from './components'
import styles from './ActionMenu.module.css'

export type MenuAction={testId?:string;label:string;icon:IconName;danger?:boolean;disabled?:boolean;onSelect:(trigger:HTMLButtonElement)=>void}

/** An overflow action menu in the browser's top layer, like the shared
 * information popover. The stable trigger, not a disappearing menu item,
 * is the return-focus target for an editor or confirmation. */
export function ActionMenu({label,actions,disabled=false,textTrigger,cardTrigger=false,testId}:{testId?:string;label:string;actions:readonly MenuAction[];disabled?:boolean;textTrigger?:{icon:IconName;testId?:string};cardTrigger?:boolean}){
 const id=useId(),root=useRef<HTMLDivElement>(null),panel=useRef<HTMLDivElement>(null)
 const [open,setOpen]=useState(false)
 const last=useRef(false),positionMenu=useRef<()=>void>(()=>{})
 const trigger=()=>root.current?.querySelector<HTMLButtonElement>('button')??null
 const items=()=>Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')??[])
 useLayoutEffect(()=>{
  const node=panel.current
  if(!node)return
  function position(){
   const anchor=root.current?.querySelector<HTMLButtonElement>('button')
   if(!node||!anchor||!node.matches(':popover-open'))return
   const viewport=window.visualViewport
   const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0
   const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight
   // A missing token must not introduce a separate visual constant.
   const gap=Number.parseFloat(getComputedStyle(node).getPropertyValue('--space-2'))||0
   const rect=anchor.getBoundingClientRect()
   if(rect.bottom<top||rect.top>top+height){node.hidePopover();return}
   node.style.maxWidth='min(var(--size-popover-width), '+Math.max(1,width-gap*2)+'px)'
   node.style.maxHeight=Math.max(1,height-gap*2)+'px'
   const natural=node.getBoundingClientRect().height
   const above=Math.max(0,rect.top-top-gap*2),below=Math.max(0,top+height-rect.bottom-gap*2)
   const useBelow=natural<=below||below>=above
   node.style.maxHeight=Math.max(1,useBelow?below:above)+'px'
   const box=node.getBoundingClientRect()
   node.style.left=Math.max(left+gap,Math.min(root.current?.hasAttribute('data-text-trigger')?rect.left:rect.right-box.width,left+width-box.width-gap))+'px'
   const desired=useBelow?rect.bottom+gap:rect.top-gap-box.height
   node.style.top=Math.max(top+gap,Math.min(desired,top+height-box.height-gap))+'px'
   node.setAttribute('data-positioned','')
  }
  positionMenu.current=position
  // Clear the previous viewport position before every native opening,
  // including an external showPopover call. Never paint stale geometry.
  const beforeToggle=()=>node.removeAttribute('data-positioned')
  node.addEventListener('beforetoggle',beforeToggle)
  // There may be hundreds of ingredient cards. Only the open menu
  // listens to viewport/scroll changes; closed rows have one native listener.
  const viewport=window.visualViewport
  const stop=()=>{
   window.removeEventListener('resize',position)
   window.removeEventListener('scroll',position,true)
   viewport?.removeEventListener('resize',position)
   viewport?.removeEventListener('scroll',position)
  }
  const toggle=()=>{
   const visible=node.matches(':popover-open')
   setOpen(visible)
   if(!visible){stop();return}
   position()
   if(!node.matches(':popover-open'))return
   window.addEventListener('resize',position)
   window.addEventListener('scroll',position,true)
   viewport?.addEventListener('resize',position)
   viewport?.addEventListener('scroll',position)
   const options=Array.from(node.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'))
   const focusLast=last.current
   options[focusLast?options.length-1:0]?.focus({preventScroll:true})
   node.scrollTop=focusLast?node.scrollHeight:0
   last.current=false
  }
  node.addEventListener('toggle',toggle)
  return ()=>{node.removeEventListener('beforetoggle',beforeToggle);node.removeEventListener('toggle',toggle);positionMenu.current=()=>{};stop()}
 },[])
 useEffect(()=>{if(disabled&&panel.current?.matches(':popover-open'))panel.current.hidePopover()},[disabled])
 function close(restore:boolean){
  if(panel.current?.matches(':popover-open'))panel.current.hidePopover()
  setOpen(false)
  if(restore)trigger()?.focus({preventScroll:true})
 }
 // showPopover is synchronous; toggle is an asynchronous/coalesced event.
 // Measure in the same activation turn so a reopened menu cannot flash or
 // expose stale desktop coordinates after a viewport/font change.
 function openMenu(){
  const node=panel.current
  if(!node||disabled||node.matches(':popover-open'))return
  node.showPopover();positionMenu.current();setOpen(node.matches(':popover-open'))
 }
 function triggerClick(event:MouseEvent<HTMLButtonElement>){
  event.preventDefault()
  if(panel.current?.matches(':popover-open'))close(true);else openMenu()
 }
 function triggerKey(event:KeyboardEvent<HTMLButtonElement>){
  if(event.key!=='ArrowDown'&&event.key!=='ArrowUp')return
  event.preventDefault();last.current=event.key==='ArrowUp'
  if(!panel.current?.matches(':popover-open'))openMenu()
  else{const options=items();options[last.current?options.length-1:0]?.focus({preventScroll:true});last.current=false}
 }
 function menuKey(event:KeyboardEvent<HTMLDivElement>){
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);return}
  if(event.key==='Tab'){close(true);return}
  const options=items(),current=options.indexOf(document.activeElement as HTMLButtonElement)
  if(!options.length)return
  let index:number
  if(event.key==='ArrowDown')index=(current+1)%options.length
  else if(event.key==='ArrowUp')index=(current<=0?options.length:current)-1
  else if(event.key==='Home')index=0
  else if(event.key==='End')index=options.length-1
  else return
  event.preventDefault();options[index]?.focus()
 }
 const triggerProps={disabled,popoverTarget:id,'aria-haspopup':'menu' as const,'aria-expanded':open,'aria-controls':id,onKeyDown:triggerKey,onClick:triggerClick}
 return <div ref={root} className={styles.root} data-inspector-scope={textTrigger?.testId??testId} data-text-trigger={Boolean(textTrigger)||undefined}>
  {textTrigger?<Button icon={textTrigger.icon} trailingIcon="chevron-down" data-testid={textTrigger.testId??testId} {...triggerProps}>{label}</Button>:<IconButton density={cardTrigger?'card':'standard'} icon="more-vertical" label={label} data-testid={testId} {...triggerProps}/> }
  <div ref={panel} id={id} popover="auto" role="menu" aria-label={label} className={styles.panel} onKeyDown={menuKey} data-no-swipe>
   {actions.map(action=><button key={action.label} data-testid={action.testId?action.testId:'shared.actionMenu.item'} type="button" role="menuitem" tabIndex={-1} disabled={action.disabled} className={styles.item} data-danger={action.danger||undefined} onClick={()=>{
    const anchor=trigger()
    if(!anchor||disabled||action.disabled)return
    close(true);action.onSelect(anchor)
   }}><Icon name={action.icon} size={20}/><span>{action.label}</span></button>)}
  </div>
 </div>
}
