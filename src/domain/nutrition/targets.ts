import {DomainValidationError} from '../validationError'
/** Estimate for eligible adults; not a medical prescription. The activity
 * and goal multipliers and 20/30/50 split are this app's MVP assumptions. */
export const NUTRITION_ALGORITHM='mifflin-st-jeor-v1' as const
export const SEX_CONSTANTS={male:5,female:-161} as const
export const ACTIVITY_FACTORS={minimal:1.2,low:1.375,medium:1.55,high:1.725,veryHigh:1.9} as const
export const GOAL_FACTORS={maintain:1,lose:0.9,gain:1.1} as const
export const MACRO_ENERGY={proteinG:.2,fatG:.3,carbsG:.5} as const
export interface NutritionProfile{
 sex:keyof typeof SEX_CONSTANTS;ageYears:number;weightKg:number;heightCm:number;
 activity:keyof typeof ACTIVITY_FACTORS;goal:keyof typeof GOAL_FACTORS;
 /** Explicit confirmation that pregnancy, lactation and therapeutic nutrition do not apply. */
 applicable:boolean
 /** Optional ISO weekday schedule; each factor is total activity for that day. */
 training?:{weekdays:number[];activity:keyof typeof ACTIVITY_FACTORS}
}
export interface NutritionTargets{kcal:number;proteinG:number;fatG:number;carbsG:number}
export interface NutritionGoals{mode:'auto'|'manual';targets:NutritionTargets;profile?:NutritionProfile;algorithm?:typeof NUTRITION_ALGORITHM}
export type NutritionTargetErrors=Partial<Record<keyof NutritionProfile|'result',string>>
export type NutritionTargetErrorCode='missing'|'sex'|'age'|'weight'|'height'|'activity'|'goal'|'applicable'|'energy'|'bmi'|'protein'|'training'|'trainingInvalid'
export type NutritionTargetErrorCodes=Partial<Record<keyof NutritionProfile|'result',NutritionTargetErrorCode>>
export type NutritionTargetResult={ok:true;ree:number;tdee:number;bmi:number;targets:NutritionTargets;training?:{targets:NutritionTargets;tdee:number;average:NutritionTargets}}|{ok:false;errors:NutritionTargetErrors;errorCodes:NutritionTargetErrorCodes}
export function parseProfileNumber(raw:string):number|null{
 const value=raw.trim()
 if(!/^\d+(?:[.,]\d+)?$/.test(value))return null
 const parsed=Number(value.replace(',','.'))
 return Number.isFinite(parsed)?parsed:null
}
function hasOwn(value:object,key:unknown):boolean{return typeof key==='string'&&Object.hasOwn(value,key)}
function calculateDailyTargets(input:Partial<NutritionProfile>):NutritionTargetResult{
 if(!input||typeof input!=='object')return {ok:false,errors:{result:'Заполните параметры расчёта.'},errorCodes:{result:'missing'}}
 const profile=input as NutritionProfile
 const errors:NutritionTargetErrors={},errorCodes:NutritionTargetErrorCodes={}
 if(!hasOwn(SEX_CONSTANTS,profile.sex)){errors.sex='Выберите пол для формулы.';errorCodes.sex='sex'}
 if(!Number.isInteger(profile.ageYears)||profile.ageYears<19||profile.ageYears>78){errors.ageYears='Автоматический расчёт предназначен для возраста 19–78 лет. Установите норму вручную.';errorCodes.ageYears='age'}
 if(!Number.isFinite(profile.weightKg)||profile.weightKg<=0||profile.weightKg>350){errors.weightKg='Введите вес больше 0 и не более 350 кг.';errorCodes.weightKg='weight'}
 if(!Number.isFinite(profile.heightCm)||profile.heightCm<100||profile.heightCm>250){errors.heightCm='Введите рост от 100 до 250 см.';errorCodes.heightCm='height'}
 if(!hasOwn(ACTIVITY_FACTORS,profile.activity)){errors.activity='Выберите активность.';errorCodes.activity='activity'}
 if(!hasOwn(GOAL_FACTORS,profile.goal)){errors.goal='Выберите цель.';errorCodes.goal='goal'}
 if(profile.applicable!==true){errors.applicable='Расчёт не применяется при беременности, грудном вскармливании и лечебном питании. Установите норму вручную.';errorCodes.applicable='applicable'}
 if(Object.keys(errors).length)return {ok:false,errors,errorCodes}
 const bmi=profile.weightKg/(profile.heightCm/100)**2
 const ree=10*profile.weightKg+6.25*profile.heightCm-5*profile.ageYears+SEX_CONSTANTS[profile.sex]
 const tdee=ree*ACTIVITY_FACTORS[profile.activity],kcal=tdee*GOAL_FACTORS[profile.goal]
 const targets={kcal,proteinG:kcal*MACRO_ENERGY.proteinG/4,fatG:kcal*MACRO_ENERGY.fatG/9,carbsG:kcal*MACRO_ENERGY.carbsG/4}
 if(![bmi,ree,tdee,...Object.values(targets)].every(Number.isFinite)||ree<=0||tdee<=0||kcal<1200)return {ok:false,errors:{result:'Автоматическая оценка ниже технического порога 1200 ккал или некорректна. Установите норму вручную.'},errorCodes:{result:'energy'}}
 if(profile.goal==='lose'&&bmi<18.5)return {ok:false,errors:{result:'При ИМТ меньше 18,5 не применяется автоматическая цель снижения веса.'},errorCodes:{result:'bmi'}}
 if(targets.proteinG<.8*profile.weightKg)return {ok:false,errors:{result:'Оценка белка ниже 0,8 г/кг. Индивидуально пересмотрите норму и установите её вручную.'},errorCodes:{result:'protein'}}
 return {ok:true,ree,tdee,bmi,targets}
}
/** Keep the existing algorithm/guardrails for each explicitly selected activity. */
export function calculateNutritionTargets(input:Partial<NutritionProfile>):NutritionTargetResult{
 const rest=calculateDailyTargets(input)
 if(!input||input.training===undefined)return rest
 const training=input.training
 if(!training||typeof training!=='object'||Array.isArray(training)||Object.keys(training).some(key=>!['weekdays','activity'].includes(key))||!Array.isArray(training.weekdays)||training.weekdays.length<1||training.weekdays.length>7||training.weekdays.some(day=>!Number.isInteger(day)||day<1||day>7)||new Set(training.weekdays).size!==training.weekdays.length||!hasOwn(ACTIVITY_FACTORS,training.activity))
   return {ok:false,errors:{...(rest.ok?{}:rest.errors),training:'Выберите дни и активность тренировочного дня.'},errorCodes:{...(rest.ok?{}:rest.errorCodes),training:'training'}}
 if(!rest.ok)return rest
 const workout=calculateDailyTargets({...input,activity:training.activity,training:undefined})
 if(!workout.ok)return {ok:false,errors:{training:workout.errors.result??'Проверьте параметры тренировочного дня.'},errorCodes:{training:workout.errorCodes.result??'trainingInvalid'}}
 const days=training.weekdays.length
 const average=Object.fromEntries(Object.entries(rest.targets).map(([key,amount])=>[key,(amount*(7-days)+workout.targets[key as keyof NutritionTargets]*days)/7])) as unknown as NutritionTargets
 return {...rest,training:{targets:workout.targets,tdee:workout.tdee,average}}
}

