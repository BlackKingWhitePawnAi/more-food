import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {useLocale} from '../../i18n/react'
import {APP_VERSION} from '../../app/appVersion'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {Button,IconButton} from '../../ui/components'
import index from './inspectorIndex.generated.json'
import styles from './Inspector.module.css'

type Entry={id:string;kind:string;path:string;anchor:string}
const registry:Record<string,Entry>=index
function lookup(anchor:string|null){return anchor&&Object.hasOwn(registry,anchor)?registry[anchor]:undefined}
const control='[role=link],[role=menuitemcheckbox],[role=menuitemradio],[role=spinbutton],[data-testid=ready-food-card],[data-testid=starter-recipe-card],button,input:not([type=hidden]),textarea,select,a[href],summary,[role=button],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=option],[role=menuitem],[role=combobox],[role=slider],[contenteditable=true]'
type Mark={key:number;label:string;left:number;top:number;width:number;height:number}
function identify(el:Element):Entry|undefined{
 // Nearest registered anchor only: an unregistered child must not silently
 // masquerade as an enclosing card or dialog. Composite controls are explicit.
 for(let node:Element|null=el;node;node=node.parentElement){
  const key=node.getAttribute('data-testid')
  const entry=lookup(key)
  if(entry&& (node===el||['SearchField','SearchSelect','ComboBox','Combobox','SegmentedControl','ExpansionItem','Disclosure','DisclosureButton','ActionMenu','FileInput','Input','RadioGroup','ChoiceGroup'].includes(entry.kind)))return entry
  if(node!==el&&node.matches(control))break
 }
}
function nearestControl(target:EventTarget|null){return target instanceof Element?(target.closest(control)??target.closest('label')?.control??null):null}
function realRole(element:Element){
 const explicit=element.getAttribute('role')
 const roles=['button','checkbox','radio','switch','tab','option','menuitem','menuitemcheckbox','menuitemradio','combobox','slider','spinbutton','link','textbox']
 if(explicit&&roles.includes(explicit))return explicit
 if(element instanceof HTMLInputElement){return ({checkbox:'checkbox',radio:'radio',range:'slider',number:'spinbutton',search:'searchbox',button:'button',submit:'button'} as Record<string,string>)[element.type]??'textbox'}
 return ({button:'button',select:'combobox',textarea:'textbox',a:'link',summary:'button'} as Record<string,string>)[element.localName]??'generic'
}
function safeReference(entry:Entry,element:Element){
 const contexts=['meal-plan','shopping','recipes','products','analytics','map']
 let scope='shell'
 for(let node=element.parentElement;node;node=node.parentElement){
  const context=node.getAttribute('data-inspector-scope')
  const contextual=lookup(context)
  if(contextual){scope=contextual.id;break}
  const anchor=node.getAttribute('data-testid'),parent=lookup(anchor)
  if(parent&&['Dialog','Card','Screen'].includes(parent.kind)){scope=parent.id;break}
  const section=node.getAttribute('data-section')
  if(section&&contexts.includes(section)){scope=section;break}
 }
 const variant=element.getAttribute('data-inspector-variant')
 const allowed=['1','2','3','4','5','6','7','g','kg','ml','l','pcs','base','package','light','dark','schedule','breakfast','lunch','dinner','snack','dessert','manual','caloriesKcal','energyKcal','proteinG','fatG','carbsG','fiberG','sugarG','saltG','calories','protein','fat','carbs','kcal','energy']
 const suffix=variant&&allowed.includes(variant)?' | variant='+variant:''
 return 'MFUI/1 | id='+entry.id+' | kind='+entry.kind+' | role='+realRole(element)+' | scope='+scope+' | app='+APP_VERSION+suffix
}
function visibleBounds(el:Element,host:HTMLElement){
 if(el.closest('[hidden],[inert],dialog:not([open])')||getComputedStyle(el).visibility!=='visible'||getComputedStyle(el).opacity==='0')return
 const painted=el instanceof HTMLInputElement&&el.type==='radio'?(el.closest('label')??el):el
 const r=painted.getBoundingClientRect(),v=window.visualViewport
 let left=Math.max(r.left,v?.offsetLeft??0),top=Math.max(r.top,v?.offsetTop??0)
 let right=Math.min(r.right,(v?.offsetLeft??0)+(v?.width??innerWidth)),bottom=Math.min(r.bottom,(v?.offsetTop??0)+(v?.height??innerHeight))
 for(let p=el.parentElement;p&&p!==host.parentElement;p=p.parentElement){
  const css=getComputedStyle(p),b=p.getBoundingClientRect()
  if(/auto|scroll|hidden|clip/.test(css.overflowX)){left=Math.max(left,b.left);right=Math.min(right,b.right)}
  if(/auto|scroll|hidden|clip/.test(css.overflowY)){top=Math.max(top,b.top);bottom=Math.min(bottom,b.bottom)}
  if(css.opacity==='0')return
  if(p.matches(':popover-open,dialog:modal'))break
 }
 if(right<=left||bottom<=top)return
 const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2)
 if(!hit||!(el===hit||el.contains(hit)||hit.closest('label')?.control===el))return
 return {left,top,width:right-left,height:bottom-top}
}

