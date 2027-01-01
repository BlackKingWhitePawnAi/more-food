import {useLocale} from '../../i18n/react'
import {useState} from 'react'
import {localCivilTime} from '../../domain/nutrition/dayparts'
import {FloatingLabel} from '../../ui/FloatingLabel'

/** The form proposes today's current civil time, never a clock value for
 * another date. User may clear or change it; changing date resets proposal. */
export function useActualTime(initialDate:string,today:string){
  const initial=(date:string,current:string)=>date===current?localCivilTime(new Date())??'':''
  const [time,setTime]=useState(()=>initial(initialDate,today))
  return {time,setTime,forDate:(date:string,current:string)=>setTime(initial(date,current))}
}
export function ActualTimeField({time,onTime,busy}:{time:string;onTime:(time:string)=>void;busy:boolean}){
  const {t}=useLocale()
  return <FloatingLabel caption={t('scanEat.time')}><input data-testid="meal.actual.time" name="actualTime" type="time" aria-label={t('scanEat.time')} value={time} disabled={busy} onChange={event=>onTime(event.target.value)}/></FloatingLabel>
}
