import type {KeyboardEvent} from 'react'
import {IconButton} from '../../ui/components'
import {Icon} from '../../app/Icon'
import {shiftDay} from './calendar'
import styles from './DateNavigation.module.css'

const shortDate=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z')).replace(/\s+г\.$/,'')
function tryShowPicker(input:HTMLInputElement):boolean{
  try {if(typeof input.showPicker==='function'){input.showPicker();return true}}catch{/* Native date input remains the accessible fallback. */}
  return false
}

/** Shared native calendar pill for a civil-day dashboard, not a text field. */
export function DateNavigation({selected,today,onChange,latest,groupLabel='Выбор дня',previousLabel='Предыдущий день',nextLabel='Следующий день',dateLabel='Выбранная дата',titleTestId='calendar-title',compact=false,stable=false}:{
  selected:string;today:string;onChange:(date:string)=>void;latest?:string;groupLabel?:string;previousLabel?:string;nextLabel?:string;dateLabel?:string;titleTestId?:string;compact?:boolean;stable?:boolean
}){
  function keyboard(event:KeyboardEvent<HTMLInputElement>){if((event.key==='Enter'||event.key===' ')&&tryShowPicker(event.currentTarget))event.preventDefault()}
  return <div className={styles.dateNavigation} data-compact={compact||undefined} data-stable={stable||undefined} role="group" aria-label={groupLabel}>
    <IconButton icon="chevron" label={previousLabel} className={styles.previous} disabled={shiftDay(selected,-1)===selected} onClick={()=>onChange(shiftDay(selected,-1))}/>
    <label className={styles.dateControl} data-swipe-passive>
      <span className={styles.dateText} aria-hidden="true">{!compact&&<Icon name="meal-plan" size={20}/>}<span className={styles.dateTitle} data-testid={titleTestId}>{selected===today?'Сегодня':compact?selected.split('-').reverse().join('.'):shortDate(selected)}</span></span>
      <input type="date" aria-label={dateLabel} max={latest} value={selected} onChange={event=>onChange(event.target.value)}
        onClick={event=>{if(tryShowPicker(event.currentTarget))event.preventDefault()}} onKeyDown={keyboard}/>
    </label>
    <IconButton icon="chevron" label={nextLabel} disabled={shiftDay(selected,1)===selected||Boolean(latest&&selected>=latest)} onClick={()=>onChange(shiftDay(selected,1))}/>
  </div>
}