/** Date is a civil YYYY-MM-DD label, not an instant. UTC interpretation only
 * determines its weekday, independent of the user's time zone. */
export function nutritionTargetsForDate(goals:NutritionGoals|undefined,date:string):NutritionTargets|undefined{
 if(!goals)return undefined
 if(goals.mode!=='auto'||!goals.profile?.training||!/^\d{4}-\d{2}-\d{2}$/.test(date))return goals.targets
 const civil=new Date(date+'T00:00:00.000Z')
 if(!Number.isFinite(civil.getTime())||civil.toISOString().slice(0,10)!==date||!goals.profile.training.weekdays.includes(civil.getUTCDay()||7))return goals.targets
 const calculated=calculateNutritionTargets(goals.profile)
 return calculated.ok?calculated.training?.targets??goals.targets:goals.targets
}
function shape(value:unknown,keys:readonly string[]):asserts value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new DomainValidationError('Некорректные нормы КБЖУ.')
}
const targetKeys=['kcal','proteinG','fatG','carbsG'] as const
export function validateManualTargets(targets:NutritionTargets):NutritionTargets{
 shape(targets,targetKeys)
 for(const key of targetKeys)if(typeof targets[key]!=='number'||!Number.isFinite(targets[key])||targets[key]<0||key==='kcal'&&targets[key]===0)throw new DomainValidationError('Укажите конечную положительную калорийность и неотрицательные БЖУ.')
 return {...targets}
}
export function validateNutritionGoals(goals:NutritionGoals):NutritionGoals{
 shape(goals,['mode','targets','profile','algorithm'])
 if(goals.mode!=='auto'&&goals.mode!=='manual')throw new DomainValidationError('Неизвестный режим нормы.')
 const targets=validateManualTargets(goals.targets)
 if(goals.profile!==undefined){
  shape(goals.profile,['sex','ageYears','weightKg','heightCm','activity','goal','applicable','training'])
  const calculated=calculateNutritionTargets(goals.profile)
  if(!calculated.ok||goals.algorithm!==NUTRITION_ALGORITHM)throw new DomainValidationError('Некорректный сохранённый профиль нормы.')
  if(goals.mode==='auto'&&targetKeys.some(key=>targets[key]!==calculated.targets[key]))throw new DomainValidationError('Нормы не соответствуют сохранённому расчёту.')
 }else if(goals.mode==='auto'||goals.algorithm!==undefined)throw new DomainValidationError('Отсутствует профиль расчёта.')
 return {mode:goals.mode,targets,...(goals.profile?{profile:{...goals.profile,...(goals.profile.training?{training:{activity:goals.profile.training.activity,weekdays:[...goals.profile.training.weekdays].sort((a,b)=>a-b)}}:{})},algorithm:NUTRITION_ALGORITHM}:{})}
}
