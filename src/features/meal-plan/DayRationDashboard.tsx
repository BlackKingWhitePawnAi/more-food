import type {MouseEvent} from 'react'
import {progressForDay,type DayNutrientProgress} from '../../domain/nutrition/dayProgress'
import type {NutritionTotals} from '../../domain/nutrition'
import type {NutritionTargets} from '../../domain/nutrition/targets'
import {Card,Button} from '../../ui/components'
import {DateNavigation} from '../planning/DateNavigation'
import styles from './DayRationDashboard.module.css'

const fmt=(value:number)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(value)
/** Do not round a known minimum upward. Preserve the display precision of
 * the rest of the dashboard, including very large localized numbers. */
function actualNumber(data:DayNutrientProgress){
  if(data.actual===null)return '—'
  const value=data.actual
  // Truncate the decimal display, not binary multiplication (1.15 * 100
  // can become 114.999…). Outside this magnitude range no fractional
  // digits need to be displayed.
  if(!data.incomplete||value>=1e21)return fmt(value)
  if(value<.01)return fmt(0)
  const [whole,fraction]=String(value).split('.')
  return fmt(fraction&&fraction.length>2?Number(whole+'.'+fraction.slice(0,2)):value)
}
function actualText(data:DayNutrientProgress){
  return data.actual===null?'—':(data.estimated?'≈ ':'')+(data.incomplete?'≥ ':'')+actualNumber(data)
}
function accessibleActual(data:DayNutrientProgress){
  if(data.actual===null)return data.incomplete?'неизвестно':'—'
  return (data.incomplete?(data.estimated?'известная часть: оценочный минимум ':'известная часть: не менее '):data.estimated?'оценка ':'')+actualNumber(data)
}
function progressAttributes(data:DayNutrientProgress,label:string,unit:string,extra?:string){
  const text=accessibleActual(data)+' '+unit+' / '+(data.target===null?'цель не задана':fmt(data.target)+' '+unit)+(data.over?' · сверх цели':'')+(data.incomplete?' · данные неполные':'')+(extra?' · '+extra:'')
  return data.target!==null&&data.target>0?{role:'progressbar','aria-label':label,'aria-valuemin':0,'aria-valuemax':100,
    'aria-valuenow':data.ratio===null?undefined:data.ratio*100,'aria-valuetext':text}:{role:'group',"aria-label":label+': '+text}
}
function Energy({data,settingsReady,onOpenSettings}:{data:DayNutrientProgress;settingsReady:boolean;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void}){
  const center=data.difference!==null?{number:(data.estimated?'≈ ':'')+fmt(Math.abs(data.difference)),label:data.difference<0?'Сверх цели':'Осталось'}:
    data.knownDifference!==null?{number:(data.knownDifference<0?'≥ ':'≤ ')+fmt(data.knownDifference<0?Math.floor(-data.knownDifference*100)/100:Math.ceil(data.knownDifference*100)/100),label:data.knownDifference<0?'Сверх цели':'Осталось'}:
    {number:data.incomplete?'?':actualText(data),label:'ккал'}
  const centerDescription=center.label==='ккал'?undefined:center.label+': '+center.number.replace(/^≤ /,'не более ').replace(/^≥ /,'не менее ').replace(/^≈ /,'около ')+' ккал'+(data.incomplete&&data.estimated?' (по оценочным данным)':'')
  const actual=actualText(data),target=data.target!==null&&data.target>0?fmt(data.target):'—'
  // Extremely long localized numerals need more room than the three-column card;
  // never shorten or clip the bounds/uncertainty markers to keep the alignment.
  const longest=Math.max(actual.length,center.number.length,target.length)
  const wide=longest>16||center.number.length>11
  const showGoalAction=settingsReady&&!(data.target!==null&&data.target>0)&&onOpenSettings
  return <div className={styles.energy} data-wide={wide||undefined} data-extreme={longest>20||undefined} data-goal-action={Boolean(showGoalAction)||undefined}>
    <div className={styles.side} data-side="actual"><span className={styles.caption}>Съедено</span><strong data-testid="day-kcal-actual">{actual}</strong><small>ккал</small></div>
    <div className={styles.energyCenter} data-long={center.number.length>16||undefined} data-over={data.over||undefined} {...progressAttributes(data,'Калории','ккал',centerDescription)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className={styles.ring}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--surface-container)" strokeWidth="var(--stroke-ring)"/>
        {data.ratio!==null&&<circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="var(--stroke-ring)" strokeLinecap="round" pathLength="100"
          className={styles.ringProgress} strokeOpacity={data.ratio>0?1:0} strokeDasharray={String(data.ratio*100)+' 100'} transform="rotate(-90 50 50)"/>}
      </svg>
      <div className={styles.centerContent}><strong data-testid="day-kcal-center">{center.number}</strong><small>{center.label}</small></div>
    </div>
    <div className={styles.side} data-side="target"><span className={styles.caption}>Цель</span><strong data-testid="day-kcal-target">{target}</strong>
      {showGoalAction?<div className={styles.targetFooter}><small>ккал</small><Button variant="text" className={styles.goalLink} onClick={showGoalAction}>Задать цель</Button></div>:<small>ккал</small>}
    </div>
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
      Object.values(data).some(item=>item.incomplete)&&<small className={styles.notice}>КБЖУ неполные{Object.values(data).some(item=>item.incomplete&&item.actual!==null)?' · ≥ — известная часть':''}{data.kcal.knownDifference!==null?' · '+(data.kcal.knownDifference<0?'избыток':'остаток')+' по '+(data.kcal.estimated?'оценочным':'известным')+' данным':''}</small>}
    <DateNavigation selected={selected} today={today} onChange={onChange}/>
  </Card>
}
