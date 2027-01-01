import type { Nutrition } from '../../domain/catalogue/types'

export type OffMissingCode='name'|'brand'|'composition'|'package'|'nutrition'|'kcal'|'proteinG'|'fatG'|'carbsG'
export type OffAmbiguousCode='package'|'noConfirmed'|'differentBasis'|'energyConflict'|'unknownBasis'|'kcalConflict'|'proteinGConflict'|'fatGConflict'|'carbsGConflict'
export interface OffIssues {missing:OffMissingCode[];ambiguous:OffAmbiguousCode[]}
export type OffNutritionValues=Omit<Nutrition,'basis'>
type NutritionFields={nutrition?:Nutrition;unconfirmedNutrition?:OffNutritionValues}
type Dict=Record<string,unknown>
type Basis=Nutrition['basis']
type Nutrient=keyof OffNutritionValues
const labels=[['kcal','Калорийность'],['proteinG','Белки'],['fatG','Жиры'],['carbsG','Углеводы']] as const
const empty=():OffNutritionValues=>({kcal:null,proteinG:null,fatG:null,carbsG:null})
const object=(value:unknown):Dict|undefined=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Dict:undefined
const number=(value:unknown):number|null=>{
  if(typeof value!=='number'&&(typeof value!=='string'||!/^\d+(?:[.,]\d+)?$/.test(value.trim())))return null
  const n=typeof value==='number'?value:Number(value.trim().replace(',','.'))
  return Number.isFinite(n)&&n>=0?n:null
}
const anyValue=(values:OffNutritionValues)=>labels.some(([key])=>values[key]!==null)
function missingValues(values:OffNutritionValues,missing:string[],issues?:OffIssues){
  for(const [key,label] of labels)if(values[key]===null){missing.push(label);issues?.missing.push(key)}
}
const basisFor=(per:unknown):Basis|undefined=>per==='100g'?'per100g':per==='100ml'?'per100ml':undefined
type ModernSet={basis:Basis;values:OffNutritionValues;energyKcal:number|null;energyKj:number|null;energyConflict:boolean}

/** Only explicit directly declared values, not OFF estimates/derived values.
 * Nutrient units differ from the reference basis of the nutrition table. */
function declared(nutrients:Dict,key:string,source:string,per:string,units:Readonly<Record<string,number>>):number|null{
  const field=object(nutrients[key])
  if(!field||
      (field.modifier!==undefined&&field.modifier!==null&&field.modifier!=='')||
      (field.source!==undefined&&field.source!==source)||
      (field.source_per!==undefined&&field.source_per!==per)||
      typeof field.unit!=='string'||!Object.hasOwn(units,field.unit))return null
  const value=number(field.value)
  const factor=units[field.unit]!
  const converted=value===null?null:factor<1?value/(1/factor):value*factor
  return converted!==null&&Number.isFinite(converted)?converted:null
}
const macroUnits={g:1,mg:.001,kg:1000,'µg':.000001,'μg':.000001,ug:.000001}

function directSet(raw:unknown):ModernSet|undefined{
  const set=object(raw)
  if(!set||set.preparation!=='as_sold'||(set.source!=='packaging'&&set.source!=='manufacturer'))return undefined
  const basis=basisFor(set.per)
  if(!basis)return undefined
  // Fixed per tags are explicit; redundant metadata, if present, must agree.
  if(set.per_quantity!==undefined&&number(set.per_quantity)!==100)return undefined
  if(set.per_unit!==undefined&&set.per_unit!==(basis==='per100g'?'g':'ml'))return undefined
  const nutrients=object(set.nutrients)
  if(!nutrients)return undefined
  const get=(key:string,units:Readonly<Record<string,number>>)=>declared(nutrients,key,set.source as string,set.per as string,units)
  const energyKcal=get('energy-kcal',{kcal:1})
  const namedKj=get('energy-kj',{kJ:1}),genericKj=get('energy',{kJ:1})
  const energyConflict=namedKj!==null&&genericKj!==null&&Math.abs(namedKj-genericKj)>1e-9
  const energyKj=energyConflict?null:namedKj??genericKj
  const values:OffNutritionValues={
    kcal:energyKcal??(energyKj===null?null:energyKj/4.184),
    proteinG:get('proteins',macroUnits),fatG:get('fat',macroUnits),carbsG:get('carbohydrates',macroUnits),
  }
  return anyValue(values)||energyConflict?{basis,values,energyKcal,energyKj,energyConflict}:undefined
}

