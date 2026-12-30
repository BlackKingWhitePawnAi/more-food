import {createTranslator} from '../../i18n/translate'
import type {Translate} from '../../i18n/types'
import type { LabelDraft, LabelNutritionBasis, LabelUnit } from '../../domain/label/parser'
export const reviewNutrients = ['kcal','proteinG','fatG','carbsG'] as const
export type ReviewErrors = Record<string,string>
export const reviewText = (data: FormData,key: string): string => String(data.get(key)??'').trim()

export function reviewRequirements(data: FormData) {
  const hasNutrition=reviewNutrients.some(key=>reviewText(data,key)!=='')
  return {hasNutrition,needsServing:hasNutrition&&reviewText(data,'basis')==='perServing'}
}

/** Report independent input errors without relaxing the authoritative domain validator. */
export function readReviewForm(data: FormData, draft: LabelDraft, requireNet = true,t:Translate=createTranslator('ru')): {updated:LabelDraft;errors:ReviewErrors} {
  const errors: ReviewErrors={}
  function number(key:string):number|null{
    const raw=reviewText(data,key).replace(',','.')
    if(!raw)return null
    const value=Number(raw)
    if(!/^-?\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(value)){errors[key]=t('ocr.validation.number');return null}
    return value
  }
  const name=reviewText(data,'name')||null
  if(!name) errors.name=t('ocr.validation.name')
  const net=number('нетто'), netUnit=reviewText(data,'netUnit') as LabelUnit
  if((requireNet&&net===null&&!errors['нетто'])||(net!==null&&net<=0))errors['нетто']=t('ocr.validation.net')
  if(!['g','ml','pcs'].includes(netUnit))errors.netUnit=t('ocr.validation.netUnit')
  else if(net!==null&&netUnit==='pcs'&&!Number.isInteger(net))errors['нетто']=t('ocr.validation.whole')
  else if(net!==null&&(!Number.isSafeInteger(Math.round(net*1000))||Math.abs(Math.round(net*1000)-net*1000)>1e-7))errors['нетто']=t('ocr.validation.precision')
  const basis=(reviewText(data,'basis')||null) as LabelNutritionBasis|null
  const requirements=reviewRequirements(data)
  if(requirements.hasNutrition&&(!basis||!['per100g','per100ml','perServing'].includes(basis)))errors.basis=t('ocr.validation.basis')
  const nutrients={kcal:number('kcal'),proteinG:number('proteinG'),fatG:number('fatG'),carbsG:number('carbsG')}
  for(const key of reviewNutrients)if(nutrients[key]!==null&&nutrients[key]!<0)errors[key]=t('ocr.validation.nonnegative')
  const serving=number('размер порции'),servingUnit=reviewText(data,'servingUnit') as LabelUnit
  if(requirements.needsServing){
    if((serving===null&&!errors['размер порции'])||(serving!==null&&serving<=0))errors['размер порции']=t('ocr.validation.serving')
    if(!['g','ml'].includes(servingUnit))errors.servingUnit=t('ocr.validation.servingUnit')
    if(serving!==null&&serving>0&&reviewNutrients.some(key=>nutrients[key]!==null&&!Number.isFinite(nutrients[key]!*(100/serving))))errors['размер порции']=t('ocr.validation.servingCheck')
  }
  if(!data.has('confirmed'))errors.confirmed=t('ocr.validation.confirm')
  return {updated:{...draft,name,brand:reviewText(data,'brand')||null,composition:reviewText(data,'composition')||null,
    net:net===null?null:{value:net,unit:netUnit},serving:serving===null?null:{value:serving,unit:servingUnit},
    basis,nutrients},errors}
}
