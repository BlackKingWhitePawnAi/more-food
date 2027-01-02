import {useLocale} from '../../i18n/react'
import type {BuiltInLocale} from '../../i18n/locale'
import type {Translate} from '../../i18n/types'
import {useId,type MouseEvent} from 'react'
import {progressForDay,type DayNutrientProgress} from '../../domain/nutrition/dayProgress'
import type {NutritionTotals} from '../../domain/nutrition'
import type {NutritionTargets} from '../../domain/nutrition/targets'
import {Card,Button} from '../../ui/components'
import {DateNavigation} from '../planning/DateNavigation'
import styles from './DayRationDashboard.module.css'

const fmt=(locale:BuiltInLocale,value:number)=>new Intl.NumberFormat(locale,{maximumFractionDigits:2}).format(value)
/** Do not round a known minimum upward. Preserve the display precision of
 * the rest of the dashboard, including very large localized numbers. */
function actualNumber(locale:BuiltInLocale,data:DayNutrientProgress){
  if(data.actual===null)return '—'
  const value=data.actual
  // Truncate the decimal display, not binary multiplication (1.15 * 100
  // can become 114.999…). Outside this magnitude range no fractional
  // digits need to be displayed.
  if(!data.incomplete||value>=1e21)return fmt(locale,value)
  if(value<.01)return fmt(locale,0)
  const [whole,fraction]=String(value).split('.')
  return fmt(locale,fraction&&fraction.length>2?Number(whole+'.'+fraction.slice(0,2)):value)
}
function actualText(locale:BuiltInLocale,data:DayNutrientProgress){
  return data.actual===null?'—':(data.estimated?'≈ ':'')+(data.incomplete?'≥ ':'')+actualNumber(locale,data)
}
function accessibleActual(locale:BuiltInLocale,t:Translate,data:DayNutrientProgress){
  if(data.actual===null)return data.incomplete?t('ration.unknown'):'—'
  const value=actualNumber(locale,data)
  return data.incomplete?(data.estimated?t('ration.estimatedMinimum',{value}):t('ration.knownMinimum',{value})):data.estimated?t('ration.estimate',{value}):value
}
function progressAttributes(locale:BuiltInLocale,t:Translate,data:DayNutrientProgress,label:string,unit:string,extra?:string){
  const actual=accessibleActual(locale,t,data)
  const text=(data.target===null?t('ration.progressNoGoal',{actual,unit}):t('ration.progressWithGoal',{actual,unit,target:fmt(locale,data.target)}))+(data.over?' · '+t('ration.over'):'')+(data.incomplete?' · '+t('ration.incomplete'):'')+(extra?' · '+extra:'')
  return data.target!==null&&data.target>0?{role:'progressbar','aria-label':label,'aria-valuemin':0,'aria-valuemax':100,
    'aria-valuenow':data.ratio===null?undefined:data.ratio*100,'aria-valuetext':text}:{role:'group',"aria-label":t('ration.groupLabel',{label,text})}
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
  const {locale,t}=useLocale()
  const center=readState!=='ready'?{number:'—',label:readState==='loading'?t('ration.loadingShort'):t('ration.errorShort')}:data.difference!==null?{number:(data.estimated?'≈ ':'')+fmt(locale,Math.abs(data.difference)),label:data.difference<0?t('ration.overTitle'):t('ration.remaining')}:
    data.knownDifference!==null?{number:(data.knownDifference<0?'≥ ':'≤ ')+fmt(locale,data.knownDifference<0?Math.floor(-data.knownDifference*100)/100:Math.ceil(data.knownDifference*100)/100),label:data.knownDifference<0?t('ration.overTitle'):t('ration.remaining')}:
    {number:data.incomplete?'?':actualText(locale,data),label:t('common.kcal')}
  const centerDescription=readState!=='ready'||data.difference===null&&data.knownDifference===null?undefined:t('ration.centerDescription',{label:center.label,value:center.number.replace(/^≤ /,t('ration.atMost')+' ').replace(/^≥ /,t('ration.atLeast')+' ').replace(/^≈ /,t('ration.about')+' ')})+(data.incomplete&&data.estimated?' '+t('ration.estimatedQualifier'):'')
  const actual=actualText(locale,data),target=data.target!==null&&data.target>0?fmt(locale,data.target):'—'
  const showGoalAction=settingsReady&&!(data.target!==null&&data.target>0)&&onOpenSettings
  const longest=Math.max(actual.length,center.number.length,target.length)
  // Longer real strings get space of their own instead of forcing the
  // ordinary compact grid to hold text wider than its three tracks.
  const wide=longest>12||center.number.length>11
  return <div className={styles.energy} data-testid="day-energy" data-wide={wide||undefined} data-extreme={longest>20||undefined} data-goal-action={Boolean(showGoalAction)||undefined}>
    <div className={styles.side} data-side="actual"><span className={styles.caption}>{t('ration.eaten')}</span><EnergyNumber testId="day-kcal-actual" text={actual}/><small>{t('common.kcal')}</small></div>
    <div className={styles.energyCenter} data-testid="day-energy-ring" data-long={center.number.length>11||undefined} data-over={data.over||undefined} {...progressAttributes(locale,t,data,t('common.nutrient.kcal'),t('common.kcal'),centerDescription)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className={styles.ring}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--surface-container)" strokeWidth="var(--stroke-ring)"/>
        {data.ratio!==null&&<circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="var(--stroke-ring)" strokeLinecap="round" pathLength="100"
          className={styles.ringProgress} strokeOpacity={data.ratio>0?1:0} strokeDasharray={String(data.ratio*100)+' 100'} transform="rotate(-90 50 50)"/>}
      </svg>
      <div className={styles.centerContent}><EnergyNumber testId="day-kcal-center" text={center.number}/><small>{center.label}</small></div>
    </div>
    <div className={styles.side} data-side="target"><span className={styles.caption}>{t('ration.goal')}</span><EnergyNumber testId="day-kcal-target" text={target}/>{showGoalAction?<div className={styles.targetFooter}><small>{t('common.kcal')}</small><Button data-testid="mealPlan.dayRationDashboard.setGoal" variant="text" className={styles.goalLink} onClick={showGoalAction}>{t('ration.setGoal')}</Button></div>:<small>{t('common.kcal')}</small>}</div>
  </div>
}

