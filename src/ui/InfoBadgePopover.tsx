import {useLocale} from '../i18n/react'
import {useEffect,useId,useRef,useState,type ReactNode} from 'react'
import {Icon} from '../app/Icon'
import {Badge} from './components'
import styles from './InfoBadgePopover.module.css'

/** Clickable badge disclosure independent of hover, using the browser's
 * non-modal top layer for Escape and light dismiss. */
export function InfoBadgePopover({label,children,variant='badge'}:{label:string;children:ReactNode;variant?:'badge'|'question'}){
  const {locale,t}=useLocale()
  const id=useId(),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null)
  const [open,setOpen]=useState(false)
  useEffect(()=>{
    const node=panel.current,anchor=trigger.current
    if(!node||!anchor)return
    function position(){
      if(!node||!anchor||!node.matches(':popover-open'))return
      const viewport=window.visualViewport
      const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0
      const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight
      const edge=8,gap=8,rect=anchor.getBoundingClientRect()
      if(rect.bottom<top||rect.top>top+height){node.hidePopover();return}
      node.style.maxWidth=Math.max(1,Math.min(340,width-2*edge))+'px'
      const above=Math.max(0,rect.top-top-gap-edge),below=Math.max(0,top+height-rect.bottom-gap-edge)
      node.style.maxHeight=Math.max(1,height-2*edge)+'px'
      const natural=node.getBoundingClientRect().height
      const useAbove=natural<=above||above>=below
      node.style.maxHeight=Math.max(1,useAbove?above:below)+'px'
      const box=node.getBoundingClientRect()
      node.style.left=Math.max(left+edge,Math.min(rect.left+(rect.width-box.width)/2,left+width-box.width-edge))+'px'
      node.style.top=(useAbove?rect.top-gap-box.height:rect.bottom+gap)+'px'
    }
    if(node.matches(':popover-open'))position()
    const toggle=()=>{const visible=node.matches(':popover-open');setOpen(visible);if(visible)position()}
    node.addEventListener('toggle',toggle)
    window.addEventListener('resize',position)
    window.addEventListener('scroll',position,true)
    window.visualViewport?.addEventListener('resize',position)
    window.visualViewport?.addEventListener('scroll',position)
    return ()=>{node.removeEventListener('toggle',toggle);window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);window.visualViewport?.removeEventListener('resize',position);window.visualViewport?.removeEventListener('scroll',position)}
  },[locale])
  return <><button data-testid="shared.info.open" ref={trigger} type="button" className={variant==='question'?styles.question:styles.trigger} popoverTarget={id} aria-expanded={open} aria-controls={id} aria-label={t('popover.explanation',{label})}>{variant==='question'?<Icon name="question" size={20}/>:<Badge tone="info" icon="info">{label}</Badge>}</button>
    <div ref={panel} id={id} popover="auto" role="note" tabIndex={0} aria-label={t('popover.explanation',{label})} className={styles.popover}>{children}</div></>
}
