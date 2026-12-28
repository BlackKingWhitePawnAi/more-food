/** Source attribution and reference estimates describe the imported template,
 * never the nutritional values of the user's adapted recipe. */
export const STARTER_RECIPE_REVISION = '2f554073f7e730b18d707fe1164d18308f6ec16c'
export const STARTER_RECIPE_SOURCE_URL = 'https://theunitools.com/en/data'
export const STARTER_RECIPE_LICENSE = 'CC BY-SA 4.0'
export const STARTER_RECIPE_ATTRIBUTION = 'UniTools — theunitools.com'

export interface RecipeOrigin {
  kind: 'starter'
  sourceId: string
  revision: typeof STARTER_RECIPE_REVISION
  sourceUrl: typeof STARTER_RECIPE_SOURCE_URL
  license: typeof STARTER_RECIPE_LICENSE
  attribution: typeof STARTER_RECIPE_ATTRIBUTION
  /** Per serving in the original template; not a fallback for missing calculated nutrition. */
  originNutrition: {
    kcal: number | null
    proteinG: number | null
    fatG: number | null
    carbsG: number | null
    estimated: true
  }
}
function exactRecord(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
  return Boolean(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length
    &&keys.every(key=>Object.hasOwn(value,key)))
}
function nutrient(value:unknown):boolean {
  return value===null||(typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1000000)
}
export function isRecipeOrigin(value:unknown):value is RecipeOrigin {
  if(!exactRecord(value,['kind','sourceId','revision','sourceUrl','license','attribution','originNutrition']))return false
  const nutrition=value.originNutrition
  return value.kind==='starter'&&typeof value.sourceId==='string'&&value.sourceId.length<=200
    &&/^unitools:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.sourceId)&&!/[\r\n]/.test(value.sourceId)
    &&value.revision===STARTER_RECIPE_REVISION&&value.sourceUrl===STARTER_RECIPE_SOURCE_URL
    &&value.license===STARTER_RECIPE_LICENSE&&value.attribution===STARTER_RECIPE_ATTRIBUTION
    &&exactRecord(nutrition,['kcal','proteinG','fatG','carbsG','estimated'])&&nutrition.estimated===true
    &&['kcal','proteinG','fatG','carbsG'].every(key=>nutrient(nutrition[key]))
}
export function cloneRecipeOrigin(origin:RecipeOrigin):RecipeOrigin {
  return {...origin,originNutrition:{...origin.originNutrition}}
}
/** Compare values independently from insertion order (backup canonicalizes keys). */
export function sameRecipeOrigin(left:RecipeOrigin,right:RecipeOrigin):boolean {
  return left.kind===right.kind&&left.sourceId===right.sourceId&&left.revision===right.revision
    &&left.sourceUrl===right.sourceUrl&&left.license===right.license&&left.attribution===right.attribution
    &&left.originNutrition.estimated===right.originNutrition.estimated
    &&left.originNutrition.kcal===right.originNutrition.kcal&&left.originNutrition.proteinG===right.originNutrition.proteinG
    &&left.originNutrition.fatG===right.originNutrition.fatG&&left.originNutrition.carbsG===right.originNutrition.carbsG
}
