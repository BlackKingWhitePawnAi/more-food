import {useLocale} from '../i18n/react'
import {renderMessage,type MessageInput} from '../i18n/message'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../app/Icon'
import { Button, IconButton } from './components'
import styles from './notify.module.css'
import {chooseNoticePlacement,type NoticeRect} from './notificationPlacement'
import { enqueueNotice, visibleNoticeCount, NOTICE_DURATION, type Notice, type NoticeAction, type NotificationTone } from './notificationQueue'
export type { NotificationTone, NoticeAction } from './notificationQueue'

type Notify = (message:MessageInput, tone?:NotificationTone, action?:NoticeAction)=>void
const NotifyContext = createContext<Notify | undefined>(undefined)

export function useNotify(): Notify {
  const notify=useContext(NotifyContext)
  if(!notify) throw new Error('useNotify must be used inside NotifyProvider')
  return notify
}

/** Use modal state, rather than document order: modal top-layer order is open order. */
function isModal(dialog: HTMLDialogElement): boolean {
  try { return dialog.isConnected && dialog.matches(':modal') }
  catch { return dialog.isConnected && dialog.open }
}

function useNoticeTarget(onMove:()=>void) {
  // React portals stay attached to this stable element. Moving it between
  // top-layer hosts does not remount (or repeat) the live-region contents.
  const [target] = useState(()=>{
    const node=document.createElement('div')
    node.style.display='contents'
    node.dataset.notificationTarget=''
    return node
  })
  const [destination,setDestination]=useState<HTMLElement|null>(null)
  useLayoutEffect(()=>{
    let stack=Array.from(document.querySelectorAll<HTMLDialogElement>('dialog[open]')).filter(isModal)
    function opened(dialog:HTMLDialogElement){
      stack=stack.filter(item=>item!==dialog)
      if(isModal(dialog))stack.push(dialog)
    }
    function refresh(){
      stack=stack.filter(isModal)
      const focused=document.activeElement?.closest<HTMLDialogElement>('dialog')
      // Native modal autofocus/focus trapping identifies the active dialog even
      // if reversed DOM order or a dialog was opened before observation.
      if(focused&&isModal(focused))opened(focused)
      const destination=stack.at(-1)??document.body
      if(target.parentElement!==destination){destination.appendChild(target);setDestination(destination);onMove()}
    }
    const observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==='attributes'&&record.target instanceof HTMLDialogElement){
          if(record.oldValue===null)opened(record.target)
          else if(!record.target.open)stack=stack.filter(item=>item!==record.target)
        }else if(record.type==='childList'){
          for(const node of record.addedNodes){
            if(node instanceof HTMLDialogElement&&isModal(node))opened(node)
            if(node instanceof Element&&node!==target){
              for(const dialog of node.querySelectorAll<HTMLDialogElement>('dialog[open]'))if(isModal(dialog))opened(dialog)
            }
          }
        }
      }
      refresh()
    })
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open'],attributeOldValue:true})
    document.addEventListener('focusin',refresh)
    document.addEventListener('close',refresh,true)
    refresh()
    return ()=>{
      observer.disconnect()
      document.removeEventListener('focusin',refresh)
      document.removeEventListener('close',refresh,true)
      target.remove()
    }
  },[target,onMove])
  return {target,destination}
}

/** Visible viewport coordinates are relative to the layout viewport. A fixed
 * descendant of the current native modal remains in its top layer; no scroll
 * position inside the modal is used. Outside modals clear actual nav/FAB bounds. */
