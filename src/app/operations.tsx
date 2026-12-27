import {createContext,useContext,useId,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import type {SectionId} from './navigation'

export interface OperationDetails {
  label?:string
  status?:'draft'|'running'|'ready'|'error'
  progress?:number
  dirty?:boolean
  onSuspend?:()=>void
}
interface Entry extends OperationDetails {
  id:string
  section:SectionId
  parent?:string
  suspend:()=>void
  resume:()=>void
  cancel:()=>void
}
export function createOperationStore(){
  const reports=new Map<string,OperationDetails>()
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
    details:(id:string)=>({...entries.get(id),...reports.get(id)}),
    visible:(id:string)=>!hidden.has(root(id)),
    hasUnfinished:()=>entries.size>0,
    register(entry:Entry){entries.set(entry.id,entry);emit();return ()=>{entries.delete(entry.id);hidden.delete(entry.id);emit()}},
    update(id:string,details:OperationDetails){
      const old=entries.get(id)
      if(!old)return
      if(old.label===details.label&&old.status===details.status&&old.progress===details.progress&&old.dirty===details.dirty)return
      entries.set(id,{...old,label:details.label,status:details.status,progress:details.progress,dirty:details.dirty});emit()
    },
    report(id:string,details:OperationDetails){
      const old=reports.get(id)
      if(old&&old.label===details.label&&old.status===details.status&&old.progress===details.progress&&old.dirty===details.dirty)return
      reports.set(id,details);emit()
    },
    clearReport(id:string){if(reports.delete(id))emit()},
    root,stack,
    minimized(){return [...entries.values()].filter(entry=>root(entry.id)===entry.id&&hidden.has(entry.id))},
    minimize(id:string){
      const rootId=root(id)
      if(hidden.has(rootId))return
      hidden.add(rootId)
      for(const entry of stack(id).reverse())entry.suspend()
      emit()
    },
    suspendSection(section:SectionId){for(const entry of [...entries.values()])if(entry.section===section&&root(entry.id)===entry.id)this.minimize(entry.id)},
    resume(id:string){
      const rootId=root(id)
      if(!hidden.delete(rootId))return
      for(const entry of stack(id))entry.resume()
      emit()
    },
    cancel(id:string){
      const entry=entries.get(root(id))
      if(!entry)return
      for(const item of stack(id).reverse())item.suspend()
      entry.cancel()
    },
  }
}
type Store=ReturnType<typeof createOperationStore>
const StoreContext=createContext<Store|null>(null)
const SectionContext=createContext<SectionId|null>(null)
const ParentContext=createContext<string|undefined>(undefined)
export function OperationProvider({children}:{children:ReactNode}){
  const [store]=useState(createOperationStore)
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
}
export function OperationScope({section,children}:{section:SectionId;children:ReactNode}){
  return <SectionContext.Provider value={section}>{children}</SectionContext.Provider>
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
export function useOperationVisibility(){
  const store=useContext(StoreContext),id=useContext(ParentContext)
  useVersion(store)
  return !id||!store||store.visible(id)
}
export function useOperationReport(details:OperationDetails){
  const store=useContext(StoreContext),id=useContext(ParentContext)
  useLayoutEffect(()=>{if(id)store?.report(id,details)},[store,id,details])
  useLayoutEffect(()=>()=>{if(id)store?.clearReport(id)},[store,id])
}
interface Registration extends OperationDetails {
  enabled?:boolean
  onCancel:()=>void
  onResume?:()=>void
}
export function useInlineOperation(details:Registration){
  const store=useContext(StoreContext),section=useContext(SectionContext),parent=useContext(ParentContext),id=useId()
  const latest=useRef(details)
  useLayoutEffect(()=>{latest.current=details})
  const enabled=details.enabled!==false
  useLayoutEffect(()=>{
    if(!store||!section||!enabled)return
    return store.register({id,section,parent,...latest.current,suspend:()=>latest.current.onSuspend?.(),resume:()=>latest.current.onResume?.(),cancel:()=>latest.current.onCancel()})
  },[store,section,parent,id,enabled])
  useLayoutEffect(()=>{if(enabled)store?.update(id,details)},[store,id,enabled,details])
  useVersion(store)
  const visible=!store||store.visible(id)
  return {id,visible,managed:Boolean(store&&section&&enabled),minimize:()=>store?.minimize(id)}
}
