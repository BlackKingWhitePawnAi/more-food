import {useLocale} from '../../i18n/react'
import {formatCivilDate} from '../../i18n/translate'
import type {KeyboardEvent} from 'react'
import {IconButton} from '../../ui/components'
import {Icon} from '../../app/Icon'
import {shiftDay} from './calendar'
import styles from './DateNavigation.module.css'

function tryShowPicker(input:HTMLInputElement):boolean{
  try {if(typeof input.showPicker==='function'){input.showPicker();return true}}catch{/* Native date input remains the accessible fallback. */}
  return false
}

/** Shared native calendar pill for a civil-day dashboard, not a text field. */
export function DateNavigation({selected,today,onChange,latest,groupLabel,previousLabel,nextLabel,dateLabel,titleTestId='calendar-title',compact=false,stable=false}:{
  selected:string;today:string;onChange:(date:string)=>void;latest?:string;groupLabel?:string;previousLabel?:string;nextLabel?:string;dateLabel?:string;titleTestId?:string;compact?:boolean;stable?:boolean
}){
  const {locale,t}=useLocale()
  const displayDate=formatCivilDate(locale,selected,compact?{day:'2-digit',month:'2-digit',year:'numeric'}:{day:'numeric',month:'long',year:'numeric'}).replace(/\s+г\.$/,'')
  function keyboard(event:KeyboardEvent<HTMLInputElement>){if((event.key==='Enter'||event.key===' ')&&tryShowPicker(event.currentTarget))event.preventDefault()}
  return <div className={styles.dateNavigation} data-compact={compact||undefined} data-stable={stable||undefined} role="group" aria-label={groupLabel??t('calendar.choose')}>
    <IconButton data-testid="planning.dateNavigation.previous" icon="chevron" label={previousLabel??t('calendar.previous')} className={styles.previous} disabled={shiftDay(selected,-1)===selected} onClick={()=>onChange(shiftDay(selected,-1))}/>
    <label className={styles.dateControl} data-swipe-passive>
      <span className={styles.dateText} aria-hidden="true">{!compact&&<Icon name="meal-plan" size={20}/>}<span className={styles.dateTitle} data-testid={titleTestId}>{selected===today?t('calendar.today'):displayDate}</span></span>
      <input data-testid="planning.dateNavigation.selected" type="date" aria-label={dateLabel??t('calendar.selected')} max={latest} value={selected} onChange={event=>onChange(event.target.value)}
        onClick={event=>{if(tryShowPicker(event.currentTarget))event.preventDefault()}} onKeyDown={keyboard}/>
    </label>
    <IconButton data-testid="planning.dateNavigation.next" icon="chevron" label={nextLabel??t('calendar.next')} disabled={shiftDay(selected,1)===selected||Boolean(latest&&selected>=latest)} onClick={()=>onChange(shiftDay(selected,1))}/>
  </div>
}