export function DayRationDashboard({selected,today,totals,targets,loading,settingsReady,onChange,onOpenSettings}:{
  selected:string;today:string;totals?:NutritionTotals;targets?:NutritionTargets;loading:boolean;settingsReady:boolean;
  onChange:(date:string)=>void;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void
}){
  const {locale,t}=useLocale()
  const descriptionId=useId()
  const data=progressForDay(totals,targets)
  const incomplete=Object.values(data).some(item=>item.incomplete)
  const estimated=Object.values(data).some(item=>item.estimated)
  const notice=loading?t('ration.loading'):!totals?t('ration.failed'):
    incomplete?t('ration.incompleteTitle')+(Object.values(data).some(item=>item.incomplete&&item.actual!==null)?' · '+t('ration.knownLegend'):'')+
      (data.kcal.knownDifference!==null?' · '+(data.kcal.knownDifference<0?(data.kcal.estimated?t('ration.surplusEstimated'):t('ration.surplusKnown')):(data.kcal.estimated?t('ration.remainingEstimated'):t('ration.remainingKnown'))):''):
    estimated?t('ration.estimatedNutrition'):t('ration.dayNutrition')
  // The status announces passive reads; aria-busy marks blocking operations
  // in the app guard, so do not mark day/date lookups as active edits.
  return <Card className={styles.dashboard} aria-label={t('ration.dailyProgress')} aria-describedby={descriptionId} data-testid="day-ration-dashboard">
    <Energy data={data.kcal} settingsReady={settingsReady} onOpenSettings={onOpenSettings} readState={loading?'loading':totals?'ready':'error'}/>
    <div className={styles.macros} role="group" aria-label={t('ration.macroProgress')}>
      {(['proteinG','fatG','carbsG'] as const).map(key=>{
        const item=data[key],label=t(`common.nutrient.${key}`)
        return <div key={key} data-testid={"day-macro-"+key} className={styles.macro} data-over={item.over||undefined} {...progressAttributes(locale,t,item,label,t('common.unit.g'))}>
          <div className={styles.macroLabel}><span>{label}</span><strong className={styles.macroAmount}><span>{breakable(actualText(locale,item))}{item.target!==null?' / '+breakable(fmt(locale,item.target)):''}{' '}{t('common.unit.g')}{' '}{item.over&&<small aria-hidden="true">↑</small>}</span></strong></div>
          <div className={styles.track} aria-hidden="true"><div style={{width:(item.ratio??0)*100+'%'}}/></div>
        </div>
      })}
    </div>
    <span id={descriptionId} hidden>{t('ration.legendNotice',{notice})}</span>
    <span role="status" className={styles.srOnly}>{loading||!totals?notice:''}</span>
    <DateNavigation selected={selected} today={today} onChange={onChange} stable/>
  </Card>
}
