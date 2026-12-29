import type {KeyboardEvent,MouseEvent} from 'react'
import {progressForDay,type DayNutrientProgress} from '../../domain/nutrition/dayProgress'
import type {NutritionTotals} from '../../domain/nutrition'
import type {NutritionTargets} from '../../domain/nutrition/targets'
import {Card,IconButton,Button} from '../../ui/components'
import {Icon} from '../../app/Icon'
import {shiftDay} from '../planning/calendar'
import styles from './DayRationDashboard.module.css'

const fmt=(value:number)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value)
const shortDate=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T00:00:00Z')).replace(/\s+г\.$/,'')
function actualText(data:DayNutrientProgress){
  return data.actual===null?'—':(data.estimated?'≈ ':'')+fmt(data.actual)+(data.incomplete?' + ?':'')
}
function progressAttributes(data:DayNutrientProgress,label:string,unit:string){
  const text=actualText(data)+' '+unit+' / '+(data.target===null?'цель не задана':fmt(data.target)+' '+unit)+(data.over?' · сверх цели':'')+(data.incomplete?' · данные неполные':'')
  return data.target!==null&&data.target>0?{role:'progressbar','aria-label':label,'aria-valuemin':0,'aria-valuemax':100,
    'aria-valuenow':data.ratio===null?undefined:data.ratio*100,'aria-valuetext':text}:{"aria-label":label+': '+text}
}
function Energy({data,settingsReady,onOpenSettings}:{data:DayNutrientProgress;settingsReady:boolean;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void}){
  const center=data.difference!==null?{number:(data.estimated?'≈ ':'')+fmt(Math.abs(data.difference)),label:data.difference<0?'Сверх цели':'Осталось'}:
    data.knownDifference!==null?{number:(data.knownDifference<0?'≥ ':'≤ ')+fmt(data.knownDifference<0?Math.floor(-data.knownDifference*100)/100:Math.ceil(data.knownDifference*100)/100),label:data.knownDifference<0?'Сверх цели':'Осталось'}:
    {number:data.incomplete?'?':actualText(data),label:'ккал'}
  const actual=actualText(data),target=data.target!==null&&data.target>0?fmt(data.target):'—'
  // Extremely long localized numerals need more room than the three-column card;
  // never shorten or clip the bounds/uncertainty markers to keep the alignment.
  const longest=Math.max(actual.length,center.number.length,target.length)
  const wide=longest>16||center.number.length>11
  const showGoalAction=settingsReady&&!(data.target!==null&&data.target>0)&&onOpenSettings
  return <div className={styles.energy} data-wide={wide||undefined} data-extreme={longest>20||undefined} data-goal-action={Boolean(showGoalAction)||undefined}>
    <div className={styles.side} data-side="actual"><span className={styles.caption}>Съедено</span><strong data-testid="day-kcal-actual">{actual}</strong><small>ккал</small></div>
    <div className={styles.energyCenter} data-long={center.number.length>16||undefined} data-over={data.over||undefined} {...progressAttributes(data,'Калории','ккал')}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className={styles.ring}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--surface-container)" strokeWidth="8"/>
        {data.ratio!==null&&<circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round" pathLength="100"
          className={styles.ringProgress} strokeOpacity={data.ratio>0?1:0} strokeDasharray={String(data.ratio*100)+' 100'} transform="rotate(-90 50 50)"/>}
      </svg>
      <div className={styles.centerContent}><strong data-testid="day-kcal-center">{center.number}</strong><small>{center.label}</small></div>
    </div>
    <div className={styles.side} data-side="target"><span className={styles.caption}>Цель</span><strong data-testid="day-kcal-target">{target}</strong>
      {showGoalAction?<div className={styles.targetFooter}><small>ккал</small><Button variant="text" className={styles.goalLink} onClick={showGoalAction}>Задать цель</Button></div>:<small>ккал</small>}
    </div>
  </div>
}

function tryShowPicker(input:HTMLInputElement):boolean{
  try {
    if(typeof input.showPicker==='function'){input.showPicker();return true}
  }catch{/* Native date input remains the accessible fallback. */}
  return false
}
function DateNavigation({selected,today,onChange}:{selected:string;today:string;onChange:(date:string)=>void}){
  function keyboard(event:KeyboardEvent<HTMLInputElement>){
    if((event.key==='Enter'||event.key===' ')&&tryShowPicker(event.currentTarget))event.preventDefault()
  }
  return <div className={styles.dateNavigation} role="group" aria-label="Выбор дня">
    <IconButton icon="chevron" label="Предыдущий день" className={styles.previous} disabled={shiftDay(selected,-1)===selected} onClick={()=>onChange(shiftDay(selected,-1))}/>
    <label className={styles.dateControl} data-swipe-passive>
      <span className={styles.dateText} aria-hidden="true"><Icon name="meal-plan" size={20}/><span data-testid="calendar-title">{selected===today?'Сегодня':shortDate(selected)}</span></span>
      <input type="date" aria-label="Выбранная дата" value={selected} onChange={event=>onChange(event.target.value)}
        onClick={event=>{if(tryShowPicker(event.currentTarget))event.preventDefault()}} onKeyDown={keyboard}/>
    </label>
    <IconButton icon="chevron" label="Следующий день" disabled={shiftDay(selected,1)===selected} onClick={()=>onChange(shiftDay(selected,1))}/>
  </div>
}

export function DayRationDashboard({selected,today,totals,targets,loading,settingsReady,onChange,onOpenSettings}:{
  selected:string;today:string;totals?:NutritionTotals;targets?:NutritionTargets;loading:boolean;settingsReady:boolean;
  onChange:(date:string)=>void;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void
}){
  const data=progressForDay(totals,targets)
  // The status announces passive reads; aria-busy marks blocking operations
  // in the app guard, so do not mark day/date lookups as active edits.
  return <Card className={styles.dashboard} aria-label="Дневной прогресс КБЖУ" data-testid="day-ration-dashboard">
    <Energy data={data.kcal} settingsReady={settingsReady} onOpenSettings={onOpenSettings}/>
    <div className={styles.macros} aria-label="Прогресс БЖУ">
      {([['proteinG','Белки'],['fatG','Жиры'],['carbsG','Углеводы']] as const).map(([key,label])=>{
        const item=data[key]
        return <div key={key} className={styles.macro} data-over={item.over||undefined} {...progressAttributes(item,label,'г')}>
          <div className={styles.macroLabel}><span>{label}</span><strong>{actualText(item)}{item.target!==null?' / '+fmt(item.target):''} г {item.over&&<small>↑ сверх</small>}</strong></div>
          <div className={styles.track} aria-hidden="true"><div style={{width:(item.ratio??0)*100+'%'}}/></div>
        </div>
      })}
    </div>
    {loading?<small role="status" className={styles.notice}>Загрузка данных…</small>:
      !totals?<small className={styles.notice}>Не удалось рассчитать КБЖУ</small>:
      Object.values(data).some(item=>item.incomplete)&&<small className={styles.notice}>КБЖУ неполные{data.kcal.knownDifference!==null?' · остаток по известным данным':''}</small>}
    <DateNavigation selected={selected} today={today} onChange={onChange}/>
  </Card>
}