function useNoticeGeometry(target:HTMLElement,host:React.RefObject<HTMLDivElement|null>,active:boolean,expandedHost:HTMLElement|null,queueLength:number,onPhysicalUnavailable:()=>void){
  const [mode,setMode]=useState<'full'|'compact'|'deferred'>('full')
  const expandedRef=useRef(expandedHost),scheduleRef=useRef<()=>void>(()=>{})
  useLayoutEffect(()=>{expandedRef.current=expandedHost;scheduleRef.current()},[expandedHost,queueLength])
  useLayoutEffect(()=>{
    if(!active||!host.current)return
    const node=host.current
    let pending=0
    const observed=new Set<Element>()
    const resize=new ResizeObserver(schedule)
    let protectedNodes:HTMLElement[]=[]
    const positionChanges=new MutationObserver(schedule)
    const root=document.documentElement
    function clearPageReservation(){
      root.removeAttribute('data-notice-page-reserved')
      for(const key of ['--notice-page-extra','--notice-page-bottom'])root.style.removeProperty(key)
    }
    function update(){
      pending=0
      const vv=window.visualViewport
      const top=vv?.offsetTop??0,height=vv?.height??window.innerHeight
      let left=vv?.offsetLeft??0,width=vv?.width??window.innerWidth
      let bottom=top+height
      const availableTop=top
      const inPage=target.parentElement===document.body
      const main=inPage?document.querySelector<HTMLElement>('#main-content'):null
      if(main&&!main.closest('[data-map-open=true]')){
        if(!observed.has(main)){observed.add(main);resize.observe(main)}
        const bounds=main.getBoundingClientRect()
        const right=Math.min(left+width,bounds.right)
        left=Math.max(left,bounds.left);width=Math.max(0,right-left)
      }
      if(inPage){
        for(const item of document.querySelectorAll<HTMLElement>('aside:has(nav[data-testid="main-navigation"]),[data-operation-fab],[data-ready-group-fab]')){
          if(!observed.has(item)){observed.add(item);resize.observe(item);positionChanges.observe(item,{attributes:true,attributeFilter:['style','class','data-constrained']})}
          const box=item.getBoundingClientRect()
          // Desktop rail is full-height, not a bottom obstruction.
          const style=getComputedStyle(item)
          const bottomControl=item.matches('[data-operation-fab],[data-ready-group-fab]')||style.position==='fixed'
          if(bottomControl&&box.width&&box.height&&box.top>top&&box.top<bottom&&style.visibility!=='hidden')bottom=box.top
        }
      }
      node.style.setProperty('--notice-viewport-left',left+'px')
      node.style.setProperty('--notice-viewport-width',width+'px')
      node.style.setProperty('--notice-viewport-top',top+'px')
      node.style.setProperty('--notice-viewport-height',height+'px')
      const style=getComputedStyle(node)
      const targetSize=parseFloat(style.getPropertyValue('--target'))||48
      const gap=parseFloat(style.getPropertyValue('--space-2'))||0
      const safeTop=parseFloat(style.scrollPaddingBlockStart)||gap
      const safeBottom=parseFloat(style.scrollPaddingBlockEnd)||gap
      const viewportShare=parseFloat(style.getPropertyValue('--notice-viewport-share'))||.45
      const more=node.querySelector<HTMLElement>('[data-notice-more]')
      const explicit=expandedRef.current!==null&&expandedRef.current===target.parentElement
      const several=node.querySelectorAll('[data-notice-id]').length>1
      // An overflow toggle must leave a full touch target in the scrollport
      // below it, even when the expanded label becomes taller at 200% text.
      const reachable=targetSize+(several?Math.max(targetSize,explicit?more?.offsetHeight??0:0)+gap:0)
      function place(end:number,start:number,minimum:number){
        node.style.setProperty('--notice-bottom-offset',Math.max(0,window.innerHeight-end)+'px')
        node.style.setProperty('--notice-available-height',Math.max(0,end-start)+'px')
        node.style.setProperty('--notice-minimum-height',minimum+'px')
      }
      const modal=target.parentElement instanceof HTMLDialogElement?target.parentElement:null
      const nextProtected=modal?[modal,...Array.from(modal.children).filter((item):item is HTMLElement=>item instanceof HTMLElement&&item!==target)]:[]
      for(const item of protectedNodes)if(!nextProtected.includes(item))resize.unobserve(item)
      for(const item of nextProtected)if(!protectedNodes.includes(item))resize.observe(item)
      protectedNodes=nextProtected
      if(modal){
        const safeLeft=parseFloat(style.scrollPaddingInlineStart)||gap
        const safeRight=parseFloat(style.scrollPaddingInlineEnd)||gap
        const view={left:left+safeLeft,right:left+width-safeRight,top:top+safeTop,bottom:bottom-safeBottom}
        const frame=modal.getBoundingClientRect()
        // A modal scrollport may contain hundreds of controls; only the
        // physically visible portion can collide with the passive overlay.
        const obstacles:NoticeRect[]=[]
        const controls=modal.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],summary,label,[role=button],[role=option],[role=checkbox],[role=slider],[role=menuitem],[role=switch],[role=radio],[role=combobox],[role=link],[contenteditable=true],[tabindex]:not([tabindex="-1"]),[data-notice-protected],video')
        for(const control of controls){
          if(target.contains(control)||control.closest('[hidden],[inert],dialog:not([open])'))continue
          const box=control.getBoundingClientRect()
          if(!box.width||!box.height||box.bottom<=Math.max(frame.top,view.top)||box.top>=Math.min(frame.bottom,view.bottom)||box.right<=Math.max(frame.left,view.left)||box.left>=Math.min(frame.right,view.right)||getComputedStyle(control).visibility==='hidden')continue
          let rect={left:Math.max(frame.left,box.left),right:Math.min(frame.right,box.right),top:Math.max(frame.top,box.top),bottom:Math.min(frame.bottom,box.bottom)}
          for(let parent=control.parentElement;parent&&parent!==modal;parent=parent.parentElement){
            const css=getComputedStyle(parent)
            if(!/(auto|scroll|hidden|clip)/.test(css.overflowX+' '+css.overflowY))continue
            const bounds=parent.getBoundingClientRect()
            rect={left:Math.max(rect.left,bounds.left),right:Math.min(rect.right,bounds.right),top:Math.max(rect.top,bounds.top),bottom:Math.min(rect.bottom,bounds.bottom)}
          }
          if(rect.right>rect.left&&rect.bottom>rect.top)obstacles.push(rect)
        }
        const maxWidth=parseFloat(style.getPropertyValue('--size-compact-dialog'))||width
        const preferred=Math.min(height*viewportShare,Math.min(3,node.querySelectorAll('[data-notice-id]').length)*(targetSize+gap*2)+gap)
        const placement=chooseNoticePlacement(view,frame,obstacles,maxWidth,Math.max(reachable,preferred),reachable+gap,targetSize,gap)
        const physicallyUnavailable=view.right-view.left<targetSize||view.bottom-view.top<targetSize
        if(physicallyUnavailable&&explicit)onPhysicalUnavailable()
        setMode(placement.mode)
        // Explicit expansion may cover the dialog (like any opened popup).
        // The compact disclosure itself is placed only in a measured free gap.
        const rect=explicit&&!physicallyUnavailable&&placement.mode!=='full'?view:placement.rect
        const edge=explicit&&!physicallyUnavailable&&placement.mode!=='full'?'top':placement.edge
        node.setAttribute('data-notice-edge',edge)
        node.style.setProperty('--notice-top-offset',rect.top+'px')
        node.style.setProperty('--notice-placement-left',(rect.left+rect.right)/2+'px')
        node.style.setProperty('--notice-placement-width',Math.min(maxWidth,rect.right-rect.left)+'px')
        place(rect.bottom+safeBottom,rect.top-safeTop,explicit?reachable:placement.mode==='compact'?targetSize:reachable)
      }else{
        setMode('full')
        node.setAttribute('data-notice-edge','bottom')
        node.style.removeProperty('--notice-top-offset')
        node.style.removeProperty('--notice-placement-left')
        node.style.removeProperty('--notice-placement-width')
        place(bottom,availableTop,reachable)
      }
      // The stable portal is already in the active native modal's top layer.
      // Keep the fixed overlay out of its layout: a notification must never
      // resize the modal or its scrollport, even when the queue grows.
      if(inPage&&main&&!main.closest('[data-map-open=true]')){
        const edge=node.getBoundingClientRect().top
        root.style.setProperty('--notice-page-extra',Math.max(0,bottom-edge)+'px')
        root.style.setProperty('--notice-page-bottom',Math.max(0,window.innerHeight-edge)+'px')
        root.setAttribute('data-notice-page-reserved','')
      // Preserve the last document reserve while a native modal is open.
      // Removing body padding during the top-layer transition can move the
      // background scroll anchor even though root overflow is locked.
      }else if(inPage)clearPageReservation()
    }
    function schedule(){if(!pending)pending=requestAnimationFrame(update)}
    function codeScroll(event:Event){
      if(event.target instanceof Node&&protectedNodes[0]?.contains(event.target))schedule()
    }
    const changes=new MutationObserver(records=>{
      // The overlay's own style/count animations are not changes to modal
      // controls. Its measured dimensions are already observed separately.
      if(records.some(record=>!target.contains(record.target)&&(record.attributeName!=='style'||target.parentElement instanceof HTMLDialogElement&&target.parentElement.contains(record.target))))schedule()
    })
    changes.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','inert','data-map-open','aria-expanded','disabled','class','style']})
    scheduleRef.current=schedule
    resize.observe(document.documentElement)
    resize.observe(node)
    window.addEventListener('resize',schedule)
    document.addEventListener('scroll',codeScroll,true)
    document.addEventListener('focusin',schedule)
    window.visualViewport?.addEventListener('resize',schedule)
    window.visualViewport?.addEventListener('scroll',schedule)
    update()
    return ()=>{
      scheduleRef.current=()=>{}
      if(pending)cancelAnimationFrame(pending)
      changes.disconnect();positionChanges.disconnect();resize.disconnect();clearPageReservation()
      window.removeEventListener('resize',schedule)
      document.removeEventListener('scroll',codeScroll,true)
      document.removeEventListener('focusin',schedule)
      window.visualViewport?.removeEventListener('resize',schedule)
      window.visualViewport?.removeEventListener('scroll',schedule)
    }
  },[active,host,target,onPhysicalUnavailable])
  return mode
}

