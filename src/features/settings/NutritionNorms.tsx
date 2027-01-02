import {message,renderMessage,type MessageInput} from '../../i18n/message'
import {planningFailureMessage} from '../../i18n/planningFailure'
import {useLocale} from '../../i18n/react'
import type {BuiltInLocale} from '../../i18n/locale'
import {formatNumber} from '../../i18n/translate'
import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {useRef,useState,type FormEvent} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {
  ACTIVITY_FACTORS,GOAL_FACTORS,MACRO_ENERGY,SEX_CONSTANTS,
  calculateNutritionTargets,nutritionTargetsForDate,parseProfileNumber,validateManualTargets,nutritionTargetFailureMessage,
  type NutritionGoals,type NutritionProfile,type NutritionTargets,
} from '../../domain/nutrition/targets'
import {planning} from '../../infrastructure/planning/repository'
import {trackAppOperation} from '../../app/updateGuard'
import {Badge,Button,Card,Chip,Field, ExpansionItem } from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {useCurrentLocalDate} from '../planning/common'
import styles from './NutritionNorms.module.css'

const metricKeys=['kcal','proteinG','fatG','carbsG'] as const
const activityKeys=Object.keys(ACTIVITY_FACTORS) as NutritionProfile['activity'][]
const goalKeys=Object.keys(GOAL_FACTORS) as NutritionProfile['goal'][]
function weekdaysFor(locale:BuiltInLocale){
 const formatter=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'})
 return Array.from({length:7},(_,index)=>{const day=formatter.format(new Date(Date.UTC(2024,0,1+index)));return day[0]!.toLocaleUpperCase(locale)+day.slice(1)})
}
function NormGrid({targets,label}:{targets:NutritionTargets;label:string}){
  const {locale,t}=useLocale()
  return <dl className={styles.metrics} aria-label={label} data-testid="nutrition-norm-grid">
    {metricKeys.map(key=><div key={key} className={styles.metric} data-testid={'norm-'+key}>
      <dt>{t(`common.nutrient.${key}`)}</dt><dd>{formatNumber(locale,Math.round(targets[key]))}</dd><small className={styles.unit}>{key==='kcal'?t('norm.kcalDay'):t('norm.gramsDay')}</small>
    </div>)}
  </dl>
}

/** Stored values, not a second target source. Unset is intentionally blank. */
type NormRead={goals?:NutritionGoals;error?:MessageInput}
export function NutritionNormsSettings(){
  const {locale,t}=useLocale()
  const weekdays=weekdaysFor(locale)
  const [editor,setEditor]=useState<'calculator'|'manual'|null>(null)
  const returnFocus=useRef<HTMLButtonElement|null>(null)
  const data=useLiveQuery(async():Promise<NormRead>=>{
    try{return {goals:(await planning.settings()).nutritionGoals}}
    catch(error){return {error:nutritionTargetFailureMessage(error)??planningFailureMessage(error)??message('norm.readError')}}
  },[])
  const goals=data?.goals,today=useCurrentLocalDate()
  const current=nutritionTargetsForDate(goals,today)
  const disabled=!data||Boolean(data.error)
  return <Card variant="outlined" className={styles.card} aria-label={t('norm.title')} data-testid="nutrition-settings-panel">
    <h3>{t('norm.title')}</h3>
    {data?.error?<p className={styles.error}>{renderMessage(t,data.error)}</p>:!data?<p className={styles.muted}>{t('norm.loading')}</p>:goals?<>
      <Badge tone="neutral">{goals.mode==='auto'?t('norm.auto'):t('norm.manual')}</Badge>
      <NormGrid targets={current!} label={t('norm.current')}/>
      {goals.mode==='auto'&&goals.profile?.training&&<Badge tone="info">{t('norm.trainingBadge',{days:goals.profile.training.weekdays.map(day=>weekdays[day-1]).join(', ')})}</Badge>}
    </>:<p className={styles.muted}>{t('norm.unset')}</p>}
    <div className={styles.actions}>
      <Button data-testid="settings.nutrition.manual" variant="tonal" icon="edit" disabled={disabled||Boolean(editor)} onClick={event=>{returnFocus.current=event.currentTarget;setEditor('manual')}}>{t('norm.manualButton')}</Button>
      <Button data-testid="settings.nutrition.calculate" variant="secondary" icon="info" disabled={disabled||Boolean(editor)} onClick={event=>{returnFocus.current=event.currentTarget;setEditor('calculator')}}>{t('norm.calculateButton')}</Button>
    </div>
    {editor==='calculator'&&<CalculatorDialog previous={goals?.profile} returnFocusRef={returnFocus} onDone={()=>setEditor(null)}/>}
    {editor==='manual'&&<ManualNormDialog current={current} returnFocusRef={returnFocus} onDone={()=>setEditor(null)}/>}
  </Card>
}

