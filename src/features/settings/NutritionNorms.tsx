import {useReportNotify} from '../diagnostics/ErrorReportProvider'
import {useRef,useState,type FormEvent} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {
  ACTIVITY_FACTORS,GOAL_FACTORS,MACRO_ENERGY,SEX_CONSTANTS,
  calculateNutritionTargets,nutritionTargetsForDate,parseProfileNumber,validateManualTargets,
  type NutritionGoals,type NutritionProfile,type NutritionTargets,
} from '../../domain/nutrition/targets'
import {planning} from '../../infrastructure/planning/repository'
import {trackAppOperation} from '../../app/updateGuard'
import {Badge,Button,Card,Chip,Field, ExpansionItem } from '../../ui/components'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {useCurrentLocalDate} from '../planning/common'
import styles from './NutritionNorms.module.css'

const labels={kcal:'Калории',proteinG:'Белки',fatG:'Жиры',carbsG:'Углеводы'} as const
const metricKeys=Object.keys(labels) as (keyof NutritionTargets)[]
const number=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
const factor=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3})
const activityLabels={minimal:'Минимальная',low:'Низкая',medium:'Средняя',high:'Высокая',veryHigh:'Очень высокая'} satisfies Record<NutritionProfile['activity'],string>
const activityHints={
  minimal:'Преимущественно сидячий образ жизни.',
  low:'Лёгкие нагрузки 1–3 раза в неделю.',
  medium:'Умеренные нагрузки 3–5 раз в неделю.',
  high:'Интенсивная активность почти ежедневно.',
  veryHigh:'Тяжёлая физическая работа или очень большие нагрузки.',
} satisfies Record<NutritionProfile['activity'],string>
const goalLabels={maintain:'Поддержание веса',lose:'Снижение веса',gain:'Набор веса'} satisfies Record<NutritionProfile['goal'],string>
const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'] as const
const activityKeys=Object.keys(activityLabels) as NutritionProfile['activity'][]
const goalKeys=Object.keys(goalLabels) as NutritionProfile['goal'][]

function NormGrid({targets,label}:{targets:NutritionTargets;label:string}){
  return <dl className={styles.metrics} aria-label={label} data-testid="nutrition-norm-grid">
    {metricKeys.map(key=><div key={key} className={styles.metric} data-testid={'norm-'+key}>
      <dt>{labels[key]}</dt><dd>{number.format(Math.round(targets[key]))}</dd><small className={styles.unit}>{key==='kcal'?'ккал/сут':'г/сут'}</small>
    </div>)}
  </dl>
}