function NoticeCard({notice,visible,expanded,scrollRoot,dismiss}:{
  notice:Notice;visible:boolean;expanded:boolean;scrollRoot:React.RefObject<HTMLDivElement|null>;dismiss:(id:number)=>void
}){
  const {t}=useLocale()
  const [hovered,setHovered]=useState(false)
  const [focused,setFocused]=useState(false)
  const [intersecting,setIntersecting]=useState(false)
  const [actionPending,setActionPending]=useState(false)
  const selecting=useRef(false)
  const element=useRef<HTMLDivElement>(null)
  const messageId=useId()
  const remaining=useRef(NOTICE_DURATION)
  const close=useCallback(()=>dismiss(notice.id),[dismiss,notice.id])
  useLayoutEffect(()=>{
    if(!expanded||!visible||!element.current||!scrollRoot.current)return
    const card=element.current,root=scrollRoot.current
    const measure=()=>{
      const bounds=card.getBoundingClientRect(),clip=root.getBoundingClientRect()
      // A sliver peeking outside the scrollport is not a readable notice,
      // including very tall text where a 50% intersection is impossible.
      const overlap=Math.min(bounds.bottom,clip.bottom)-Math.max(bounds.top,clip.top)
      setIntersecting(overlap>0&&overlap>=Math.min(bounds.height,clip.height)/2)
    }
    const observer=new IntersectionObserver(measure,{root,threshold:[0,.25,.5,.75,1]})
    const resize=new ResizeObserver(measure)
    observer.observe(card);resize.observe(root);resize.observe(card)
    root.addEventListener('scroll',measure,{passive:true})
    return ()=>{observer.disconnect();resize.disconnect();root.removeEventListener('scroll',measure);setIntersecting(false)}
  },[expanded,visible,scrollRoot])
  useEffect(()=>{
    if(!visible||expanded&&!intersecting||hovered||focused||actionPending||notice.tone==='error')return
    const start=performance.now()
    const timeout=window.setTimeout(close,remaining.current)
    return ()=>{window.clearTimeout(timeout);remaining.current=Math.max(0,remaining.current-(performance.now()-start))}
  },[visible,expanded,intersecting,hovered,focused,actionPending,notice.tone,close])
  // Outside modal overlays the surface remains click-through; geometric
  // hover pauses its own countdown regardless of the chosen hit layer.
  useEffect(()=>{
    if(!visible)return
    const move=(event:PointerEvent)=>{
      if(event.pointerType!=='mouse')return
      const rect=element.current?.getBoundingClientRect(),clip=scrollRoot.current?.getBoundingClientRect()
      setHovered(Boolean(rect&&clip&&event.clientX>=Math.max(rect.left,clip.left)&&event.clientX<=Math.min(rect.right,clip.right)&&event.clientY>=Math.max(rect.top,clip.top)&&event.clientY<=Math.min(rect.bottom,clip.bottom)))
    }
    const leave=()=>setHovered(false)
    document.addEventListener('pointermove',move)
    document.documentElement.addEventListener('pointerleave',leave)
    return ()=>{document.removeEventListener('pointermove',move);document.documentElement.removeEventListener('pointerleave',leave);setHovered(false);setFocused(false)}
  },[visible,scrollRoot])

  async function selectAction(){
    const action=notice.action
    if(!action||selecting.current)return
    selecting.current=true;setActionPending(true)
    try{
      const outcome=await action.onSelect()
      if(outcome!==false&&action.dismissOnSelect)close()
    }finally{
      selecting.current=false;setActionPending(false)
    }
  }
  return <div ref={element} className={`${styles.notice} ${styles[notice.tone]}`} data-glass-surface data-notice-id={notice.id} data-notice-visible={visible}
    inert={!visible} aria-hidden={!visible||undefined}
    onFocusCapture={()=>setFocused(true)} onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(false)}}>
    <span className={styles.icon}><Icon name={notice.tone==='success'?'check':notice.tone==='error'?'error':'info'} size={22}/></span>
    <div id={messageId} className={styles.message} aria-hidden="true">{renderMessage(t,notice.message)}</div>
    {notice.action&&<IconButton data-testid="shared.notice.action" icon={notice.action.icon??'chevron'} label={renderMessage(t,notice.action.label)} aria-describedby={messageId} className={styles.action} disabled={actionPending} aria-busy={actionPending||undefined} onClick={()=>void selectAction()}/>}
    <IconButton data-testid="shared.notice.close" icon="close" label={t('notice.close')} aria-describedby={messageId} className={styles.dismiss} onClick={close}/>
  </div>
}

