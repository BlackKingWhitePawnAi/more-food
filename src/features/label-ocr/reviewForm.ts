import type { LabelDraft, LabelNutritionBasis, LabelUnit } from '../../domain/label/parser'
export const reviewNutrients = ['kcal','proteinG','fatG','carbsG'] as const
export type ReviewErrors = Record<string,string>
export const reviewText = (data: FormData,key: string): string => String(data.get(key)??'').trim()

export function reviewRequirements(data: FormData) {
  const hasNutrition=reviewNutrients.some(key=>reviewText(data,key)!=='')
  return {hasNutrition,needsServing:hasNutrition&&reviewText(data,'basis')==='perServing'}
}

/** Report independent input errors without relaxing the authoritative domain validator. */
export function readReviewForm(data: FormData, draft: LabelDraft, requireNet = true): {updated:LabelDraft;errors:ReviewErrors} {
  const errors: ReviewErrors={}
  function number(key:string):number|null{
    const raw=reviewText(data,key).replace(',','.')
    if(!raw)return null
    const value=Number(raw)
    if(!/^-?\d+(?:\.\d+)?$/.test(raw)||!Number.isFinite(value)){errors[key]='Введите корректное число.';return null}
    return value
  }
  const name=reviewText(data,'name')||null
  if(!name) errors.name='Введите название товара.'
  const net=number('нетто'), netUnit=reviewText(data,'netUnit') as LabelUnit
  if((requireNet&&net===null&&!errors['нетто'])||(net!==null&&net<=0))errors['нетто']='Укажите положительное нетто.'
  if(!['g','ml','pcs'].includes(netUnit))errors.netUnit='Выберите единицу нетто.'
  else if(net!==null&&netUnit==='pcs'&&!Number.isInteger(net))errors['нетто']='Количество штук должно быть целым.'
  else if(net!==null&&(!Number.isSafeInteger(Math.round(net*1000))||Math.abs(Math.round(net*1000)-net*1000)>1e-7))errors['нетто']='Нетто: до трёх десятичных знаков.'
  const basis=(reviewText(data,'basis')||null) as LabelNutritionBasis|null
  const requirements=reviewRequirements(data)
  if(requirements.hasNutrition&&(!basis||!['per100g','per100ml','perServing'].includes(basis)))errors.basis='Выберите базу КБЖУ.'
  const nutrients={kcal:number('kcal'),proteinG:number('proteinG'),fatG:number('fatG'),carbsG:number('carbsG')}
  for(const key of reviewNutrients)if(nutrients[key]!==null&&nutrients[key]!<0)errors[key]='Введите неотрицательное число.'
  const serving=number('размер порции'),servingUnit=reviewText(data,'servingUnit') as LabelUnit
  if(requirements.needsServing){
    if((serving===null&&!errors['размер порции'])||(serving!==null&&serving<=0))errors['размер порции']='Укажите положительный размер порции.'
    if(!['g','ml'].includes(servingUnit))errors.servingUnit='Выберите единицу порции.'
    if(serving!==null&&serving>0&&reviewNutrients.some(key=>nutrients[key]!==null&&!Number.isFinite(nutrients[key]!*(100/serving))))errors['размер порции']='Проверьте размер порции и КБЖУ.'
  }
  if(!data.has('confirmed'))errors.confirmed='Подтвердите проверку данных по этикетке.'
  return {updated:{...draft,name,brand:reviewText(data,'brand')||null,composition:reviewText(data,'composition')||null,
    net:net===null?null:{value:net,unit:netUnit},serving:serving===null?null:{value:serving,unit:servingUnit},
    basis,nutrients},errors}
}
