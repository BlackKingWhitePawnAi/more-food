import type {MouseEvent} from 'react'
import {progressForDay,type DayNutrientProgress} from '../../domain/nutrition/dayProgress'
import type {NutritionTotals} from '../../domain/nutrition'
import type {NutritionTargets} from '../../domain/nutrition/targets'
import {Card,Button} from '../../ui/components'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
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
// Markers stay inline with the actual number; only unusually long values reflow.
const breakable=(value:string)=>value.replace(/[\u00a0\u202f]/g,' ')
function EnergyNumber({testId,text}:{testId:string;text:string}){
  const prefix=text.match(/^(?:[≈≥≤] )+/)?.[0]??''
  return <strong className={styles.number} data-testid={testId}>
    <span className={styles.marker}>{prefix.replace(/ $/,'\u00a0')}</span><span className={styles.digits}><span>{breakable(text.slice(prefix.length))}</span></span>
  </strong>
}
function Energy({data,settingsReady,onOpenSettings,readState}:{data:DayNutrientProgress;settingsReady:boolean;readState:'ready'|'loading'|'error';onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void}){
  const center=readState!=='ready'?{number:'—',label:readState==='loading'?'Загрузка…':'Ошибка'}:data.difference!==null?{number:(data.estimated?'≈ ':'')+fmt(Math.abs(data.difference)),label:data.difference<0?'Сверх цели':'Осталось'}:
    data.knownDifference!==null?{number:(data.knownDifference<0?'≥ ':'≤ ')+fmt(data.knownDifference<0?Math.floor(-data.knownDifference*100)/100:Math.ceil(data.knownDifference*100)/100),label:data.knownDifference<0?'Сверх цели':'Осталось'}:
    {number:data.incomplete?'?':actualText(data),label:'ккал'}
  const centerDescription=readState!=='ready'||center.label==='ккал'?undefined:center.label+': '+center.number.replace(/^≤ /,'не более ').replace(/^≥ /,'не менее ').replace(/^≈ /,'около ')+' ккал'+(data.incomplete&&data.estimated?' (по оценочным данным)':'')
  const actual=actualText(data),target=data.target!==null&&data.target>0?fmt(data.target):'—'
  const showGoalAction=settingsReady&&!(data.target!==null&&data.target>0)&&onOpenSettings
  const longest=Math.max(actual.length,center.number.length,target.length)
  // Longer real strings get space of their own instead of forcing the
  // ordinary compact grid to hold text wider than its three tracks.
  const wide=longest>12||center.number.length>11
  return <div className={styles.energy} data-testid="day-energy" data-wide={wide||undefined} data-extreme={longest>20||undefined} data-goal-action={Boolean(showGoalAction)||undefined}>
    <div className={styles.side} data-side="actual"><span className={styles.caption}>Съедено</span><EnergyNumber testId="day-kcal-actual" text={actual}/><small>ккал</small></div>
    <div className={styles.energyCenter} data-testid="day-energy-ring" data-long={center.number.length>11||undefined} data-over={data.over||undefined} {...progressAttributes(data,'Калории','ккал',centerDescription)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className={styles.ring}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--surface-container)" strokeWidth="var(--stroke-ring)"/>
        {data.ratio!==null&&<circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="var(--stroke-ring)" strokeLinecap="round" pathLength="100"
          className={styles.ringProgress} strokeOpacity={data.ratio>0?1:0} strokeDasharray={String(data.ratio*100)+' 100'} transform="rotate(-90 50 50)"/>}
      </svg>
      <div className={styles.centerContent}><EnergyNumber testId="day-kcal-center" text={center.number}/><small>{center.label}</small></div>
    </div>
    <div className={styles.side} data-side="target"><span className={styles.caption}>Цель</span><EnergyNumber testId="day-kcal-target" text={target}/>{showGoalAction?<div className={styles.targetFooter}><small>ккал</small><Button variant="text" className={styles.goalLink} onClick={showGoalAction}>Задать цель</Button></div>:<small>ккал</small>}</div>
  </div>
}

export function DayRationDashboard({selected,today,totals,targets,loading,settingsReady,onChange,onOpenSettings}:{
  selected:string;today:string;totals?:NutritionTotals;targets?:NutritionTargets;loading:boolean;settingsReady:boolean;
  onChange:(date:string)=>void;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void
}){
  const data=progressForDay(totals,targets)
  const incomplete=Object.values(data).some(item=>item.incomplete)
  const estimated=Object.values(data).some(item=>item.estimated)
  const notice=loading?'Загрузка данных…':!totals?'Не удалось рассчитать КБЖУ':
    incomplete?'КБЖУ неполные'+(Object.values(data).some(item=>item.incomplete&&item.actual!==null)?' · ≥ — известная часть':'')+
      (data.kcal.knownDifference!==null?' · '+(data.kcal.knownDifference<0?'избыток':'остаток')+' по '+(data.kcal.estimated?'оценочным':'известным')+' данным':''):
    estimated?'КБЖУ по оценочным данным':'КБЖУ за выбранный день'
  // The status announces passive reads; aria-busy marks blocking operations
  // in the app guard, so do not mark day/date lookups as active edits.
  return <Card className={styles.dashboard} aria-label="Дневной прогресс КБЖУ" data-testid="day-ration-dashboard">
    <Energy data={data.kcal} settingsReady={settingsReady} onOpenSettings={onOpenSettings} readState={loading?'loading':totals?'ready':'error'}/>
    <div className={styles.macroPanel}><div className={styles.macros} aria-label="Прогресс БЖУ">
      {([['proteinG','Белки'],['fatG','Жиры'],['carbsG','Углеводы']] as const).map(([key,label])=>{
        const item=data[key]
        return <div key={key} data-testid={"day-macro-"+key} className={styles.macro} data-over={item.over||undefined} {...progressAttributes(item,label,'г')}>
          <div className={styles.macroLabel}><span>{label}</span><strong className={styles.macroAmount}><span>{breakable(actualText(item))}{item.target!==null?' / '+breakable(fmt(item.target)):''} г {item.over&&<small aria-hidden="true">↑</small>}</span></strong></div>
          <div className={styles.track} aria-hidden="true"><div style={{width:(item.ratio??0)*100+'%'}}/></div>
        </div>
      })}
    </div><InfoBadgePopover variant="question" label="КБЖУ">{notice}. ≈ — оценка; ≥ — не менее; ≤ — не более; ↑ — сверх цели; — нет данных. 0 — известный ноль.</InfoBadgePopover></div>
    <span role="status" className={styles.srOnly}>{loading||!totals?notice:''}</span>
    <DateNavigation selected={selected} today={today} onChange={onChange} stable/>
  </Card>
}
