import {useLocale} from '../i18n/react'
import {renderMessage,type MessageInput} from '../i18n/message'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../app/Icon'
import { Button, IconButton } from './components'
import styles from './notify.module.css'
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

function useNoticeTarget() {
  // React portals stay attached to this stable element. Moving it between
  // top-layer hosts does not remount (or repeat) the live-region contents.
  const [target] = useState(()=>{
    const node=document.createElement('div')
    node.style.display='contents'
    node.dataset.notificationTarget=''
    return node
  })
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
      if(target.parentElement!==destination)destination.appendChild(target)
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
  },[target])
  return target
}

/** Visible viewport coordinates are relative to the layout viewport. A fixed
 * descendant of the current native modal remains in its top layer; no scroll
 * position inside the modal is used. Outside modals clear actual nav/FAB bounds. */
function useNoticeGeometry(target:HTMLElement,host:React.RefObject<HTMLDivElement|null>,active:boolean){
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
      let availableTop=top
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
      const gap=parseFloat(style.rowGap)||0
      const safeTop=parseFloat(style.scrollPaddingBlockStart)||gap
      const safeBottom=parseFloat(style.scrollPaddingBlockEnd)||gap
      const viewportShare=parseFloat(style.getPropertyValue('--notice-viewport-share'))||.45
      const more=node.querySelector<HTMLElement>('[data-notice-more]')
      const several=node.querySelectorAll('[data-notice-id]').length>1
      // An overflow toggle must leave a full touch target in the scrollport
      // below it, even when the expanded label becomes taller at 200% text.
      const reachable=targetSize+(several?Math.max(targetSize,more?.offsetHeight??0)+gap:0)
      function place(end:number,start:number,minimum:number){
        node.style.setProperty('--notice-bottom-offset',Math.max(0,window.innerHeight-end)+'px')
        node.style.setProperty('--notice-available-height',Math.max(0,end-start)+'px')
        node.style.setProperty('--notice-minimum-height',minimum+'px')
      }
      // QR pixels must remain readable even while a notice overlays the
      // dialog. Choose the larger visible band above/below the code, without
      // moving, scrolling or resizing either. Check the actual CSS cap
      // (45% of viewport and native safe areas), not just raw band height.
      const modal=target.parentElement instanceof HTMLDialogElement?target.parentElement:null
      const code=modal?.querySelector<HTMLElement>('[data-notice-protected]')
      const nextProtected=modal&&code?[modal,code]:[]
      for(const item of protectedNodes)if(!nextProtected.includes(item))resize.unobserve(item)
      for(const item of nextProtected)if(!protectedNodes.includes(item))resize.observe(item)
      protectedNodes=nextProtected
      let protectsCode=false
      if(modal&&code){
        const frame=modal.getBoundingClientRect(),box=code.getBoundingClientRect()
        const codeTop=Math.max(top,frame.top,box.top),codeBottom=Math.min(bottom,frame.bottom,box.bottom)
        if(codeBottom>codeTop&&box.right>left&&box.left<left+width){
          const above=codeTop-top,below=bottom-codeBottom
          const end=above>below?codeTop:bottom,start=above>below?top:codeBottom
          // Compute the exact CSS bound without writing an intermediate
          // height: a candidate followed by fallback can trigger container
          // resize/count feedback and move the overflow button every frame.
          const capacity=Math.min(Math.max(targetSize,height*viewportShare),end-start-safeTop-safeBottom)
          if(capacity>=reachable){
            protectsCode=true
            bottom=end
            availableTop=start
          }
        }
      }
      // In an inadequate QR band, prioritize accessible notice controls.
      // Keep the 45% cap normally; only a short viewport may need enough
      // extra space for +N and one full control. Never exceed the free area.
      place(bottom,availableTop,protectsCode?targetSize:reachable)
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
    const changes=new MutationObserver(schedule)
    changes.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open','hidden','inert','data-map-open','aria-expanded']})
    resize.observe(document.documentElement)
    resize.observe(node)
    window.addEventListener('resize',schedule)
    document.addEventListener('scroll',codeScroll,true)
    window.visualViewport?.addEventListener('resize',schedule)
    window.visualViewport?.addEventListener('scroll',schedule)
    update()
    return ()=>{
      if(pending)cancelAnimationFrame(pending)
      changes.disconnect();positionChanges.disconnect();resize.disconnect();clearPageReservation()
      window.removeEventListener('resize',schedule)
      document.removeEventListener('scroll',codeScroll,true)
      window.visualViewport?.removeEventListener('resize',schedule)
      window.visualViewport?.removeEventListener('scroll',schedule)
    }
  },[active,host,target])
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
  const target=useNoticeTarget()
  const host=useRef<HTMLDivElement>(null),stack=useRef<HTMLDivElement>(null)
  const [count,setCount]=useState(1)
  const [expanded,setExpanded]=useState(false)
  const [focusedId,setFocusedId]=useState<number|null>(null)
  const [overflowing,setOverflowing]=useState(false)
  const positions=useRef(new Map<number,number>())
  const listId=useId()
  useNoticeGeometry(target,host,queue.length>0)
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
      if(selected>=heights.length)setExpanded(false)
      const needed=heights.slice(-selected).reduce((a,b)=>a+b,0)+Math.max(0,selected-1)*gap+(selected<heights.length?(indicator?.offsetHeight??(parseFloat(getComputedStyle(node).getPropertyValue('--target'))||48))+gap:0)
      setOverflowing(needed>max)
    }
    const observer=new ResizeObserver(measure)
    observer.observe(node);observer.observe(list)
    for(const card of list.querySelectorAll('[data-notice-id]'))observer.observe(card)
    const indicator=node.querySelector('[data-notice-more]');if(indicator)observer.observe(indicator)
    measure()
    return ()=>observer.disconnect()
  },[queue])
  const hidden=Math.max(0,queue.length-count)
  const focusedHidden=focusedId!==null&&queue.slice(0,hidden).some(n=>n.id===focusedId)
  const showingAll=(expanded||focusedHidden)&&hidden>0
  useLayoutEffect(()=>{
    const next=new Map<number,number>()
    const old=positions.current
    const cards=stack.current?.querySelectorAll<HTMLElement>('[data-notice-visible="true"]')??[]
    const animate=old.size>queue.length&&!hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches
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
  },[queue,hidden,showingAll,focusedHidden])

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
    <div ref={host} className={styles.host} data-notification-host hidden={!queue.length} data-expanded={showingAll}
      onFocusCapture={event=>{const card=(event.target as HTMLElement).closest<HTMLElement>('[data-notice-id]');setFocusedId(card?Number(card.dataset.noticeId):null)}}
      onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocusedId(null)}}>
      {!!hidden&&<Button data-notice-more variant="secondary" className={styles.more} aria-expanded={showingAll} aria-controls={listId}
        aria-label={showingAll?t('notice.collapse'):t('notice.moreAria',{count:hidden})} onClick={()=>setExpanded(value=>!value)}>{showingAll?t('notice.collapseShort'):`+${hidden}`}</Button>}
      <div id={listId} ref={stack} className={styles.stack} data-notice-stack data-expanded={showingAll} data-scrollable={showingAll||overflowing}>
        {[...queue].reverse().map((notice,index)=><NoticeCard key={notice.id} notice={notice} visible={showingAll||index<count} expanded={showingAll} scrollRoot={stack} dismiss={dismiss}/>)}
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