/** Stored values, not a second target source. Unset is intentionally blank. */
type NormRead={goals?:NutritionGoals;error?:string}
export function NutritionNormsSettings(){
  const [editor,setEditor]=useState<'calculator'|'manual'|null>(null)
  const returnFocus=useRef<HTMLButtonElement|null>(null)
  const data=useLiveQuery(async():Promise<NormRead>=>{
    try{return {goals:(await planning.settings()).nutritionGoals}}
    catch(error){return {error:error instanceof Error?error.message:'Не удалось прочитать нормы.'}}
  },[])
  const goals=data?.goals,today=useCurrentLocalDate()
  const current=nutritionTargetsForDate(goals,today)
  const disabled=!data||Boolean(data.error)
  return <Card variant="outlined" className={styles.card} aria-label="Нормы КБЖУ">
    <h3>Нормы КБЖУ</h3>
    {data?.error?<p className={styles.error}>{data.error}</p>:!data?<p className={styles.muted}>Загрузка норм…</p>:goals?<>
      <Badge tone="neutral">{goals.mode==='auto'?'Расчётная норма':'Задано вручную'}</Badge>
      <NormGrid targets={current!} label="Действующая суточная норма"/>
      {goals.mode==='auto'&&goals.profile?.training&&<Badge tone="info">Тренировки: {goals.profile.training.weekdays.map(day=>weekdays[day-1]).join(', ')}</Badge>}
    </>:<p className={styles.muted}>Нормы пока не заданы. Укажите свои значения или рассчитайте ориентир.</p>}
    <div className={styles.actions}>
      <Button variant="tonal" icon="edit" disabled={disabled||Boolean(editor)} onClick={event=>{returnFocus.current=event.currentTarget;setEditor('manual')}}>Задать вручную</Button>
      <Button variant="secondary" icon="info" disabled={disabled||Boolean(editor)} onClick={event=>{returnFocus.current=event.currentTarget;setEditor('calculator')}}>Рассчитать норму</Button>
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
  const sexConstant=draft.sex?SEX_CONSTANTS[draft.sex]:undefined
  return <ExpansionItem className={styles.method} heading={<>Как рассчитано</>}>
    <div className={styles.methodContent}>
      <p>Формула Миффлина — Сан Жеора (1990): REE = 10 × вес (кг) + 6,25 × рост (см) − 5 × возраст (лет) + константа пола ({SEX_CONSTANTS.male} для мужского, {SEX_CONSTANTS.female} для женского{sexConstant!==undefined?'; выбрано '+sexConstant:''}). Это оценка расхода энергии в покое, а не измерение.</p>
      <p>TDEE = REE × активность{draft.activity?' ('+factor.format(ACTIVITY_FACTORS[draft.activity])+')':''}. Калорийность = TDEE × коэффициент цели ({factor.format(GOAL_FACTORS[draft.goal])}). Эти множители — приближённые допущения калькулятора, не часть исследования Миффлина.</p>
      <p>Распределение энергии: белки — {MACRO_ENERGY.proteinG*100}%, жиры — {MACRO_ENERGY.fatG*100}%, углеводы — {MACRO_ENERGY.carbsG*100}%. Перевод в граммы: 4, 9 и 4 ккал на грамм соответственно. Это один вариант в пределах диапазонов AMDR, не персональное назначение.</p>
      <p>Пределы калькулятора: возраст 19–78 лет, рост 100–250 см, вес до 350 кг. При снижении веса ИМТ не ниже 18,5. Порог 1200 ккал — техническое ограничение, а не универсальная безопасная норма. При оценке белка ниже 0,8 г/кг требуется индивидуальный пересмотр. Итоги показаны округлёнными; сохраняются до округления.</p>
      <p>Источники:</p>
      <ul>
        <li><a href="https://pubmed.ncbi.nlm.nih.gov/2305711/" target="_blank" rel="noopener noreferrer">Mifflin et al., исследование REE (1990), DOI 10.1093/ajcn/51.2.241</a></li>
        <li><a href="https://www.nationalacademies.org/read/10872/chapter/13" target="_blank" rel="noopener noreferrer">National Academies, таблицы DRI: AMDR и ориентир белка для взрослых</a></li>
        <li><a href="https://www.niddk.nih.gov/health-information/weight-management/body-weight-planner" target="_blank" rel="noopener noreferrer">NIH/NIDDK Body Weight Planner — ограничения применимости (другая модель)</a></li>
      </ul>
    </div>
  </ExpansionItem>
}
function CalculatorDialog({previous,onDone,returnFocusRef}:EditorProps&{previous?:NutritionProfile}){
  const [draft,setDraft]=useState(()=>initialDraft(previous))
  const [touched,setTouched]=useState<Partial<Record<keyof FormDraft,boolean>>>({})
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState('')
  const lock=useRef(false),{notify,notifyError}=useReportNotify()
  const partial=parsedDraft(draft),result=calculateNutritionTargets(partial),profile=completeProfile(partial)
  function change<K extends keyof FormDraft>(key:K,value:FormDraft[K]){setDraft(old=>({...old,[key]:value}));setSaveError('')}
  function touch(key:keyof FormDraft){setTouched(old=>({...old,[key]:true}))}
  function error(key:Exclude<keyof FormDraft,'trainingDays'|'trainingActivity'>){return result.ok?undefined:(draft[key]!==''||touched[key]?result.errors[key]:undefined)}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();event.stopPropagation()
    if(lock.current||!result.ok||!profile)return
    lock.current=true;setBusy(true);setSaveError('')
    try{
      await trackAppOperation(()=>planning.applyNutritionProfile(profile))
      notify('Нормы КБЖУ обновлены.','success');onDone()
    }catch(error){
      const message=error instanceof Error?error.message:'Не удалось сохранить нормы КБЖУ.'
      setSaveError(message);notifyError(message,error)
    }finally{lock.current=false;setBusy(false)}
  }
  return <EntityDialogShell title="Расчёт суточной нормы КБЖУ" onCancel={onDone} returnFocusRef={returnFocusRef} closeLabel="Закрыть расчёт нормы">
    {close=><form className={styles.form} noValidate onSubmit={submit} aria-busy={busy}>
      <p>Укажите параметры, чтобы оценить суточную потребность в энергии и нутриентах.</p>
      <div className={styles.fields}>
        <Field label="Пол для формулы" hint="Определяет константу формулы расхода энергии." error={error('sex')}>
          <select name="sex" required disabled={busy} value={draft.sex} onBlur={()=>touch('sex')} onChange={event=>change('sex',event.target.value as FormDraft['sex'])}>
            <option value="">Не выбран</option><option value="male">Мужской</option><option value="female">Женский</option>
          </select>
        </Field>
        <Field label="Возраст, лет" error={error('ageYears')}><input name="ageYears" required disabled={busy} inputMode="numeric" value={draft.ageYears} onBlur={()=>touch('ageYears')} onChange={event=>change('ageYears',event.target.value)} autoComplete="off"/></Field>
        <Field label="Вес, кг" error={error('weightKg')}><input name="weightKg" required disabled={busy} inputMode="decimal" value={draft.weightKg} onBlur={()=>touch('weightKg')} onChange={event=>change('weightKg',event.target.value)} autoComplete="off"/></Field>
        <Field label="Рост, см" error={error('heightCm')}><input name="heightCm" required disabled={busy} inputMode="decimal" value={draft.heightCm} onBlur={()=>touch('heightCm')} onChange={event=>change('heightCm',event.target.value)} autoComplete="off"/></Field>
        <Field label={draft.trainingDays.length?'Активность в обычный день':'Активность'} hint={draft.trainingDays.length?undefined:draft.activity?activityHints[draft.activity]:'Выберите обычный уровень физической нагрузки.'} error={error('activity')}>
          <select name="activity" required disabled={busy} value={draft.activity} onBlur={()=>touch('activity')} onChange={event=>change('activity',event.target.value as FormDraft['activity'])}>
            <option value="">Не выбрана</option>{activityKeys.map(key=><option value={key} key={key}>{activityLabels[key]}{draft.trainingDays.length?' (×'+factor.format(ACTIVITY_FACTORS[key])+')':' — '+activityHints[key]}</option>)}
          </select>
        </Field>
        <Field label="Цель" error={error('goal')}><select name="goal" required disabled={busy} value={draft.goal} onChange={event=>change('goal',event.target.value as FormDraft['goal'])}>
          {goalKeys.map(key=><option value={key} key={key}>{goalLabels[key]}</option>)}
        </select></Field>
      </div>
      <fieldset className={styles.trainingDays}>
        <legend>Дни тренировок</legend>
        <div className={styles.weekdays} role="group" aria-label="Дни тренировок">
          {weekdays.map((day,index)=><Chip key={day} disabled={busy} selected={draft.trainingDays.includes(index+1)} onClick={()=>change('trainingDays',draft.trainingDays.includes(index+1)?draft.trainingDays.filter(d=>d!==index+1):[...draft.trainingDays,index+1].sort((a,b)=>a-b))}>{day}</Chip>)}
        </div>
        {draft.trainingDays.length>0&&<Field label="Активность в тренировочный день" error={!result.ok?result.errors.training:undefined}>
          <select name="trainingActivity" required disabled={busy} value={draft.trainingActivity} onChange={event=>change('trainingActivity',event.target.value as FormDraft['trainingActivity'])}>
            <option value="">Не выбрана</option>{activityKeys.map(key=><option key={key} value={key}>{activityLabels[key]} (×{factor.format(ACTIVITY_FACTORS[key])})</option>)}
          </select>
        </Field>}
      </fieldset>
      <div className={styles.warning}>
        <p>Ориентир для взрослых 19–78 лет, не медицинское назначение. Не используйте его при беременности, грудном вскармливании или лечебном питании. В этих случаях обсудите норму со специалистом и задайте её вручную.</p>
        <Field label="Применимость расчёта" error={error('applicable')}>
          <select name="applicable" required disabled={busy} value={draft.applicable} onBlur={()=>touch('applicable')} onChange={event=>change('applicable',event.target.value as FormDraft['applicable'])}>
            <option value="">Не подтверждена</option><option value="yes">Ограничения не относятся ко мне</option><option value="no">Не подходит или не уверен(а)</option>
          </select>
        </Field>
      </div>
      {result.ok?<section className={styles.result} aria-label="Предварительный расчёт" aria-live="polite">
        <h3>Суточная оценка</h3>
        <NormGrid targets={result.targets} label={result.training?"Норма в обычный день":"Предварительная суточная норма"}/>
        {result.training&&<><h3>День тренировки</h3><NormGrid targets={result.training.targets} label="Норма в тренировочный день"/><h3>Средняя за неделю</h3><NormGrid targets={result.training.average} label="Средняя суточная норма за неделю"/></>}
        <dl className={styles.secondaryMetrics}>
          <div><dt>Расход в покое (REE / BMR)</dt><dd>{number.format(result.ree)} ккал/сут</dd></div>
          <div><dt>Расход с активностью (TDEE)</dt><dd>{number.format(result.tdee)} ккал/сут</dd></div>
          {result.training&&<div><dt>TDEE в тренировочный день</dt><dd>{number.format(result.training.tdee)} ккал/сут</dd></div>}
        </dl>
      </section>:result.errors.result?<p className={styles.error} role="status">{result.errors.result}</p>:<p className={styles.muted}>Заполните обязательные поля и подтвердите применимость. Результат появится после проверки.</p>}
      <MethodDetails draft={draft}/>
      {saveError&&<p className={styles.error}>{saveError}</p>}
      <div className={styles.actions}>
        <Button variant="secondary" disabled={busy} onClick={close}>Отмена</Button>
        <Button type="submit" icon="check" disabled={busy||!result.ok||!profile}>{busy?'Сохранение…':'Применить'}</Button>
      </div>
      <small className={styles.muted}>Параметры и нормы сохраняются только на этом устройстве после применения.</small>
    </form>}
  </EntityDialogShell>
}

