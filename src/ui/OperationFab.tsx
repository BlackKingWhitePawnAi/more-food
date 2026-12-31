import {useEffect,useId,useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import type {OperationLocation} from '../app/operations'
import {useOperationSnapshot} from '../app/operations'
import {hasPendingAppOperation} from '../app/updateGuard'
import {Icon} from '../app/Icon'
import {Button,Badge,IconButton} from './components'
import {useNotify} from './notify'
import {useQuestion} from './QuestionDialog'
import styles from './OperationFab.module.css'

const labels={draft:'Черновик',running:'Выполняется',ready:'Готово к проверке',error:'Требует внимания'} as const
export function OperationFab({onResume,disabled}:{onResume:(section:OperationLocation,id:string)=>void;disabled?:boolean}){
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
  function guard(){if(hasPendingAppOperation()){notify('Дождитесь завершения сохранения.','info');return false}return true}
  async function discard(id:string){
    if(asking.current||!guard())return
    asking.current=true
    try{
      if(!await ask({title:'Отменить операцию?',message:'Несохранённые изменения будут потеряны.',confirmLabel:'Отменить операцию',cancelLabel:'Оставить'}))return
      if(guard()&&store.minimized().some(item=>item.id===id)){store.cancel(id);requestAnimationFrame(()=>{(trigger.current??document.querySelector<HTMLElement>('nav [aria-current="page"]'))?.focus({preventScroll:true})})}
    }finally{asking.current=false}
  }
  return <div ref={host} data-operation-fab className={styles.host} style={{"--fab-keyboard":`${offset}px`} as CSSProperties} data-no-swipe>
    {expanded&&<section id={panelId} className={styles.panel} data-glass-surface aria-label="Незавершённые операции">
      <header><h2>Незавершённые операции</h2><IconButton icon="close" label="Скрыть список операций" onClick={()=>{setExpanded(false);trigger.current?.focus()}}/></header>
      <ul>{items.map(item=>{
        const stack=store.stack(item.id),deepest=store.details(stack.at(-1)?.id??item.id),root=store.details(item.id)
        const status=deepest.status??'draft'
        return <li key={item.id}>
          <strong>{root.label||'Черновик'}</strong>
          {deepest.label&&deepest.label!==root.label&&<small>{deepest.label}</small>}
          <Badge tone={status==='error'?'error':status==='ready'?'success':status==='running'?'info':'neutral'}>{labels[status]}</Badge>
          {status==='running'&&(typeof deepest.progress==='number'&&Number.isFinite(deepest.progress)?<progress aria-label="Ход операции" max={1} value={Math.max(0,Math.min(1,deepest.progress))}/>:<progress aria-label="Ход операции"/>)}
          <div className={styles.actions}><Button disabled={disabled} onClick={()=>{if(guard()){setExpanded(false);onResume(item.section,item.id)}}}>Продолжить</Button><Button variant="text" disabled={disabled} onClick={()=>void discard(item.id)}>Отменить</Button></div>
        </li>
      })}</ul>
      <small>Черновики сохраняются, пока приложение открыто. Перед закрытием или обновлением завершите их.</small>
    </section>}
    <button ref={trigger} data-operation-fab-trigger type="button" className={styles.fab} aria-label={`Незавершённые операции: ${items.length}`} aria-expanded={expanded} aria-controls={expanded?panelId:undefined} disabled={disabled} onClick={()=>{setExpanded(!expanded)}}>
      <Icon name="operations" size={24}/><strong>{items.length}</strong>
    </button>
  </div>
}
