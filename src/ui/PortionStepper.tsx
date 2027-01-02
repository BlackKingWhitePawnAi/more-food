import {useLocale} from '../i18n/react'
import {formatNumber} from '../i18n/translate'
import {IconButton} from './components'
import styles from './PortionStepper.module.css'


/** All quantities are integer thousandths. QR callers use bounds and values
 * in whole portions; eating callers can retain an explicitly available fraction. */
export function PortionStepper({label,value,min,max,disabled=false,onChange,describedBy,valueTestId,className=''}:{
 label:string;value:number;min:number;max:number;disabled?:boolean;onChange:(next:number)=>void;describedBy?:string;valueTestId?:string;className?:string
}){
 const {locale,t}=useLocale()
 return <div className={styles.stepper+' '+className} role="group" aria-label={label} aria-describedby={describedBy} aria-invalid={value<min||value>max||undefined}>
  <IconButton data-testid="shared.portion.decrease" className={styles.control} icon="minus" label={t('portion.decrease')} variant="tonal" disabled={disabled||value<=min} onClick={()=>onChange(Math.max(min,Math.min(max,value-1000)))}/>
  <output aria-live="polite" aria-atomic="true" data-testid={valueTestId}>{formatNumber(locale,value/1000,{maximumFractionDigits:3})}</output>
  <IconButton data-testid="shared.portion.increase" className={styles.control} icon="add" label={t('portion.increase')} variant="tonal" disabled={disabled||value>=max} onClick={()=>onChange(Math.min(max,value+1000))}/>
 </div>
}
