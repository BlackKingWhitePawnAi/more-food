import {useLocale} from '../i18n/react'
import {message} from '../i18n/message'
import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import type {OperationLocation} from '../app/operations'
import {useOperationSnapshot} from '../app/operations'
import {hasPendingAppOperation} from '../app/updateGuard'
import {Icon} from '../app/Icon'
import {Button,Badge,IconButton} from './components'
import {useNotify} from './notify'
import {useQuestion} from './QuestionDialog'
import styles from './OperationFab.module.css'

export function OperationFab({onResume,disabled}:{onResume:(section:OperationLocation,id:string)=>void;disabled?:boolean}){
  const {t}=useLocale()
  const store=useOperationSnapshot(),items=store.minimized(),notify=useNotify()
  const [expanded,setExpanded]=useState(false)
  const ask=useQuestion(),asking=useRef(false)
  const [offset,setOffset]=useState(0)
  const panelId=useId(),host=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null)
  const hasItems=items.length>0
  // Keep the last page controls reachable above the actual floating trigger.
  // Measure only the collapsed button, not the transient expanded overlay.
  useLayoutEffect(()=>{
    const button=trigger.current,shell=host.current?.parentElement
    if(!hasItems||!button||!shell)return
    const measure=()=>shell.style.setProperty('--operation-fab-reserve',`calc(${Math.ceil(button.getBoundingClientRect().height)}px + var(--space-2))`)
    const resize=new ResizeObserver(measure)
    resize.observe(button);measure()
    return ()=>{resize.disconnect();shell.style.removeProperty('--operation-fab-reserve')}
  },[hasItems])
  useEffect(()=>{
    const viewport=window.visualViewport
    if(!viewport)return
    const update=()=>setOffset(Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop))
    viewport.addEventListener('resize',update);viewport.addEventListener('scroll',update)
    return ()=>{viewport.removeEventListener('resize',update);viewport.removeEventListener('scroll',update)}
  },[])
  useEffect(()=>{
    if(!expanded)return
    const outside=(event:PointerEvent)=>{if(!asking.current&&event.target instanceof Node&&!host.current?.contains(event.target)){setExpanded(false)}}
    const escape=(event:KeyboardEvent)=>{if(!asking.current&&event.key==='Escape'&&!document.querySelector('dialog[open]')){setExpanded(false);trigger.current?.focus()}}
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape)
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape)}
  },[expanded])
  if(!items.length)return null
  function guard(){if(hasPendingAppOperation()){notify(message('dialog.waitSave'),'info');return false}return true}
  async function discard(id:string){
    if(asking.current||!guard())return
    asking.current=true
    try{
      if(!await ask({title:message('operation.cancelTitle'),message:message('question.discardMessage'),confirmLabel:message('operation.cancelConfirm'),cancelLabel:message('operation.keep')}))return
      if(guard()&&store.minimized().some(item=>item.id===id)){store.cancel(id);requestAnimationFrame(()=>{(trigger.current??document.querySelector<HTMLElement>('nav [aria-current="page"]'))?.focus({preventScroll:true})})}
    }finally{asking.current=false}
  }
  return <div ref={host} data-operation-fab className={styles.host} style={{"--fab-keyboard":`${offset}px`} as CSSProperties} data-no-swipe>
    {expanded&&<section id={panelId} className={styles.panel} data-glass-surface aria-label={t('operation.unfinished')}>
      <header><h2>{t('operation.unfinished')}</h2><IconButton data-testid="shared.operation.hide" icon="close" label={t('operation.hide')} onClick={()=>{setExpanded(false);trigger.current?.focus()}}/></header>
      <ul>{items.map(item=>{
        const stack=store.stack(item.id),deepest=store.details(stack.at(-1)?.id??item.id),root=store.details(item.id)
        const status=deepest.status??'draft'
        return <li key={item.id}>
          <strong>{root.label||t('operation.status.draft')}</strong>
          {deepest.label&&deepest.label!==root.label&&<small>{deepest.label}</small>}
          <Badge tone={status==='error'?'error':status==='ready'?'success':status==='running'?'info':'neutral'}>{t(`operation.status.${status}`)}</Badge>
          {status==='running'&&(typeof deepest.progress==='number'&&Number.isFinite(deepest.progress)?<progress aria-label={t('operation.progress')} max={1} value={Math.max(0,Math.min(1,deepest.progress))}/>:<progress aria-label={t('operation.progress')}/>)}
          <div className={styles.actions}><Button data-testid="shared.operation.resume" disabled={disabled} onClick={()=>{if(guard()){setExpanded(false);onResume(item.section,item.id)}}}>{t('operation.resume')}</Button><Button data-testid="shared.operation.cancel" variant="text" disabled={disabled} onClick={()=>void discard(item.id)}>{t('operation.cancel')}</Button></div>
        </li>
      })}</ul>
      <small>{t('operation.draftsHint')}</small>
    </section>}
    <button data-testid="shared.operation.open" ref={trigger} data-operation-fab-trigger type="button" className={styles.fab} aria-label={t('operation.count',{count:items.length})} aria-expanded={expanded} aria-controls={expanded?panelId:undefined} disabled={disabled} onClick={()=>{setExpanded(!expanded)}}>
      <Icon name="operations" size={24}/><strong>{items.length}</strong>
    </button>
  </div>
}