function ManualNormDialog({current,onDone,returnFocusRef}:EditorProps&{current?:NutritionTargets}){
  const [draft,setDraft]=useState(()=>Object.fromEntries(metricKeys.map(key=>[key,current?String(current[key]):''])) as Record<keyof NutritionTargets,string>)
  const [touched,setTouched]=useState<Partial<Record<keyof NutritionTargets,boolean>>>({})
  const [busy,setBusy]=useState(false),[saveError,setSaveError]=useState('')
  const {notify,notifyError}=useReportNotify(),lock=useRef(false)
  const parsed=Object.fromEntries(metricKeys.map(key=>[key,parseProfileNumber(draft[key])])) as Record<keyof NutritionTargets,number|null>
  const valid=metricKeys.every(key=>parsed[key]!==null&&(key==='kcal'?parsed[key]!>0:parsed[key]!>=0))
  function fieldError(key:keyof NutritionTargets){if(!draft[key]&&!touched[key])return;const value=parsed[key];if(value===null||(key==='kcal'?value<=0:value<0))return key==='kcal'?'Укажите положительную калорийность.':'Введите неотрицательное количество.'}
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();event.stopPropagation()
    if(!valid||lock.current)return
    lock.current=true;setBusy(true);setSaveError('')
    try{
      // Full set validated and written atomically by the repository.
      const targets=validateManualTargets({kcal:parsed.kcal!,proteinG:parsed.proteinG!,fatG:parsed.fatG!,carbsG:parsed.carbsG!})
      await trackAppOperation(()=>planning.saveManualNutritionTargets(targets))
      notify('Нормы КБЖУ обновлены.','success');onDone()
    }catch(error){const message=error instanceof Error?error.message:'Не удалось сохранить нормы.';setSaveError(message);notifyError(message,error)}
    finally{lock.current=false;setBusy(false)}
  }
  return <EntityDialogShell title="Ручная настройка нормы КБЖУ" onCancel={onDone} returnFocusRef={returnFocusRef} closeLabel="Закрыть настройку нормы">
    {close=><form className={styles.form} noValidate onSubmit={submit} aria-busy={busy}>
      <p>Ручная норма действует каждый день. Вводите значения, согласованные со специалистом, если вам требуется лечебное питание или особая норма.</p>
      <div className={styles.fields}>{metricKeys.map(key=><Field key={key} label={labels[key]+(key==='kcal'?', ккал/сут':', г/сут')} error={fieldError(key)}>
        <input name={key} required disabled={busy} inputMode="decimal" value={draft[key]} onBlur={()=>setTouched(old=>({...old,[key]:true}))} onChange={event=>{setDraft(old=>({...old,[key]:event.target.value}));setSaveError('')}} autoComplete="off"/>
      </Field>)}</div>
      {saveError&&<p className={styles.error}>{saveError}</p>}
      <div className={styles.actions}><Button variant="secondary" disabled={busy} onClick={close}>Отмена</Button><Button type="submit" icon="check" disabled={busy||!valid}>{busy?'Сохранение…':'Сохранить нормы'}</Button></div>
    </form>}
  </EntityDialogShell>
}