function NoticeHost({queue,dismiss}:{queue:Notice[];dismiss:(id:number)=>void}){
  const {t}=useLocale()
  const [expandedHost,setExpandedHost]=useState<HTMLElement|null>(null)
  const [focusedId,setFocusedId]=useState<number|null>(null)
  const onHostMove=useCallback(()=>{setExpandedHost(null);setFocusedId(null)},[])
  const {target,destination}=useNoticeTarget(onHostMove)
  const expanded=expandedHost!==null&&expandedHost===destination
  const host=useRef<HTMLDivElement>(null),stack=useRef<HTMLDivElement>(null)
  const [count,setCount]=useState(1)
  const [overflowing,setOverflowing]=useState(false)
  const positions=useRef(new Map<number,number>())
  const listId=useId()
  const previousModalFocus=useRef<HTMLElement|null>(null)
  const restoreModalFocus=useCallback(()=>{
    const modal=target.parentElement
    const previous=previousModalFocus.current
    const fallback=previous&&modal?.contains(previous)&&previous.isConnected&&!previous.matches(':disabled')&&!previous.closest('[hidden],[inert]')
      ?previous:modal?.querySelector<HTMLElement>('h2[tabindex],button:not(:disabled),input:not(:disabled)')
    fallback?.focus({preventScroll:true})
  },[target])
  const onPhysicalUnavailable=useCallback(()=>{
    if(host.current?.contains(document.activeElement))restoreModalFocus()
    setExpandedHost(null)
  },[restoreModalFocus])
  const mode=useNoticeGeometry(target,host,queue.length>0,expandedHost,queue.length,onPhysicalUnavailable)
  useEffect(()=>{
    const remember=(event:FocusEvent)=>{
      const node=event.target
      if(node instanceof HTMLElement&&!target.contains(node)&&node.closest('dialog:modal'))previousModalFocus.current=node
    }
    document.addEventListener('focusin',remember)
    return ()=>document.removeEventListener('focusin',remember)
  },[target])
  useLayoutEffect(()=>{
    const node=host.current, list=stack.current
    if(!node||!list||!queue.length)return
    const measure=()=>{
      const heights=Array.from(list.querySelectorAll<HTMLElement>('[data-notice-id]')).reverse().map(card=>card.offsetHeight)
      const gap=parseFloat(getComputedStyle(list).rowGap)||0
      const max=parseFloat(getComputedStyle(node).maxHeight)||0
      const indicator=node.querySelector<HTMLElement>('[data-notice-more]')
      const selected=visibleNoticeCount(heights,max,gap,indicator?.offsetHeight??(parseFloat(getComputedStyle(node).getPropertyValue('--target'))||48))
      setCount(selected)
      if(selected>=heights.length&&mode==='full')setExpandedHost(null)
      const needed=heights.slice(-selected).reduce((a,b)=>a+b,0)+Math.max(0,selected-1)*gap+(selected<heights.length?(indicator?.offsetHeight??(parseFloat(getComputedStyle(node).getPropertyValue('--target'))||48))+gap:0)
      setOverflowing(needed>max)
    }
    let measureFrame=0
    const observer=new ResizeObserver(()=>{if(!measureFrame)measureFrame=requestAnimationFrame(()=>{measureFrame=0;measure()})})
    observer.observe(node);observer.observe(list)
    for(const card of list.querySelectorAll('[data-notice-id]'))observer.observe(card)
    const indicator=node.querySelector('[data-notice-more]');if(indicator)observer.observe(indicator)
    measure()
    return ()=>{if(measureFrame)cancelAnimationFrame(measureFrame);observer.disconnect()}
  },[queue,mode])
  const visibleCount=mode==='full'?count:0
  const hidden=Math.max(0,queue.length-visibleCount)
  const focusedHidden=focusedId!==null&&queue.slice(0,hidden).some(n=>n.id===focusedId)
  const showingAll=(expanded||mode==='full'&&focusedHidden)&&hidden>0
  const compactMode=mode==='compact'
  const latest=queue.at(-1)
  const compactMessage=compactMode&&latest?renderMessage(t,latest.message):undefined
  useLayoutEffect(()=>{
    if(mode==='full'||expanded||focusedId===null)return
    // A passive resize cannot silently turn a focused card into an overlay
    // that covers form controls. Retain focus on the disclosure or restore
    // the previous modal focus if no physical touch target fits.
    // A dismissed card can leave its focusedId queued for one render.
    // Never steal a real form focus that has already moved in the meantime.
    const active=document.activeElement
    if(queue.some(notice=>notice.id===focusedId)&&(active===document.body||active===null||host.current?.contains(active))){
      if(mode==='compact')host.current?.querySelector<HTMLElement>('[data-notice-more]')?.focus({preventScroll:true})
      else restoreModalFocus()
    }
    queueMicrotask(()=>setFocusedId(current=>current===focusedId?null:current))
  },[mode,expanded,focusedId,restoreModalFocus,queue])
  useLayoutEffect(()=>{
    const next=new Map<number,number>()
    const old=positions.current
    const cards=stack.current?.querySelectorAll<HTMLElement>('[data-notice-visible="true"]')??[]
    const animate=target.parentElement===document.body&&old.size>queue.length&&!hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches
    for(const card of cards){
      const id=Number(card.dataset.noticeId),y=card.getBoundingClientRect().top
      const previous=old.get(id)
      next.set(id,y)
      if(animate&&previous!==undefined&&previous<y){
        const duration=parseFloat(getComputedStyle(card).getPropertyValue('--motion-appear'))
        card.animate([{transform:`translateY(${previous-y}px)`},{transform:'none'}],{duration,easing:'ease-out'})
      }
    }
    positions.current=next
    if(focusedHidden&&stack.current&&document.activeElement instanceof HTMLElement){
      const active=document.activeElement
      if(stack.current.contains(active)){
        const bounds=stack.current.getBoundingClientRect(),button=active.getBoundingClientRect()
        if(button.bottom>bounds.bottom)stack.current.scrollTop+=button.bottom-bounds.bottom
        if(button.top<bounds.top)stack.current.scrollTop-=bounds.top-button.top
      }
    }
  },[queue,hidden,showingAll,focusedHidden,target])

  useEffect(()=>{
    if(!showingAll)return
    const collapse=(event:KeyboardEvent)=>{
      if(event.key!=='Escape'||target.parentElement===document.body||target.parentElement!==destination)return
      event.preventDefault();event.stopImmediatePropagation();setExpandedHost(null)
      host.current?.querySelector<HTMLElement>('[data-notice-more]')?.focus({preventScroll:true})
    }
    document.addEventListener('keydown',collapse,true)
    return ()=>document.removeEventListener('keydown',collapse,true)
  },[showingAll,target,destination])
  return createPortal(<>
    {/* Append individual keyed children instead of replacing the entire live
        message; neither rearrangement nor a hidden row becoming visible is a
        new announcement. Permanent regions exist before the first notice. */}
    <div className={styles.srOnly} role={queue.some(n=>n.tone!=='error')?'status':undefined} aria-live="polite" aria-atomic="false" aria-relevant="additions" data-live-polite>
      {queue.filter(n=>n.tone!=='error').map(n=><div key={n.id}>{renderMessage(t,n.message)}</div>)}
    </div>
    <div className={styles.srOnly} role={queue.some(n=>n.tone==='error')?'alert':undefined} aria-live="assertive" aria-atomic="false" aria-relevant="additions" data-live-assertive>
      {queue.filter(n=>n.tone==='error').map(n=><div key={n.id}>{renderMessage(t,n.message)}</div>)}
    </div>
    <div ref={host} className={styles.host} data-notification-host hidden={!queue.length} data-expanded={showingAll} data-placement={mode}
      onFocusCapture={event=>{const card=(event.target as HTMLElement).closest<HTMLElement>('[data-notice-id]');setFocusedId(card?Number(card.dataset.noticeId):null)}}
      onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocusedId(null)}}>
      {!!hidden&&<Button data-notice-more data-testid="shared.notice.expand" variant="secondary" className={styles.more} data-notice-tone={compactMode&&!showingAll?latest?.tone:undefined} data-glass-surface={compactMode&&!showingAll||undefined} title={!showingAll?compactMessage:undefined} aria-description={!showingAll?compactMessage:undefined} aria-expanded={showingAll} aria-controls={listId}
        aria-label={showingAll?t('notice.collapse'):t('notice.moreAria',{count:hidden})} onClick={()=>{setExpandedHost(showingAll?null:destination);if(showingAll)setFocusedId(null)}}>{showingAll?t('notice.collapseShort'):compactMode?<><Icon name={latest?.tone==='error'?'error':latest?.tone==='success'?'check':'info'} size={20}/><span className={styles.compactMessage}>{compactMessage}</span><span>{hidden>1?`+${hidden}`:''}</span></>:`+${hidden}`}</Button>}
      <div id={listId} ref={stack} className={styles.stack} data-notice-stack data-expanded={showingAll} data-scrollable={showingAll||overflowing}>
        {[...queue].reverse().map((notice,index)=><NoticeCard key={notice.id} notice={notice} visible={showingAll||index<visibleCount} expanded={showingAll} scrollRoot={stack} dismiss={dismiss}/>)}
      </div>
    </div>
  </>,target)
}

export function NotifyProvider({ children }: {children:ReactNode}) {
  const [queue,setQueue]=useState<Notice[]>([])
  const counter=useRef(0)
  const notify=useCallback<Notify>((message,tone='success',action)=>{
    const trimmed=typeof message==='string'?message.trim():message
    if(typeof trimmed==='string'&&!trimmed)return
    const notice={id:++counter.current,message:trimmed,tone,action}
    setQueue(current=>enqueueNotice(current,notice))
  },[])
  const dismiss=useCallback((id:number)=>setQueue(current=>current.filter(item=>item.id!==id)),[])
  return <NotifyContext.Provider value={notify}>
    {children}
    <NoticeHost queue={queue} dismiss={dismiss}/>
  </NotifyContext.Provider>
}
