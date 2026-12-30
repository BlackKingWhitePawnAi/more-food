import {useLocale} from '../i18n/react'
import {useId,useImperativeHandle,useRef,type Ref} from 'react'
import {Icon} from '../app/Icon'
import styles from './SearchField.module.css'

/** A standalone live filter, not an entity form input or a select. */
export function SearchField({label,hint,value,onChange,inputRef}:{label:string;hint:string;value:string;onChange:(value:string)=>void;inputRef?:Ref<HTMLInputElement>}){
 const {t}=useLocale()
 const hintId=useId()
 const input=useRef<HTMLInputElement>(null)
 useImperativeHandle(inputRef,()=>input.current!,[])
 return <div className={styles.search}>
  <label className={styles.label}>
   <Icon name="search"/>
   <span className={styles.content}>
    <span className={styles.inputRow}>
     <input ref={input} type="search" aria-label={label} aria-describedby={hintId} value={value} onChange={event=>onChange(event.target.value)}/>
     <span className={styles.placeholder} aria-hidden="true" data-has-value={Boolean(value)||undefined}>{label}</span>
    </span>
    <small id={hintId}>{hint}</small>
   </span>
  </label>
  {value&&<button type="button" className={styles.clear} aria-label={t('common.clearSearch')}
   onPointerDown={event=>{if(event.isPrimary&&event.button===0)event.preventDefault()}}
   onClick={()=>{input.current?.focus();onChange('')}}><Icon name="close"/></button>}
 </div>
}
