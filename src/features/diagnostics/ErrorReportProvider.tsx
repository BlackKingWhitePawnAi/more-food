import {planningFailureMessage} from '../../i18n/planningFailure'
import {message,type MessageInput} from '../../i18n/message'
import {createContext,useCallback,useContext,useEffect,useRef,useState,type ReactNode} from 'react'
import {journal,type IncidentRef} from '../../infrastructure/diagnostics/journal'
import {useNotify,type NoticeAction} from '../../ui/notify'
import {ErrorReportDialog} from './ErrorReportDialog'

/** Same action contract as the common notification stack. The action stores
 * a safe incident ID/callback, never a journal payload or an Exception. */

interface ReportControls {openManual:()=>void;openIncident:(ref:IncidentRef)=>void;actionForError:(error:unknown)=>NoticeAction|undefined}
const Context=createContext<ReportControls|null>(null)
export function useErrorReport(){return useContext(Context)}
export function useReportNotify(){
 const notify=useNotify(),report=useErrorReport()
 const notifyError=useCallback((message:MessageInput,error:unknown)=>{const action=report?.actionForError(error);notify(planningFailureMessage(error)??message,'error',action)},[notify,report])
 const claimError=useCallback((error:unknown)=>{report?.actionForError(error)},[report])
 return {notify,notifyError,claimError}
}
export function ErrorReportProvider({children}:{children:ReactNode}){
 const notify=useNotify()
 const [request,setRequest]=useState<{incident?:IncidentRef}|null>(null)
 const seen=useRef(new Set<string>()),claimed=useRef(new Set<string>()),lastNotice=useRef(-Infinity)
 const openManual=useCallback(()=>setRequest(old=>old??{}),[])
 const openIncident=useCallback((incident:IncidentRef)=>setRequest(old=>old??{incident}),[])
 const action=useCallback((ref:IncidentRef):NoticeAction=>({label:message('diagnostics.reportError'),icon:'edit',incidentId:ref.id,dismissOnSelect:true,onSelect:()=>openIncident(ref)}),[openIncident])
 const actionForError=useCallback((error:unknown)=>{
  const ref=journal.incidentForError(error)
  if(!ref)return
  claimed.current.add(ref.id)
  while(claimed.current.size>64)claimed.current.delete(claimed.current.values().next().value!)
  return action(ref)
 },[action])
 useEffect(()=>{
  const timers=new Set<number>()
  function receive(ref:IncidentRef){
   if(seen.current.has(ref.id))return
   // Let the operation's own error notify attach the exact incident first.
   // Unhandled failures and outcome-based errors use one generic actionable
   // notice; rapid independent failures remain accessible in settings.
   const timer=window.setTimeout(()=>{
    timers.delete(timer)
    if(seen.current.has(ref.id))return
    seen.current.add(ref.id);while(seen.current.size>64)seen.current.delete(seen.current.values().next().value!)
    if(claimed.current.has(ref.id)||Date.now()-lastNotice.current<3000)return
    lastNotice.current=Date.now()
    notify(message('diagnostics.technicalError'),'error',action(ref))
   },0)
   timers.add(timer)
  }
  const unsubscribe=journal.subscribeIncidents(receive)
  for(const ref of journal.currentIncidents())receive(ref)
  return ()=>{unsubscribe();for(const timer of timers)window.clearTimeout(timer)}
 },[notify,action])
 return <Context.Provider value={{openManual,openIncident,actionForError}}>{children}{request&&<ErrorReportDialog incident={request.incident} onClose={()=>setRequest(null)}/>}</Context.Provider>
}
