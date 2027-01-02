import {useCallback,useLayoutEffect,useRef,type ReactNode} from 'react'
import type {SectionId} from './navigation'
import type {NavigationSelection} from './navigationFrame'
import {SectionSkeleton} from '../ui/SectionSkeleton'
import styles from './App.module.css'

/** Only animate the bounded set of top-level blocks present at actual
 * activation (or first completed read), never elements added by a filter. */
function animateArrival(root:HTMLElement){
  const tokens=getComputedStyle(root)
  const duration=parseFloat(tokens.getPropertyValue('--motion-appear'))
  const step=parseFloat(tokens.getPropertyValue('--motion-section-stagger'))
  if(!Number.isFinite(duration)||!Number.isFinite(step))return []
  const viewport=window.visualViewport?.height??window.innerHeight
  const blocks:HTMLElement[]=[]
  function collect(parent:HTMLElement,depth=0){
    let inspected=0
    for(const element of parent.children){
      if(blocks.length===5||inspected++===24)break
      if(!(element instanceof HTMLElement)||element.matches('dialog,[hidden],[data-section-placeholder]'))continue
      const box=element.getBoundingClientRect()
      if(!box.height||box.bottom<0||box.top>viewport)continue
      // Don't promote a large list/chart collection to one moving layer.
      // Descend into its first visible blocks, still with the same small cap.
      if(box.height>viewport&&depth<3){collect(element,depth+1);continue}
      if(box.height<=viewport)blocks.push(element)
    }
  }
  collect(root)
  return blocks.map((element,index)=>element.animate([{transform:'translateY(var(--motion-section-offset))',opacity:.85},{transform:'none',opacity:1}],{
      duration,delay:index*step,easing:'ease-out',fill:'backwards'
    }))
}

export function SectionPanel({id,visible,motion,blocked,label,onRetain,children}:{id:SectionId;visible:boolean;motion:NavigationSelection['motion'];blocked:boolean;label:string;onRetain:(node:HTMLDivElement|null)=>void;children:ReactNode}){
  const panel=useRef<HTMLDivElement>(null)
  const attach=useCallback((node:HTMLDivElement|null)=>{panel.current=node;onRetain(node)},[onRetain])
  useLayoutEffect(()=>{
    const host=panel.current
    if(!visible||!host)return
    const media=window.matchMedia('(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)')
    let animations:Animation[]=[]
    let stopped=false
    const observer=new MutationObserver(attempt)
    function cancel(){
      stopped=true;observer.disconnect()
      for(const animation of animations)animation.cancel()
      animations=[]
      // The existing section-level CSS transition must also yield to an
      // interaction immediately; never keep a moving hit target.
      for(const animation of host?.getAnimations?.()??[])animation.cancel()
    }
    function attempt(){
      if(stopped)return
      if(media.matches){cancel();return}
      const root=Array.from(host!.querySelectorAll<HTMLElement>('[data-section-content][data-section-ready="true"]')).find(el=>el.getClientRects().length>0)
      if(!root)return
      observer.disconnect()
      stopped=true
      if(typeof root.animate==='function')animations=animateArrival(root)
    }
    // A newly mounted screen may still be awaiting its first IndexedDB read.
    // Observe only until the first committed usable content for this activation.
    observer.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['data-section-ready']})
    attempt()
    media.addEventListener('change',cancel)
    host.addEventListener('pointerdown',cancel,true)
    host.addEventListener('focusin',cancel,true)
    host.addEventListener('keydown',cancel,true)
    return ()=>{
      cancel();media.removeEventListener('change',cancel)
      host.removeEventListener('pointerdown',cancel,true);host.removeEventListener('focusin',cancel,true);host.removeEventListener('keydown',cancel,true)
    }
  },[visible])
  return <div ref={attach} className={styles.screenTransition} hidden={!visible} inert={blocked||!visible} data-no-swipe={blocked||undefined} data-section={id} data-section-motion={visible?motion:undefined}>
    <SectionSkeleton section={id} label={label} testId="section-data-skeleton" className={styles.sectionDataSkeleton}/>
    {children}
  </div>
}