/** Mounted only while the developer session is enabled. No DOM observers or
 * input interception in normal mode. All copied text comes from static IDs. */
export function Inspector({onExit}:{onExit:()=>void}){
 const {t}=useLocale()
 const [inspect,setInspect]=useState(false),[marks,setMarks]=useState<Mark[]>([])
 const [dockBottom,setDockBottom]=useState(false)
 const [selected,setSelected]=useState(''),[selectedEntry,setSelectedEntry]=useState<Entry>(),[fallback,setFallback]=useState(false),[copied,setCopied]=useState(false)
 // This viewport-sized top layer is a transparent transport, not a glass surface.
 const [target]=useState(()=>{const e=document.createElement('div');e.dataset.inspectorHost='';e.dataset.draftIgnore='';e.dataset.glassExempt='';e.setAttribute('popover','manual');e.className=styles.portal!;return e})
 const current=useRef<HTMLElement>(document.body)
 const choose=useRef(0)
 const requestMeasure=useRef<()=>void>(()=>{})
 useLayoutEffect(()=>{
  let dialogs=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal'))
  let frame=0
  let observed:HTMLElement|null=null
  const resizeObserver=new ResizeObserver(()=>schedule())
  function measure(){
   frame=0
   dialogs=dialogs.filter(d=>d.isConnected&&d.matches(':modal'))
   const focused=document.activeElement?.closest<HTMLDialogElement>('dialog:modal')
   if(focused)dialogs=[...dialogs.filter(d=>d!==focused),focused]
   current.current=dialogs.at(-1)??document.body
   if(observed!==current.current){resizeObserver.disconnect();observed=current.current;resizeObserver.observe(observed)}
   const popups=Array.from(current.current.querySelectorAll<HTMLElement>('[popover]:popover-open')).filter(p=>p!==target&&!target.contains(p))
   const focusedPopup=document.activeElement?.closest<HTMLElement>('[popover]:popover-open')
   const destination=(focusedPopup&&popups.includes(focusedPopup)?focusedPopup:popups.at(-1))??current.current
   if(target.parentElement!==destination){if(target.matches(':popover-open'))target.hidePopover();destination.appendChild(target)}
   if(!target.matches(':popover-open'))target.showPopover()
   const viewport=window.visualViewport
   target.style.setProperty('--inspector-left',(viewport?.offsetLeft??0)+'px')
   target.style.setProperty('--inspector-width',(viewport?.width??innerWidth)+'px')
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
  requestMeasure.current=schedule
  const onToggle=(e:Event)=>{if(e.target instanceof HTMLElement&&e.target!==target)schedule()}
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
  return ()=>{requestMeasure.current=()=>{};observer.disconnect();resizeObserver.disconnect();cancelAnimationFrame(frame);document.removeEventListener('toggle',onToggle,true);window.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);document.removeEventListener('focusin',schedule);window.visualViewport?.removeEventListener('resize',schedule);window.visualViewport?.removeEventListener('scroll',schedule);target.remove()}
 },[inspect,target])
 useEffect(()=>{requestMeasure.current()},[dockBottom,selected,fallback,copied])
 useEffect(()=>{
  if(!inspect)return
  let press:{x:number;y:number;id:number;el:Element|null;time:number}|undefined
  const pointers=new Set<number>()
  const stop=(event:Event)=>{event.stopImmediatePropagation();if(event.cancelable)event.preventDefault()}
  const own=(event:Event)=>event.target instanceof Node&&target.contains(event.target)
  function pick(el:Element|null){
   if(!el)return
   const entry=identify(el)
   const seq=++choose.current
   setCopied(false);setFallback(false)
   setSelectedEntry(entry)
   if(!entry){setSelected('?');return}
   const value=safeReference(entry,el)
   setSelected(value)
   // Call in the original pointer/key activation, before any async work.
   if(!navigator.clipboard?.writeText){setFallback(true);return}
   try{void navigator.clipboard.writeText(value).then(()=>{if(choose.current===seq)setCopied(true)},()=>{if(choose.current===seq)setFallback(true)})}catch{setFallback(true)}
  }
  const down=(e:PointerEvent)=>{
   if(own(e)){press=undefined;pointers.add(e.pointerId);return}
   if(e.pointerType==='mouse'&&e.button!==0){press=undefined;stop(e);return}
   pointers.add(e.pointerId)
   if(pointers.size>1){press=undefined;e.stopImmediatePropagation();return}
   press={x:e.clientX,y:e.clientY,id:e.pointerId,el:nearestControl(e.target),time:performance.now()}
   e.stopImmediatePropagation()
   if(e.cancelable)e.preventDefault()
  }
  const move=(e:PointerEvent)=>{if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>8)press=undefined;if(!own(e))e.stopImmediatePropagation()}
  const up=(e:PointerEvent)=>{
   pointers.delete(e.pointerId)
   const p=press;press=undefined
   if(own(e))return
   e.stopImmediatePropagation()
   if(p&&p.id===e.pointerId&&p.el===nearestControl(e.target)&&performance.now()-p.time<=500&&pointers.size===0&&Math.hypot(e.clientX-p.x,e.clientY-p.y)<=8){pick(p.el);if(e.cancelable)e.preventDefault()}
  }
  const click=(e:MouseEvent)=>{if(!own(e)){stop(e);if(e.detail===0)pick(nearestControl(e.target))}}
  const key=(e:KeyboardEvent)=>{
   if(e.key==='Escape'){stop(e);choose.current++;setSelected('');setSelectedEntry(undefined);setCopied(false);setFallback(false);setInspect(false);return}
   if(own(e)||e.key==='Tab')return
   if(e.key==='Enter'||e.key===' '){stop(e);if(!e.repeat)pick(nearestControl(e.target));return}
   if(nearestControl(e.target))stop(e)
  }
  const cancel=(e:PointerEvent)=>{pointers.delete(e.pointerId);press=undefined;if(!own(e))e.stopImmediatePropagation()}
  const stopGesture=(e:Event)=>{if(!own(e))e.stopImmediatePropagation()}
  const block=(e:Event)=>{if(!own(e))stop(e)}
  const beforeInput=(e:Event)=>{if(!own(e))stop(e)}
  for(const type of ['touchstart','touchmove','touchend','touchcancel'])window.addEventListener(type,stopGesture,{capture:true,passive:true})
  for(const type of ['contextmenu','auxclick','dblclick','dragstart','submit','cancel','mousedown'])window.addEventListener(type,block,true)
  window.addEventListener('pointerdown',down,true);window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',up,true);window.addEventListener('pointercancel',cancel,true);window.addEventListener('lostpointercapture',cancel,true);window.addEventListener('click',click,true);window.addEventListener('keydown',key,true);window.addEventListener('beforeinput',beforeInput,true)
  return ()=>{for(const type of ['touchstart','touchmove','touchend','touchcancel'])window.removeEventListener(type,stopGesture,true);for(const type of ['contextmenu','auxclick','dblclick','dragstart','submit','cancel','mousedown'])window.removeEventListener(type,block,true);window.removeEventListener('pointerdown',down,true);window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',up,true);window.removeEventListener('pointercancel',cancel,true);window.removeEventListener('lostpointercapture',cancel,true);window.removeEventListener('click',click,true);window.removeEventListener('keydown',key,true);window.removeEventListener('beforeinput',beforeInput,true)}
 },[inspect,target])
 return createPortal(<>
  {inspect&&<div className={styles.overlay} aria-hidden="true">{marks.map(m=><div key={m.key} className={styles.mark} style={{left:m.left,top:m.top,width:m.width,height:m.height}}><span>{m.label}</span></div>)}</div>}
  <div className={styles.toolbar} data-inspector-toolbar data-dock-bottom={dockBottom||undefined}>
   <div className={styles.actions} onPointerDown={e=>{if(e.target instanceof HTMLElement&&e.target.closest('button'))e.preventDefault()}}><Button variant={inspect?'tonal':'outlined'} data-testid="settings.inspector.mode" type="button" aria-pressed={inspect} onClick={()=>{choose.current++;setSelected('');setSelectedEntry(undefined);setCopied(false);setFallback(false);setInspect(v=>!v)}}>{t(inspect?'inspector.interact':'inspector.inspect')}</Button><IconButton className={styles.compactAction} variant="text" icon="chevron-down" data-testid="settings.inspector.move" label={t('inspector.move')} onClick={()=>setDockBottom(v=>!v)}/><IconButton className={styles.compactAction} variant="outlined" icon="close" data-testid="settings.inspector.exit" label={t('inspector.exit')} onClick={onExit}/></div>
   {inspect&&selected&&<div aria-live="polite" className={styles.result}>{selected==='?'?t('inspector.unregistered'):copied?t('inspector.copied'):fallback?t('inspector.copyFallback'):selected}</div>}
   {inspect&&selectedEntry&&<div className={styles.result}><code>{selected}</code><br/><code>{selectedEntry.anchor}</code><br/><code>{selectedEntry.path}</code></div>}
   {inspect&&fallback&&selected!=='?'&&<FloatingLabel caption={t('inspector.reference')}><textarea data-testid="settings.inspector.reference" readOnly value={selected} onFocus={e=>e.currentTarget.select()}/></FloatingLabel>}
  </div>
 </>,target)
}