type EditorProps={returnFocusRef:{readonly current:HTMLElement|null};onDone:()=>void}
type FormDraft={
  sex:NutritionProfile['sex']|'';ageYears:string;weightKg:string;heightCm:string;
  activity:NutritionProfile['activity']|'';trainingDays:number[];trainingActivity:NutritionProfile['activity']|'';goal:NutritionProfile['goal'];applicable:''|'yes'|'no'
}
function initialDraft(profile?:NutritionProfile):FormDraft{
  return {sex:profile?.sex??'',ageYears:profile?String(profile.ageYears):'',weightKg:profile?String(profile.weightKg):'',
    heightCm:profile?String(profile.heightCm):'',activity:profile?.activity??'',trainingDays:[...profile?.training?.weekdays??[]],trainingActivity:profile?.training?.activity??'',goal:profile?.goal??'maintain',
    // Health circumstances can change. Recheck applicability on each calculation.
    applicable:''}
}
function parsedDraft(draft:FormDraft):Partial<NutritionProfile>{
  const ageYears=parseProfileNumber(draft.ageYears),weightKg=parseProfileNumber(draft.weightKg),heightCm=parseProfileNumber(draft.heightCm)
  return {sex:draft.sex||undefined,ageYears:ageYears??undefined,weightKg:weightKg??undefined,heightCm:heightCm??undefined,
    activity:draft.activity||undefined,goal:draft.goal,applicable:draft.applicable==='yes',...(draft.trainingDays.length?{training:{weekdays:draft.trainingDays,activity:draft.trainingActivity as NutritionProfile['activity']}}:{})}
}
function completeProfile(partial:Partial<NutritionProfile>):NutritionProfile|undefined{
  const {sex,ageYears,weightKg,heightCm,activity,goal,applicable,training}=partial
  if(!sex||ageYears===undefined||weightKg===undefined||heightCm===undefined||!activity||!goal||applicable!==true)return
  return {sex,ageYears,weightKg,heightCm,activity,goal,applicable,...(training?{training}:{})}
}

