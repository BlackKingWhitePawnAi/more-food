import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {useLocale} from '../../i18n/react'
import {APP_VERSION} from '../../app/appVersion'
import index from './inspectorIndex.generated.json'
import styles from './Inspector.module.css'

type Entry={id:string;kind:string;path:string}
const registry:Record<string,Entry>=index
const control='[role=link],[role=menuitemcheckbox],[role=menuitemradio],[role=spinbutton],[data-testid=ready-food-card],[data-testid=starter-recipe-card],button,input:not([type=hidden]),textarea,select,a[href],summary,[role=button],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=option],[role=menuitem],[role=combobox],[role=slider],[contenteditable=true]'
type Mark={key:number;label:string;left:number;top:number;width:number;height:number}
function identify(el:Element):Entry|undefined{
 // Nearest registered anchor only: an unregistered child must not silently
 // masquerade as an enclosing card or dialog. Composite controls are explicit.
 for(let node:Element|null=el;node;node=node.parentElement){
  const key=node.getAttribute('data-testid')
  const entry=key?registry[key]:undefined
  if(entry&& (node===el||['SearchField','SearchSelect','ComboBox','Combobox','SegmentedControl','ExpansionItem','Disclosure','DisclosureButton','ActionMenu','FileInput','Input','RadioGroup','ChoiceGroup'].includes(entry.kind)))return entry
  if(node!==el&&node.matches(control))break
 }
}
function nearestControl(target:EventTarget|null){return target instanceof Element?(target.closest(control)??target.closest('label')?.control??null):null}
function safeReference(entry:Entry,element:Element){
 const contexts=['meal-plan','shopping','recipes','products','analytics','map']
 let scope='shell'
 for(let node=element.parentElement;node;node=node.parentElement){
  const context=node.getAttribute('data-inspector-scope')
  if(context&&registry[context]){scope=registry[context].id;break}
  const anchor=node.getAttribute('data-testid'),parent=anchor?registry[anchor]:undefined
  if(parent&&['Dialog','Card','Screen'].includes(parent.kind)){scope=parent.id;break}
  const section=node.getAttribute('data-section')
  if(section&&contexts.includes(section)){scope=section;break}
 }
 return 'MFUI/1 | id='+entry.id+' | kind='+entry.kind+' | scope='+scope+' | app='+APP_VERSION
}
function visibleBounds(el:Element,host:HTMLElement){
 if(el.closest('[hidden],[inert],dialog:not([open])')||getComputedStyle(el).visibility!=='visible')return
 const r=el.getBoundingClientRect(),v=window.visualViewport
 let left=Math.max(r.left,v?.offsetLeft??0),top=Math.max(r.top,v?.offsetTop??0)
 let right=Math.min(r.right,(v?.offsetLeft??0)+(v?.width??innerWidth)),bottom=Math.min(r.bottom,(v?.offsetTop??0)+(v?.height??innerHeight))
 for(let p=el.parentElement;p&&p!==host.parentElement;p=p.parentElement){
  const css=getComputedStyle(p),b=p.getBoundingClientRect()
  if(/auto|scroll|hidden|clip/.test(css.overflowX)){left=Math.max(left,b.left);right=Math.min(right,b.right)}
  if(/auto|scroll|hidden|clip/.test(css.overflowY)){top=Math.max(top,b.top);bottom=Math.min(bottom,b.bottom)}
 }
 if(right<=left||bottom<=top)return
 return {left,top,width:right-left,height:bottom-top}
}

/** Mounted only while the developer session is enabled. No DOM observers or
 * input interception in normal mode. All copied text comes from static IDs. */
