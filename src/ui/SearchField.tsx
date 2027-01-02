import {useLocale} from '../i18n/react'
import {useId,useImperativeHandle,useRef,type Ref,type InputHTMLAttributes} from 'react'
import {FloatingLabel} from './FloatingLabel'
import {Icon} from '../app/Icon'
import styles from './SearchField.module.css'

/** A standalone live filter, not an entity form input or a select. */
export function SearchField({label,hint,value,onChange,inputRef,testId}:{testId?:string;label:string;hint:string;value:string;onChange:(value:string)=>void;inputRef?:Ref<HTMLInputElement>}){
 const {t}=useLocale()
 const hintId=useId()
 const input=useRef<HTMLInputElement>(null)
 useImperativeHandle(inputRef,()=>input.current!,[])
 return <div className={styles.search} data-inspector-scope={testId}>
  <label className={styles.label}>
   <Icon name="search"/>
   <span className={styles.content}>
    <span className={styles.inputRow}>
     <input ref={input} data-testid={testId} type="search" aria-label={label} aria-describedby={hintId} value={value} onChange={event=>onChange(event.target.value)}/>
     <span className={styles.placeholder} aria-hidden="true" data-has-value={Boolean(value)||undefined}>{label}</span>
    </span>
    <small id={hintId}>{hint}</small>
   </span>
  </label>
  {value&&<SearchClearButton label={t('common.clearSearch')} onClear={()=>{input.current?.focus();onChange('')}}/>}
 </div>
}

/** The same keyboard/touch action for filters and editable search drafts. */
export function SearchClearButton({label,onClear,className='',disabled=false}:{label:string;onClear:()=>void;className?:string;disabled?:boolean}){
 return <button data-testid="shared.search.clear" type="button" className={styles.clear+' '+className} aria-label={label} disabled={disabled}
  onPointerDown={event=>{if(event.isPrimary&&event.button===0)event.preventDefault()}} onClick={onClear}><Icon name="close"/></button>
}

/** Map searches keep the outlined form label and explicit submit semantics.
 * The clear action is outside the label and never submits the form. */
export function OutlinedSearchField({label,clearLabel,value,onChange,...inputProps}:{label:string;clearLabel:string;value:string;onChange:(value:string)=>void}&Omit<InputHTMLAttributes<HTMLInputElement>,'value'|'onChange'|'type'>){
 const input=useRef<HTMLInputElement>(null)
 return <div className={styles.outlinedRow} data-inspector-scope={(inputProps as {'data-testid'?:string})['data-testid']}>
  <FloatingLabel caption={label}><input {...inputProps} ref={input} type="search" className={styles.nativeSearch} value={value} onChange={event=>onChange(event.target.value)}/></FloatingLabel>
  {value&&!inputProps.disabled&&<SearchClearButton label={clearLabel} onClear={()=>{input.current?.focus();onChange('')}}/>}
 </div>
}
