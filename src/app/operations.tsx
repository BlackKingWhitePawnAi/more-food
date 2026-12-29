import {journal} from '../infrastructure/diagnostics/journal'
import {createContext,useCallback,useContext,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import type {SectionId} from './navigation'
import {cancelMinimizeMotion,minimizeMotion} from './minimizeMotion'
export type OperationLocation=SectionId|'map'

export interface OperationDetails {
  label?:string
  status?:'draft'|'running'|'ready'|'error'
  progress?:number
  dirty?:boolean
  onSuspend?:()=>void
}
interface Entry extends OperationDetails {
  id:string
  section:OperationLocation
  parent?:string
  suspend:()=>void
  resume:()=>void
  cancel:()=>void
}
export function createOperationStore(){
  const reports=new Map<string,Map<string,OperationDetails>>()
  const entries=new Map<string,Entry>(), hidden=new Set<string>(), listeners=new Set<()=>void>()
  let version=0
  const emit=()=>{version++;listeners.forEach(listener=>listener())}
  function root(id:string):string {
    const parent=entries.get(id)?.parent
    return parent&&entries.has(parent)?root(parent):id
  }
  const stack=(id:string)=>[...entries.values()].filter(entry=>root(entry.id)===root(id)).sort((a,b)=>depth(a)-depth(b))
  const depth=(entry:Entry):number=>entry.parent&&entries.has(entry.parent)?1+depth(entries.get(entry.parent)!):0
  return {
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
    snapshot:()=>version,
    entries:()=>[...entries.values()],
    details:(id:string)=>({...entries.get(id),...[...(reports.get(id)?.values()??[])].at(-1)}),
    visible:(id:string)=>!hidden.has(root(id)),
    hasUnfinished:()=>entries.size>0,
    register(entry:Entry,initiallyHidden=false){entries.set(entry.id,entry);if(initiallyHidden&&!entry.parent)hidden.add(entry.id);emit();return ()=>{entries.delete(entry.id);hidden.delete(entry.id);emit()}},
    update(id:string,details:OperationDetails){
      const old=entries.get(id)
      if(!old)return
      if(old.label===details.label&&old.status===details.status&&old.progress===details.progress&&old.dirty===details.dirty)return
      entries.set(id,{...old,label:details.label,status:details.status,progress:details.progress,dirty:details.dirty});emit()
    },
    report(id:string,details:OperationDetails,reporter=id){
      const group=reports.get(id)??new Map<string,OperationDetails>()
      const old=group.get(reporter)
      if(old&&old.label===details.label&&old.status===details.status&&old.progress===details.progress&&old.dirty===details.dirty)return
      group.set(reporter,details);reports.set(id,group);emit()
    },
    clearReport(id:string,reporter=id){const group=reports.get(id);if(group?.delete(reporter)){if(!group.size)reports.delete(id);emit()}},
    root,stack,
    minimized(){return [...entries.values()].filter(entry=>root(entry.id)===entry.id&&hidden.has(entry.id))},
    minimize(id:string){
      const rootId=root(id)
      if(hidden.has(rootId))return
      hidden.add(rootId)
      journal.record('operation','suspend','success')
      for(const entry of stack(id).reverse())entry.suspend()
      emit()
    },
    suspendSection(section:OperationLocation){for(const entry of [...entries.values()])if(entry.section===section&&root(entry.id)===entry.id)this.minimize(entry.id)},
    resume(id:string){
      cancelMinimizeMotion()
      const rootId=root(id)
      if(!hidden.delete(rootId))return
      journal.record('operation','resume','success')
      for(const entry of stack(id))entry.resume()
      emit()
    },
    cancel(id:string){
      const entry=entries.get(root(id))
      if(!entry)return
      for(const item of stack(id).reverse())item.suspend()
      entry.cancel()
      journal.record('operation','cancelRequest','success')
    },
  }
}
type Store=ReturnType<typeof createOperationStore>
const StoreContext=createContext<Store|null>(null)
const SectionContext=createContext<{section:OperationLocation;active:boolean}|null>(null)
const ParentContext=createContext<string|undefined>(undefined)
export function OperationProvider({children}:{children:ReactNode}){
  const [store]=useState(createOperationStore)
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
export function OperationScope({section,active=true,children}:{section:OperationLocation;active?:boolean;children:ReactNode}){
  const value=useMemo(()=>({section,active}),[section,active])
  return <SectionContext.Provider value={value}>{children}</SectionContext.Provider>
}
export function OperationBoundary({id,children}:{id:string;children:ReactNode}){
  return <ParentContext.Provider value={id}>{children}</ParentContext.Provider>
}
export function useOperationStore(){
  const store=useContext(StoreContext)
  if(!store)throw new Error('OperationProvider отсутствует')
  return store
}
const noopSubscribe=()=>()=>{}
const zero=()=>0
function useVersion(store:Store|null){useSyncExternalStore(store?.subscribe??noopSubscribe,store?.snapshot??zero)}
export function useOperationSnapshot(){const store=useOperationStore();useVersion(store);return store}
export function useHasUnfinishedOperations(){const store=useOperationStore();return useSyncExternalStore(store.subscribe,store.hasUnfinished)}
export function useOperationVisibility(){
  const store=useContext(StoreContext),id=useContext(ParentContext),scope=useContext(SectionContext)
  return useSyncExternalStore(store?.subscribe??noopSubscribe,()=>Boolean((scope?.active??true)&&(!id||!store||store.visible(id))))
}
/** Read registry state at callback time, before React commits visibility changes. */
export function useOperationVisibilityCheck(){
  const store=useContext(StoreContext),id=useContext(ParentContext),scope=useContext(SectionContext)
  return useCallback(()=>Boolean((scope?.active??true)&&(!id||!store||store.visible(id))),[scope,store,id])
}
export function useOperationReport(details:OperationDetails,enabled=true){
  const store=useContext(StoreContext),id=useContext(ParentContext),reporter=useId()
  useLayoutEffect(()=>{if(id&&enabled)store?.report(id,details,reporter)},[store,id,details,reporter,enabled])
  useLayoutEffect(()=>()=>{if(id&&enabled)store?.clearReport(id,reporter)},[store,id,reporter,enabled])
}
interface Registration extends OperationDetails {
  enabled?:boolean
  onCancel:()=>void
  onResume?:()=>void
}
export function useInlineOperation(details:Registration){
  const store=useContext(StoreContext),scope=useContext(SectionContext),parent=useContext(ParentContext),id=useId()
  const section=scope?.section,active=scope?.active??true
  const latest=useRef({details,active})
  useLayoutEffect(()=>{latest.current={details,active}})
  const enabled=details.enabled!==false
  useLayoutEffect(()=>{
    if(!store||!section||!enabled)return
    return store.register({id,section,parent,...latest.current.details,suspend:()=>latest.current.details.onSuspend?.(),resume:()=>latest.current.details.onResume?.(),cancel:()=>latest.current.details.onCancel()},!latest.current.active)
  },[store,section,parent,id,enabled])
  useLayoutEffect(()=>{if(enabled)store?.update(id,details)},[store,id,enabled,details])
  const visible=useSyncExternalStore(store?.subscribe??noopSubscribe,()=>active&&(!store||((!parent||store.visible(parent))&&store.visible(id))))
  return {id,visible,managed:Boolean(store&&section&&enabled),minimize:()=>{if(!store||!store.visible(id))return;const animate=minimizeMotion();store.minimize(id);animate()}}
}
