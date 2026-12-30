import {useLocale} from '../../i18n/react'
import type {BuiltInLocale} from '../../i18n/locale'
import type {Translate} from '../../i18n/types'
import type {MouseEvent} from 'react'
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
function Energy({data,settingsReady,onOpenSettings}:{data:DayNutrientProgress;settingsReady:boolean;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void}){
  const {locale,t}=useLocale()
  const center=data.difference!==null?{number:(data.estimated?'≈ ':'')+fmt(locale,Math.abs(data.difference)),label:data.difference<0?t('ration.overTitle'):t('ration.remaining')}:
    data.knownDifference!==null?{number:(data.knownDifference<0?'≥ ':'≤ ')+fmt(locale,data.knownDifference<0?Math.floor(-data.knownDifference*100)/100:Math.ceil(data.knownDifference*100)/100),label:data.knownDifference<0?t('ration.overTitle'):t('ration.remaining')}:
    {number:data.incomplete?'?':actualText(locale,data),label:t('starter.kcal')}
  const centerDescription=data.difference===null&&data.knownDifference===null?undefined:t('ration.centerDescription',{label:center.label,value:center.number.replace(/^≤ /,t('ration.atMost')+' ').replace(/^≥ /,t('ration.atLeast')+' ').replace(/^≈ /,t('ration.about')+' ')})+(data.incomplete&&data.estimated?' '+t('ration.estimatedQualifier'):'')
  const actual=actualText(locale,data),target=data.target!==null&&data.target>0?fmt(locale,data.target):'—'
  // Extremely long localized numerals need more room than the three-column card;
  // never shorten or clip the bounds/uncertainty markers to keep the alignment.
  const longest=Math.max(actual.length,center.number.length,target.length)
  const wide=longest>16||center.number.length>11
  const showGoalAction=settingsReady&&!(data.target!==null&&data.target>0)&&onOpenSettings
  return <div className={styles.energy} data-wide={wide||undefined} data-extreme={longest>20||undefined} data-goal-action={Boolean(showGoalAction)||undefined}>
    <div className={styles.side} data-side="actual"><span className={styles.caption}>{t('ration.eaten')}</span><strong data-testid="day-kcal-actual">{actual}</strong><small>{t('starter.kcal')}</small></div>
    <div className={styles.energyCenter} data-long={center.number.length>16||undefined} data-over={data.over||undefined} {...progressAttributes(locale,t,data,t('starter.calories'),t('starter.kcal'),centerDescription)}>
      <svg viewBox="0 0 100 100" aria-hidden="true" className={styles.ring}>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--surface-container)" strokeWidth="var(--stroke-ring)"/>
        {data.ratio!==null&&<circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" strokeWidth="var(--stroke-ring)" strokeLinecap="round" pathLength="100"
          className={styles.ringProgress} strokeOpacity={data.ratio>0?1:0} strokeDasharray={String(data.ratio*100)+' 100'} transform="rotate(-90 50 50)"/>}
      </svg>
      <div className={styles.centerContent}><strong data-testid="day-kcal-center">{center.number}</strong><small>{center.label}</small></div>
    </div>
    <div className={styles.side} data-side="target"><span className={styles.caption}>{t('ration.goal')}</span><strong data-testid="day-kcal-target">{target}</strong>
      {showGoalAction?<div className={styles.targetFooter}><small>{t('starter.kcal')}</small><Button variant="text" className={styles.goalLink} onClick={showGoalAction}>{t('ration.setGoal')}</Button></div>:<small>{t('starter.kcal')}</small>}
    </div>
  </div>
}

export function DayRationDashboard({selected,today,totals,targets,loading,settingsReady,onChange,onOpenSettings}:{
  selected:string;today:string;totals?:NutritionTotals;targets?:NutritionTargets;loading:boolean;settingsReady:boolean;
  onChange:(date:string)=>void;onOpenSettings?:(event:MouseEvent<HTMLButtonElement>)=>void
}){
  const {locale,t}=useLocale()
  const data=progressForDay(totals,targets)
  // The status announces passive reads; aria-busy marks blocking operations
  // in the app guard, so do not mark day/date lookups as active edits.
  return <Card className={styles.dashboard} aria-label={t('ration.dailyProgress')} data-testid="day-ration-dashboard">
    <Energy data={data.kcal} settingsReady={settingsReady} onOpenSettings={onOpenSettings}/>
    <div className={styles.macros} aria-label={t('ration.macroProgress')}>
      {(['proteinG','fatG','carbsG'] as const).map(key=>{
        const item=data[key],label=t(`norm.metric.${key}`)
        return <div key={key} className={styles.macro} data-over={item.over||undefined} {...progressAttributes(locale,t,item,label,t('starter.grams'))}>
          <div className={styles.macroLabel}><span>{label}</span><strong>{actualText(locale,item)}{item.target!==null?' / '+fmt(locale,item.target):''}{' '}{t('starter.grams')}{' '}{item.over&&<small>{t('ration.overShort')}</small>}</strong></div>
          <div className={styles.track} aria-hidden="true"><div style={{width:(item.ratio??0)*100+'%'}}/></div>
        </div>
      })}
    </div>
    {loading?<small role="status" className={styles.notice}>{t('ration.loading')}</small>:
      !totals?<small className={styles.notice}>{t('ration.failed')}</small>:
      Object.values(data).some(item=>item.incomplete)&&<small className={styles.notice}>{t('ration.incompleteTitle')}{Object.values(data).some(item=>item.incomplete&&item.actual!==null)?' · '+t('ration.knownLegend'):''}{data.kcal.knownDifference!==null?' · '+(data.kcal.knownDifference<0?(data.kcal.estimated?t('ration.surplusEstimated'):t('ration.surplusKnown')):(data.kcal.estimated?t('ration.remainingEstimated'):t('ration.remainingKnown'))):''}</small>}
    <DateNavigation selected={selected} today={today} onChange={onChange}/>
  </Card>
}
