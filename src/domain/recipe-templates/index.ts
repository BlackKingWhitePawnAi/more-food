export const STARTER_DATA_FILE='data/unitools-recipes-v2.json'
export const STARTER_LICENSE_FILE='data/unitools-cc-by-sa-4.0.txt'
export const STARTER_DATA_SHA256='393d236a6e1fa70ac069203fe6b8aa4be25a916df2d452085fefe81b70df4b8d'
export const STARTER_DATA_BYTES=2022004
export const STARTER_SOURCE={
  revision:'2f554073f7e730b18d707fe1164d18308f6ec16c',
  originalSha256:'41fdc0572b7272ca557d2df22a0fac1cc1f18146e97ebd2c8258c395daf87d8a',
  version:'2.0.0',homepage:'https://theunitools.com/en/data',license:'CC BY-SA 4.0',
  licenseUrl:'https://creativecommons.org/licenses/by-sa/4.0/',attribution:'UniTools — theunitools.com',
  derivation:'Photographs omitted; recipe data unchanged.',
} as const
export const starterCategories=['main','soup','dessert','snack','breakfast','bread','side','salad','sauce','drink'] as const
export const starterDiets=['vegetarian','vegan','pescatarian','gluten-free'] as const
export const starterUnits=['g','kg','ml','l','piece','tsp','tbsp','clove','pinch','sprig','slice','toTaste'] as const
export type StarterCategory=typeof starterCategories[number]
export type StarterDiet=typeof starterDiets[number]
export type StarterUnit=typeof starterUnits[number]
type Localized={ru:string;en:string}
export interface StarterIngredient {
  id:string;name:Localized;quantity:number|null;unit:StarterUnit;scaling:'linear'|'damped'|'fixed';note:Localized|null
}
export interface StarterRecipeTemplate {
  slug:string;country:string;name:Localized;nativeName:string|null;summary:Localized;category:StarterCategory;diets:StarterDiet[];
  difficulty:'easy'|'medium'|'hard';baseServings:number;prepMinutes:number;cookMinutes:number;
  nutritionPerServing:{calories:number;protein:number;fat:number;carbs:number};
  ingredients:StarterIngredient[];steps:{text:Localized;minutes:number|null}[]
}
export interface StarterCatalog {
  format:'more-food.starter-recipes.v1';source:typeof STARTER_SOURCE;
  counts:{recipes:number;countries:number;ingredients:number;steps:number};
  countries:{code:string;slug:string;name:Localized;cuisine:Localized}[];recipes:StarterRecipeTemplate[]
}
const invalid=()=>new Error('Некорректная структура готовой подборки рецептов.')
function obj(input:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==keys.length||keys.some(key=>!Object.hasOwn(input,key)))throw invalid()
  return input as Record<string,unknown>
}
function text(input:unknown):string{if(typeof input!=='string'||!input.trim()||input.length>20_000)throw invalid();return input}
function number(input:unknown,positive=false,integer=false):number{
  if(typeof input!=='number'||!Number.isFinite(input)||(positive?input<=0:input<0)||integer&&!Number.isSafeInteger(input))throw invalid();return input
}
function list(input:unknown,max:number):unknown[]{if(!Array.isArray(input)||input.length>max)throw invalid();return input}
function oneOf<T extends string>(input:unknown,values:readonly T[]):T{if(typeof input!=='string'||!values.includes(input as T))throw invalid();return input as T}
function localized(input:unknown):Localized{const r=obj(input,['ru','en']);return {ru:text(r.ru),en:text(r.en)}}
function stableId(input:unknown):string{const id=text(input);if(!/^[A-Za-z0-9-]+$/.test(id))throw invalid();return id}
function unique(values:readonly string[]){if(new Set(values).size!==values.length)throw invalid()}
export function parseStarterCatalog(input:unknown):StarterCatalog{
  const root=obj(input,['format','source','counts','countries','recipes'])
  if(root.format!=='more-food.starter-recipes.v1')throw invalid()
  const source=obj(root.source,Object.keys(STARTER_SOURCE))
  for(const [key,value] of Object.entries(STARTER_SOURCE))if(source[key]!==value)throw invalid()
  const counts=obj(root.counts,['recipes','countries','ingredients','steps'])
  if(counts.recipes!==501||counts.countries!==127||counts.ingredients!==755||counts.steps!==3242)throw invalid()
  const countries=list(root.countries,127).map(input=>{
    const c=obj(input,['code','slug','name','cuisine']),code=text(c.code)
    if(!/^[A-Z]{2}$/.test(code))throw invalid()
    return {code,slug:stableId(c.slug),name:localized(c.name),cuisine:localized(c.cuisine)}
  })
  unique(countries.map(c=>c.code));unique(countries.map(c=>c.slug))
  const codes=new Set(countries.map(c=>c.code))
  const recipes:StarterRecipeTemplate[]=list(root.recipes,501).map(input=>{
    const r=obj(input,['slug','country','name','nativeName','summary','category','diets','difficulty','baseServings','prepMinutes','cookMinutes','nutritionPerServing','ingredients','steps'])
    const country=text(r.country);if(!codes.has(country))throw invalid()
    const diets=list(r.diets,starterDiets.length).map(v=>oneOf(v,starterDiets));unique(diets)
    const n=obj(r.nutritionPerServing,['calories','protein','fat','carbs'])
    const ingredients=list(r.ingredients,100).map(input=>{
      const i=obj(input,['id','name','quantity','unit','scaling','note']),unit=oneOf(i.unit,starterUnits)
      const quantity=i.quantity===null?null:number(i.quantity,true)
      if((quantity===null)!==(unit==='toTaste'))throw invalid()
      return {id:stableId(i.id),name:localized(i.name),quantity,unit,scaling:oneOf(i.scaling,['linear','damped','fixed'] as const),note:i.note===null?null:localized(i.note)}
    })
    const steps=list(r.steps,100).map(input=>{const s=obj(input,['text','minutes']);return {text:localized(s.text),minutes:s.minutes===null?null:number(s.minutes,false,true)}})
    if(!ingredients.length||!steps.length)throw invalid()
    return {slug:stableId(r.slug),country,name:localized(r.name),nativeName:r.nativeName===null?null:text(r.nativeName),summary:localized(r.summary),
      category:oneOf(r.category,starterCategories),diets,difficulty:oneOf(r.difficulty,['easy','medium','hard'] as const),baseServings:number(r.baseServings,true,true),
      prepMinutes:number(r.prepMinutes,false,true),cookMinutes:number(r.cookMinutes,false,true),nutritionPerServing:{calories:number(n.calories),protein:number(n.protein),fat:number(n.fat),carbs:number(n.carbs)},ingredients,steps}
  })
  unique(recipes.map(r=>r.slug))
  if(recipes.length!==501||countries.length!==127||new Set(recipes.flatMap(r=>r.ingredients.map(i=>i.id))).size!==755||
      recipes.reduce((sum,r)=>sum+r.ingredients.length,0)!==5404||recipes.reduce((sum,r)=>sum+r.steps.length,0)!==3242||
      recipes.flatMap(r=>r.ingredients).filter(i=>i.quantity===null).length!==414)throw invalid()
  return {format:'more-food.starter-recipes.v1',source:STARTER_SOURCE,counts:{recipes:501,countries:127,ingredients:755,steps:3242},countries,recipes}
}
export function starterRecipeOrigin(template:StarterRecipeTemplate){
  const n=template.nutritionPerServing
  return {kind:'starter' as const,sourceId:'unitools:'+template.slug,revision:STARTER_SOURCE.revision,sourceUrl:STARTER_SOURCE.homepage,
    license:STARTER_SOURCE.license,attribution:STARTER_SOURCE.attribution,originNutrition:{kcal:n.calories,proteinG:n.protein,fatG:n.fat,carbsG:n.carbs,estimated:true as const}}
}