function MethodDetails({draft}:{draft:FormDraft}){
  const {locale,t}=useLocale()
  const sexConstant=draft.sex?SEX_CONSTANTS[draft.sex]:undefined
  return <ExpansionItem data-testid="settings.nutritionNorms.method" className={styles.method} heading={<>{t('norm.method')}</>}>
    <div className={styles.methodContent}>
      <p>{sexConstant===undefined?t('norm.formula',{male:SEX_CONSTANTS.male,female:SEX_CONSTANTS.female}):t('norm.formulaSelected',{male:SEX_CONSTANTS.male,female:SEX_CONSTANTS.female,selected:sexConstant})}</p>
      <p>{draft.activity?t('norm.activityFormulaSelected',{activity:formatNumber(locale,ACTIVITY_FACTORS[draft.activity],{maximumFractionDigits:3}),goal:formatNumber(locale,GOAL_FACTORS[draft.goal],{maximumFractionDigits:3})}):t('norm.activityFormula',{goal:formatNumber(locale,GOAL_FACTORS[draft.goal],{maximumFractionDigits:3})})}</p>
      <p>{t('norm.macroFormula',{protein:MACRO_ENERGY.proteinG*100,fat:MACRO_ENERGY.fatG*100,carbs:MACRO_ENERGY.carbsG*100})}</p>
      <p>{t('norm.calculatorLimits')}</p>
      <p>{t('norm.sources')}</p>
      <ul>
        <li><a data-testid="settings.nutritionNorms.mifflinSource" href="https://pubmed.ncbi.nlm.nih.gov/2305711/" target="_blank" rel="noopener noreferrer">{t('norm.mifflinSource')}</a></li>
        <li><a data-testid="settings.nutritionNorms.driSource" href="https://www.nationalacademies.org/read/10872/chapter/13" target="_blank" rel="noopener noreferrer">{t('norm.driSource')}</a></li>
        <li><a data-testid="settings.nutritionNorms.nihSource" href="https://www.niddk.nih.gov/health-information/weight-management/body-weight-planner" target="_blank" rel="noopener noreferrer">{t('norm.nihSource')}</a></li>
      </ul>
    </div>
  </ExpansionItem>
}
function CalculatorDialog({previous,onDone,returnFocusRef}:EditorProps&{previous?:NutritionProfile}){
  const {locale,t}=useLocale()
  const weekdays=weekdaysFor(locale)
  const factor=new Intl.NumberFormat(locale,{maximumFractionDigits:3})
  const number=new Intl.NumberFormat(locale,{maximumFractionDigits:1})
  const [draft,setDraft]=useState(()=>initialDraft(previous))
  const [touched,setTouched]=useState<Partial<Record<keyof FormDraft,boolean>>>({})
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState<MessageInput>('')
  const lock=useRef(false),{notify,notifyError}=useReportNotify()
  const partial=parsedDraft(draft),result=calculateNutritionTargets(partial),profile=completeProfile(partial)
  function change<K extends keyof FormDraft>(key:K,value:FormDraft[K]){setDraft(old=>({...old,[key]:value}));setSaveError('')}
  function touch(key:keyof FormDraft){setTouched(old=>({...old,[key]:true}))}
  function error(key:Exclude<keyof FormDraft,'trainingDays'|'trainingActivity'>){return result.ok?undefined:(draft[key]!==''||touched[key]?translateError(key):undefined)}
  function translateError(key:keyof NutritionProfile|'result'){if(result.ok)return;const code=result.errorCodes[key];return code?t(`norm.error.${code}`):undefined}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();event.stopPropagation()
    if(lock.current||!result.ok||!profile)return
    lock.current=true;setBusy(true);setSaveError('')
    try{
      await trackAppOperation(()=>planning.applyNutritionProfile(profile))
      notify(message('norm.updated'),'success');onDone()
    }catch(error){
      const description=nutritionTargetFailureMessage(error)??planningFailureMessage(error)??message('norm.saveError')
      setSaveError(description);notifyError(description,error)
    }finally{lock.current=false;setBusy(false)}
  }
  return <EntityDialogShell testId="settings.nutrition.calculatorDialog" title={t('norm.calculatorTitle')} onCancel={onDone} returnFocusRef={returnFocusRef} closeLabel={t('norm.calculatorClose')}>
    {close=><form className={styles.form} noValidate onSubmit={submit} aria-busy={busy}>
      <p>{t('norm.calculatorIntro')}</p>
      <div className={styles.fields}>
        <Field label={t('norm.sex')} hint={t('norm.sexHint')} error={error('sex')}>
          <select data-testid="settings.nutrition.sex" name="sex" required disabled={busy} value={draft.sex} onBlur={()=>touch('sex')} onChange={event=>change('sex',event.target.value as FormDraft['sex'])}>
            <option value="">{t('norm.notSelectedSex')}</option><option value="male">{t('norm.male')}</option><option value="female">{t('norm.female')}</option>
          </select>
        </Field>
        <Field label={t('norm.age')} error={error('ageYears')}><input data-testid="settings.nutritionNorms.age" name="ageYears" required disabled={busy} inputMode="numeric" value={draft.ageYears} onBlur={()=>touch('ageYears')} onChange={event=>change('ageYears',event.target.value)} autoComplete="off"/></Field>
        <Field label={t('norm.weight')} error={error('weightKg')}><input data-testid="settings.nutritionNorms.weight" name="weightKg" required disabled={busy} inputMode="decimal" value={draft.weightKg} onBlur={()=>touch('weightKg')} onChange={event=>change('weightKg',event.target.value)} autoComplete="off"/></Field>
        <Field label={t('norm.height')} error={error('heightCm')}><input data-testid="settings.nutritionNorms.height" name="heightCm" required disabled={busy} inputMode="decimal" value={draft.heightCm} onBlur={()=>touch('heightCm')} onChange={event=>change('heightCm',event.target.value)} autoComplete="off"/></Field>
        <Field label={draft.trainingDays.length?t('norm.restActivity'):t('norm.activity')} hint={draft.trainingDays.length?undefined:draft.activity?t(`norm.activityHint.${draft.activity}`):t('norm.activityChoose')} error={error('activity')}>
          <select data-testid="settings.nutritionNorms.activityInfo" name="activity" required disabled={busy} value={draft.activity} onBlur={()=>touch('activity')} onChange={event=>change('activity',event.target.value as FormDraft['activity'])}>
            <option value="">{t('norm.notSelectedActivity')}</option>{activityKeys.map(key=><option value={key} key={key}>{draft.trainingDays.length?t('norm.activityFactor',{name:t(`norm.activity.${key}`),factor:factor.format(ACTIVITY_FACTORS[key])}):t('norm.activityInfo',{name:t(`norm.activity.${key}`),hint:t(`norm.activityHint.${key}`)})}</option>)}
          </select>
        </Field>
        <Field label={t('norm.goal')} error={error('goal')}><select data-testid="settings.nutritionNorms.goal" name="goal" required disabled={busy} value={draft.goal} onChange={event=>change('goal',event.target.value as FormDraft['goal'])}>
          {goalKeys.map(key=><option value={key} key={key}>{t(`norm.goal.${key}`)}</option>)}
        </select></Field>
      </div>
      <fieldset className={styles.trainingDays}>
        <legend>{t('norm.trainingDays')}</legend>
        <div className={styles.weekdays} role="group" aria-label={t('norm.trainingDays')}>
          {weekdays.map((day,index)=><Chip data-testid="settings.nutrition.trainingDay" key={index} disabled={busy} selected={draft.trainingDays.includes(index+1)} onClick={()=>change('trainingDays',draft.trainingDays.includes(index+1)?draft.trainingDays.filter(d=>d!==index+1):[...draft.trainingDays,index+1].sort((a,b)=>a-b))}>{day}</Chip>)}
        </div>
        {draft.trainingDays.length>0&&<Field label={t('norm.trainingActivity')} error={translateError('training')}>
          <select data-testid="settings.nutritionNorms.activityFactor" name="trainingActivity" required disabled={busy} value={draft.trainingActivity} onChange={event=>change('trainingActivity',event.target.value as FormDraft['trainingActivity'])}>
            <option value="">{t('norm.notSelectedActivity')}</option>{activityKeys.map(key=><option key={key} value={key}>{t('norm.activityFactor',{name:t(`norm.activity.${key}`),factor:factor.format(ACTIVITY_FACTORS[key])})}</option>)}
          </select>
        </Field>}
      </fieldset>
      <div className={styles.warning}>
        <p>{t('norm.medicalWarning')}</p>
        <Field label={t('norm.applicable')} error={error('applicable')}>
          <select data-testid="settings.nutritionNorms.applicable" name="applicable" required disabled={busy} value={draft.applicable} onBlur={()=>touch('applicable')} onChange={event=>change('applicable',event.target.value as FormDraft['applicable'])}>
            <option value="">{t('norm.notConfirmed')}</option><option value="yes">{t('norm.yesApplicable')}</option><option value="no">{t('norm.noApplicable')}</option>
          </select>
        </Field>
      </div>
      {result.ok?<section className={styles.result} aria-label={t('norm.preview')} aria-live="polite">
        <h3>{t('norm.dailyEstimate')}</h3>
        <NormGrid targets={result.targets} label={result.training?t('norm.restTarget'):t('norm.previewDaily')}/>
        {result.training&&<><h3>{t('norm.trainingDay')}</h3><NormGrid targets={result.training.targets} label={t('norm.trainingTarget')}/><h3>{t('norm.weekAverage')}</h3><NormGrid targets={result.training.average} label={t('norm.weekAverageTarget')}/></>}
        <dl className={styles.secondaryMetrics}>
          <div><dt>{t('norm.ree')}</dt><dd>{number.format(result.ree)}{' '}{t('norm.kcalDay')}</dd></div>
          <div><dt>{t('norm.tdee')}</dt><dd>{number.format(result.tdee)}{' '}{t('norm.kcalDay')}</dd></div>
          {result.training&&<div><dt>{t('norm.trainingTdee')}</dt><dd>{number.format(result.training.tdee)}{' '}{t('norm.kcalDay')}</dd></div>}
        </dl>
      </section>:result.errors.result?<p className={styles.error} role="status">{translateError('result')}</p>:<p className={styles.muted}>{t('norm.fillRequired')}</p>}
      <MethodDetails draft={draft}/>
      {saveError&&<p className={styles.error}>{renderMessage(t,saveError)}</p>}
      <div className={styles.actions}>
        <Button data-testid="settings.nutrition.calculatorCancel" variant="secondary" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
        <Button data-testid="settings.nutritionNorms.apply" type="submit" icon="check" disabled={busy||!result.ok||!profile}>{busy?t('norm.saving'):t('norm.apply')}</Button>
      </div>
      <small className={styles.muted}>{t('norm.local')}</small>
    </form>}
  </EntityDialogShell>
}

