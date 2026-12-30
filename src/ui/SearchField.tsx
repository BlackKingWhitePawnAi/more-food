import {useId,type Ref} from 'react'
import {Icon} from '../app/Icon'
import styles from './SearchField.module.css'

/** A standalone live filter, not an entity form input or a select. */
export function SearchField({label,hint,value,onChange,inputRef}:{label:string;hint:string;value:string;onChange:(value:string)=>void;inputRef?:Ref<HTMLInputElement>}){
 const hintId=useId()
 return <label className={styles.search}>
  <Icon name="search"/>
  <span className={styles.content}>
   <input ref={inputRef} type="search" aria-label={label} aria-describedby={hintId} placeholder={label} value={value} onChange={event=>onChange(event.target.value)}/>
   <small id={hintId}>{hint}</small>
  </span>
 </label>
}