export function Inspector({onExit}:{onExit:()=>void}){
 const {t}=useLocale()
 const [inspect,setInspect]=useState(false),[marks,setMarks]=useState<Mark[]>([])
 const [dockBottom,setDockBottom]=useState(false)
 const [selected,setSelected]=useState(''),[fallback,setFallback]=useState(false),[copied,setCopied]=useState(false)
 const [target]=useState(()=>{const e=document.createElement('div');e.dataset.inspectorHost='';e.setAttribute('popover','manual');e.className=styles.portal!;return e})
 const current=useRef<HTMLElement>(document.body)
 const choose=useRef(0)
 useLayoutEffect(()=>{
  let dialogs=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal'))
  let frame=0
  function measure(){
   frame=0
   dialogs=dialogs.filter(d=>d.isConnected&&d.matches(':modal'))
   const focused=document.activeElement?.closest<HTMLDialogElement>('dialog:modal')
   if(focused)dialogs=[...dialogs.filter(d=>d!==focused),focused]
   current.current=dialogs.at(-1)??document.body
   if(target.parentElement!==current.current){if(target.matches(':popover-open'))target.hidePopover();current.current.appendChild(target)}
   if(!target.matches(':popover-open'))target.showPopover()
   const viewport=window.visualViewport
   target.style.setProperty('--inspector-top',(viewport?.offsetTop??0)+'px')
   target.style.setProperty('--inspector-right',Math.max(0,innerWidth-(viewport?.offsetLeft??0)-(viewport?.width??innerWidth))+'px')
   target.style.setProperty('--inspector-bottom',Math.max(0,innerHeight-(viewport?.offsetTop??0)-(viewport?.height??innerHeight))+'px')
   if(!inspect){setMarks([]);return}
   const elements=Array.from(current.current.querySelectorAll(control))
   const next:Mark[]=[]
   for(const el of elements){
    if(target.contains(el)||el.closest('[popover]:not(:popover-open)'))continue
    const bounds=visibleBounds(el,current.current)
    if(!bounds)continue
    const entry=identify(el)
    next.push({key:next.length,label:entry?.id??'?',...bounds})
   }
   setMarks(next)
  }
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(measure)}
  const onToggle=(e:Event)=>{if(e.target instanceof HTMLElement&&e.target!==target&&e.target.matches(':popover-open')){if(target.matches(':popover-open'))target.hidePopover();target.showPopover();schedule()}}
  const observer=new MutationObserver(records=>{
   let changed=false
   for(const record of records){
    if(target.contains(record.target))continue
    changed=true
    if(record.target instanceof HTMLDialogElement&&record.type==='attributes'&&record.target.matches(':modal'))dialogs=[...dialogs.filter(d=>d!==record.target),record.target]
    for(const node of record.addedNodes)if(node instanceof Element&&node!==target){
     const added=[...(node.matches('dialog:modal')?[node as HTMLDialogElement]:[]),...Array.from(node.querySelectorAll<HTMLDialogElement>('dialog:modal'))]
     for(const dialog of added)dialogs=[...dialogs.filter(d=>d!==dialog),dialog]
    }
   }
   if(changed)schedule()
  })
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','hidden','inert','class','style','aria-expanded']})
  document.addEventListener('toggle',onToggle,true);window.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);document.addEventListener('focusin',schedule)
  window.visualViewport?.addEventListener('resize',schedule);window.visualViewport?.addEventListener('scroll',schedule)
  measure()
  return ()=>{observer.disconnect();cancelAnimationFrame(frame);document.removeEventListener('toggle',onToggle,true);window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);document.removeEventListener('focusin',schedule);window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule);target.remove()}
 },[inspect,target])
 useEffect(()=>{
  if(!inspect)return
  let press:{x:number;y:number;id:number;el:Element|null}|undefined
  const pointers=new Set<number>()
  const stop=(event:Event)=>{event.stopImmediatePropagation();if(event.cancelable)event.preventDefault()}
  const own=(event:Event)=>event.target instanceof Node&&target.contains(event.target)
  function pick(el:Element|null){
   if(!el)return
   const entry=identify(el)
   const seq=++choose.current
   setCopied(false);setFallback(false)
   if(!entry){setSelected('?');return}
   const value=safeReference(entry,el)
   setSelected(value)
   // Call in the original pointer/key activation, before any async work.
   if(!navigator.clipboard?.writeText){setFallback(true);return}
   try{void navigator.clipboard.writeText(value).then(()=>{if(choose.current===seq)setCopied(true)},()=>{if(choose.current===seq)setFallback(true)})}catch{setFallback(true)}
  }
  const down=(e:PointerEvent)=>{
   if(own(e))return
   pointers.add(e.pointerId)
   if(pointers.size>1){press=undefined;e.stopImmediatePropagation();return}
   press={x:e.clientX,y:e.clientY,id:e.pointerId,el:nearestControl(e.target)}
   e.stopImmediatePropagation()
   if(e.pointerType==='mouse')e.preventDefault()
  }
  const move=(e:PointerEvent)=>{if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>8)press=undefined}
  const up=(e:PointerEvent)=>{
   if(own(e))return
   pointers.delete(e.pointerId)
   const p=press;press=undefined
   e.stopImmediatePropagation()
   if(p&&p.id===e.pointerId&&Math.hypot(e.clientX-p.x,e.clientY-p.y)<=8){pick(p.el);if(e.cancelable)e.preventDefault()}
  }
  const click=(e:MouseEvent)=>{if(!own(e)){stop(e);if(e.detail===0)pick(nearestControl(e.target))}}
  const key=(e:KeyboardEvent)=>{
   if(own(e)||e.key==='Tab')return
   if(e.key==='Escape'){stop(e);setInspect(false);return}
   if(e.key==='Enter'||e.key===' '){stop(e);pick(nearestControl(e.target));return}
   if(nearestControl(e.target))stop(e)
  }
  const cancel=(e:PointerEvent)=>{pointers.delete(e.pointerId);press=undefined}
  const stopGesture=(e:Event)=>{if(!own(e))e.stopImmediatePropagation()}
  const block=(e:Event)=>{if(!own(e))stop(e)}
  const beforeInput=(e:Event)=>{if(!own(e))stop(e)}
  for(const type of ['touchstart','touchmove','touchend','touchcancel'])window.addEventListener(type,stopGesture,{capture:true,passive:true})
  for(const type of ['contextmenu','dblclick','dragstart','submit'])window.addEventListener(type,block,true)
  window.addEventListener('pointerdown',down,true);window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',up,true);window.addEventListener('pointercancel',cancel,true);window.addEventListener('click',click,true);window.addEventListener('keydown',key,true);window.addEventListener('beforeinput',beforeInput,true)
  return ()=>{for(const type of ['touchstart','touchmove','touchend','touchcancel'])window.removeEventListener(type,stopGesture,true);for(const type of ['contextmenu','dblclick','dragstart','submit'])window.removeEventListener(type,block,true);window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',cancel,true);window.removeEventListener('click',click,true);window.removeEventListener('keydown',key,true);window.removeEventListener('beforeinput',beforeInput,true)}
 },[inspect,target])
 return createPortal(<>
  {inspect&&<div className={styles.overlay} aria-hidden="true">{marks.map(m=><div key={m.key} className={styles.mark} style={{left:m.left,top:m.top,width:m.width,height:m.height}}><span>{m.label}</span></div>)}</div>}
  <div className={styles.toolbar} data-inspector-toolbar data-dock-bottom={dockBottom||undefined}>
   <div className={styles.actions} onPointerDown={e=>{if(e.target instanceof HTMLElement&&e.target.closest('button'))e.preventDefault()}}><button data-testid="settings.inspector.mode" type="button" aria-pressed={inspect} onClick={()=>setInspect(v=>!v)}>{t(inspect?'inspector.interact':'inspector.inspect')}</button><button data-testid="settings.inspector.move" type="button" aria-label={t('inspector.move')} onClick={()=>setDockBottom(v=>!v)}>↕</button><button data-testid="settings.inspector.exit" type="button" onClick={onExit}>{t('inspector.exit')}</button></div>
   {inspect&&selected&&<div aria-live="polite" className={styles.result}>{selected==='?'?t('inspector.unregistered'):copied?t('inspector.copied'):fallback?t('inspector.copyFallback'):selected}</div>}
   {inspect&&fallback&&selected!=='?'&&<textarea data-testid="settings.inspector.reference" readOnly value={selected} aria-label={t('inspector.reference')} onFocus={e=>e.currentTarget.select()}/>}
  </div>
 </>,target)
}