function ManualNormDialog({current,onDone,returnFocusRef}:EditorProps&{current?:NutritionTargets}){
  const {t}=useLocale()
  const [draft,setDraft]=useState(()=>Object.fromEntries(metricKeys.map(key=>[key,current?String(current[key]):''])) as Record<keyof NutritionTargets,string>)
  const [touched,setTouched]=useState<Partial<Record<keyof NutritionTargets,boolean>>>({})
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState<MessageInput>('')
  const {notify,notifyError}=useReportNotify(),lock=useRef(false)
  const parsed=Object.fromEntries(metricKeys.map(key=>[key,parseProfileNumber(draft[key])])) as Record<keyof NutritionTargets,number|null>
  const valid=metricKeys.every(key=>parsed[key]!==null&&(key==='kcal'?parsed[key]!>0:parsed[key]!>=0))
  function fieldError(key:keyof NutritionTargets){if(!draft[key]&&!touched[key])return;const value=parsed[key];if(value===null||(key==='kcal'?value<=0:value<0))return key==='kcal'?t('norm.positive'):t('norm.nonnegative')}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();event.stopPropagation()
    if(!valid||lock.current)return
    lock.current=true;setBusy(true);setSaveError('')
    try{
      // Full set validated and written atomically by the repository.
      const targets=validateManualTargets({kcal:parsed.kcal!,proteinG:parsed.proteinG!,fatG:parsed.fatG!,carbsG:parsed.carbsG!})
      await trackAppOperation(()=>planning.saveManualNutritionTargets(targets))
      notify(message('norm.updated'),'success');onDone()
    }catch(error){const description=nutritionTargetFailureMessage(error)??planningFailureMessage(error)??message('norm.manualSaveError');setSaveError(description);notifyError(description,error)}
    finally{lock.current=false;setBusy(false)}
  }
  return <EntityDialogShell testId="settings.nutrition.manualDialog" title={t('norm.manualTitle')} onCancel={onDone} returnFocusRef={returnFocusRef} closeLabel={t('norm.manualClose')}>
    {close=><form className={styles.form} noValidate onSubmit={submit} aria-busy={busy}>
      <p>{t('norm.manualIntro')}</p>
      <div className={styles.fields}>{metricKeys.map(key=><Field key={key} label={t('norm.metricWithUnit',{name:t(`common.nutrient.${key}`),unit:key==='kcal'?t('norm.kcalDay'):t('norm.gramsDay')})} error={fieldError(key)}>
        <input data-testid="settings.nutrition.manualMetric" data-inspector-variant={key} name={key} required disabled={busy} inputMode="decimal" value={draft[key]} onBlur={()=>setTouched(old=>({...old,[key]:true}))} onChange={event=>{setDraft(old=>({...old,[key]:event.target.value}));setSaveError('')}} autoComplete="off"/>
      </Field>)}</div>
      {saveError&&<p className={styles.error}>{renderMessage(t,saveError)}</p>}
      <div className={styles.actions}><Button data-testid="settings.nutrition.manualCancel" variant="secondary" disabled={busy} onClick={close}>{t('common.cancel')}</Button><Button data-testid="settings.nutritionNorms.save" type="submit" icon="check" disabled={busy||!valid}>{busy?t('norm.saving'):t('norm.save')}</Button></div>
    </form>}
  </EntityDialogShell>
}