function mergeDirect(sets:ModernSet[],missing:string[],ambiguous:string[],issues?:OffIssues):NutritionFields{
  if(!sets.length){
    missing.push('КБЖУ');issues?.missing.push('nutrition')
    ambiguous.push('КБЖУ: нет подтверждённых данных на 100 г или 100 мл для продукта в продаваемом виде.');issues?.ambiguous.push('noConfirmed')
    return {}
  }
  const basis=sets[0]!.basis
  if(sets.some(set=>set.basis!==basis)){
    missing.push('КБЖУ');issues?.missing.push('nutrition')
    ambiguous.push('КБЖУ: в Open Food Facts есть разные базы на 100 г и 100 мл. Сверьте этикетку.');issues?.ambiguous.push('differentBasis')
    return {}
  }
  const result=empty()
  const merge=(key:Nutrient,values:(number|null)[])=>{
    const known=values.filter((v):v is number=>v!==null)
    if(!known.length)return
    const first=known[0]!
    if(known.some(value=>Math.abs(value-first)>Math.max(1e-9,Math.abs(first)*Number.EPSILON*4))){
      ambiguous.push(labels.find(([id])=>id===key)![1]+': источники Open Food Facts противоречат друг другу; проверьте этикетку.');issues?.ambiguous.push(`${key}Conflict`)
      return
    }
    result[key]=first
  }
  // Use declared kcal in preference to converted kJ. No value_computed is
  // consumed; exact kJ is only a fallback when no declared kcal is available.
  const declaredKcal=sets.map(set=>set.energyKcal)
  const convertedKcal=sets.map(set=>set.energyKj===null?null:set.energyKj/4.184)
  // Declared whole kcal and kJ can differ by ordinary label rounding; use
  // the declared kcal, but do not silently accept a material disagreement.
  const crossUnitConflict=declaredKcal.some(kcal=>kcal!==null&&convertedKcal.some(converted=>converted!==null&&Math.abs(kcal-converted)>1))
  if(sets.some(set=>set.energyConflict)||crossUnitConflict){ambiguous.push('Калорийность: источники энергии противоречат друг другу; проверьте этикетку.');issues?.ambiguous.push('energyConflict')}
  else merge('kcal',declaredKcal.some(value=>value!==null)?declaredKcal:convertedKcal)
  for(const key of ['proteinG','fatG','carbsG'] as const)merge(key,sets.map(set=>set.values[key]))
  if(!anyValue(result)){missing.push('КБЖУ');issues?.missing.push('nutrition');return {}}
  missingValues(result,missing,issues)
  return {nutrition:{basis,...result}}
}

/** Prefer explicit v3.5+ input sets to the legacy *_100g representation.
 * Do not downgrade a modern but untrusted estimate/prepared/serving set to
 * legacy fields, where the original source or preparation would be lost. */
export function mapOffNutrition(product:Dict,packageUnit:'g'|'ml'|undefined,missing:string[],ambiguous:string[],issues?:OffIssues):NutritionFields{
  if(product.no_nutrition_data==='on'){missing.push('КБЖУ');issues?.missing.push('nutrition');return {}}
  if(product.nutrition!==undefined&&product.nutrition!==null){
    const modern=object(product.nutrition)
    if(!modern||Object.keys(modern).length){
      // An aggregate may combine estimate or prepared/serving input. Never
      // use its apparent basis alone as evidence of directly declared values.
      const raw=modern?.input_sets
      return mergeDirect(Array.isArray(raw)?raw.map(directSet).filter((set):set is ModernSet=>set!==undefined):[],missing,ambiguous,issues)
    }
  }
  const n=object(product.nutriments)
  if(!n){missing.push('КБЖУ');issues?.missing.push('nutrition');return {}}
  const kcal=number(n['energy-kcal_100g']),kj=number(n['energy-kj_100g'])
  const values:OffNutritionValues={kcal:kcal??(kj===null?null:kj/4.184),
    proteinG:number(n.proteins_100g),fatG:number(n.fat_100g),carbsG:number(n.carbohydrates_100g)}
  if(!anyValue(values)){missing.push('КБЖУ');issues?.missing.push('nutrition');return {}}
  const per=product.nutrition_data_per
  // Legacy "100g" and *_100g may mean 100 ml for a liquid. Legacy
  // compatibility accepts explicit mass metadata with unambiguous mass pack
  // or explicit 100ml; otherwise retain only a user-reviewable candidate.
  const basis=per==='100ml'?'per100ml':per==='100g'&&packageUnit==='g'?'per100g':undefined
  if(basis){missingValues(values,missing,issues);return {nutrition:{basis,...values}}}
  ambiguous.push('КБЖУ: не подтверждена база на 100 г или 100 мл; данные порций и готового продукта не подставлены.');issues?.ambiguous.push('unknownBasis')
  if(per===undefined||per===null||per===''||per==='100g'){
    missingValues(values,missing,issues)
    return {unconfirmedNutrition:values}
  }
  missing.push('КБЖУ');issues?.missing.push('nutrition')
  return {}
}
