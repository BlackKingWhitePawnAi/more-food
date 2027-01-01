import {useLocale} from '../i18n/react'
import {message as describeMessage,renderMessage,type MessageDescriptor,type MessageInput} from '../i18n/message'
import {journal} from '../infrastructure/diagnostics/journal'
import {createContext,useCallback,useContext,useLayoutEffect,useId,useRef,useState,type ReactNode} from 'react'
import {createPortal} from 'react-dom'
import {Button} from './components'
import styles from './QuestionDialog.module.css'

export interface QuestionOptions {
  title:MessageInput
  message?:ReactNode|MessageDescriptor
  confirmLabel?:MessageInput
  cancelLabel?:MessageInput
  danger?:boolean
}
type Ask=(options:QuestionOptions)=>Promise<boolean>
const QuestionContext=createContext<Ask|null>(null)
export function useQuestion():Ask {
  const ask=useContext(QuestionContext)
  if(!ask)throw new Error('QuestionProvider missing')
  return ask
}

/** Independent native top layer: no operation registration, no mutations until
 * the affirmative action; Escape, backdrop and cancellation are refusal. */
export function QuestionDialog({title,message,confirmLabel=describeMessage('question.confirm'),cancelLabel=describeMessage('question.cancel'),danger=true,onAnswer}:QuestionOptions&{onAnswer:(answer:boolean)=>void}){
  const {t}=useLocale()
  const body=message&&typeof message==='object'&&Object.hasOwn(message,'key')&&Object.keys(message).every(key=>key==='key'||key==='args')?renderMessage(t,message as MessageDescriptor):message as ReactNode
  const dialog=useRef<HTMLDialogElement>(null)
  const answered=useRef(false),pointerOutside=useRef(false)
  const titleId=useId(),messageId=useId()
  useLayoutEffect(()=>{
    const element=dialog.current
    if(!element)return
    element.showModal();element.querySelector<HTMLButtonElement>('[data-question-safe]')?.focus({preventScroll:true})
    return ()=>{if(element.open)element.close()}
  },[])
  function answer(value:boolean){
    if(answered.current)return
    answered.current=true;if(!value)journal.record('ui','question','cancelled');dialog.current?.close();onAnswer(value)
  }
  function outside(event:{target:EventTarget|null;clientX:number;clientY:number}){
    const element=dialog.current
    if(!element||event.target!==element)return false
    const rect=element.getBoundingClientRect()
    return event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom
  }
  return createPortal(<dialog data-testid="shared.question.dialog" ref={dialog} className={styles.dialog} aria-labelledby={titleId} aria-describedby={message?messageId:undefined}
    onCancel={event=>{event.preventDefault();event.stopPropagation();answer(false)}} onClose={()=>{if(!dialog.current?.open)answer(false)}}
    onPointerDown={event=>{pointerOutside.current=outside(event)}} onClick={event=>{if(pointerOutside.current&&outside(event))answer(false);pointerOutside.current=false}}>
    <h2 id={titleId}>{renderMessage(t,title)}</h2>
    {message&&<div id={messageId} className={styles.message}>{body}</div>}
    <div className={styles.actions}>
      <Button data-testid="shared.question.cancel" data-question-safe variant="secondary" onClick={()=>answer(false)}>{renderMessage(t,cancelLabel)}</Button>
      <Button data-testid="shared.question.confirm" variant={danger?'danger':'primary'} onClick={()=>answer(true)}>{renderMessage(t,confirmLabel)}</Button>
    </div>
  </dialog>,document.body)
}
interface Pending {id:number;options:QuestionOptions;resolve:(answer:boolean)=>void;focus:HTMLElement|null}
export function QuestionProvider({children}:{children:ReactNode}){
  const pending=useRef<Pending|null>(null),nextId=useRef(0)
  const [question,setQuestion]=useState<Pending|null>(null)
  const ask=useCallback<Ask>(options=>{
    // Refuse a duplicate/concurrent request, rather than replacing one already
    // visible or inadvertently accepting a different destructive operation.
    if(pending.current)return Promise.resolve(false)
    return new Promise(resolve=>{
      const entry={id:++nextId.current,options,resolve,focus:document.activeElement instanceof HTMLElement?document.activeElement:null}
      pending.current=entry;setQuestion(entry)
    })
  },[])
  useLayoutEffect(()=>()=>{pending.current?.resolve(false);pending.current=null},[])
  function finish(answer:boolean){
    const entry=pending.current
    if(!entry)return
    pending.current=null;setQuestion(null);entry.resolve(answer)
    // QuestionDialog closes its native top layer before finish. Restore now,
    // not in a later animation frame that could steal focus from the next
    // input or capture the wrong origin for a subsequent Question.
    if(!answer){
      const target=entry.focus
      if(target?.isConnected&&!target.matches(':disabled')&&!target.closest('[hidden],[inert],dialog:not([open])'))target.focus({preventScroll:true})
    }
  }
  return <QuestionContext.Provider value={ask}>{children}{question&&<QuestionDialog key={question.id} {...question.options} onAnswer={finish}/>}</QuestionContext.Provider>
}

export const discardDraftQuestion:QuestionOptions={title:describeMessage('question.discardTitle'),message:describeMessage('question.discardMessage'),confirmLabel:describeMessage('question.discardConfirm'),cancelLabel:describeMessage('question.continue')}
