import type {BaseUnit,Nutrition} from '../catalogue/types'
import {STARTER_DATA_SHA256,type StarterCatalog,type StarterRecipeTemplate} from '.'

export const NORMALIZED_STARTER_FILE='data/starter-normalized-v1.json'
export const NORMALIZED_STARTER_BYTES=922749
export const NORMALIZED_STARTER_SHA256='c31e66b4efb26a239cbc19060fd03982e3a8934835844028dc04c8b3d0dfa5fe'
export const NORMALIZED_WEIGHT_SHA256='b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0'
export const NORMALIZED_VOLUME_SOURCE='https://www.nist.gov/pml/owm/metric-si/metric-kitchen/metric-kitchen-cooking-measurement-equivalencies'
export type NormalizedStarterKind='metric'|'estimatedMass'|'estimatedVolume'|'count'
export interface NormalizedStarterIngredient{
 id:string;name:string;sourceName:string;unit:BaseUnit;preferredId:string|null;preferredName:string|null;fdcId:string|null;nutrition:Nutrition|null
}
export interface NormalizedStarterWeight{
 fdcId:string;portionId:string;assumption:string
}
export type NormalizedStarterRow=
 |{row:number;kind:'note'}
 |{row:number;kind:NormalizedStarterKind;ingredientId:string;milli:number;weight?:NormalizedStarterWeight}
export interface NormalizedStarterRecipe{
 slug:string;rows:NormalizedStarterRow[]
}
export interface NormalizedStarterCatalog{
 ingredients:Map<string,NormalizedStarterIngredient>
 recipes:Map<string,NormalizedStarterRecipe>
 coverage:Record<NormalizedStarterKind|'instructionOnly',number>
}
const invalid=()=>new Error('Некорректная нормализованная подборка рецептов.')
function record(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))throw invalid()
 return value as Record<string,unknown>
}
function string(value:unknown,max=200):string{
 if(typeof value!=='string'||!value.trim()||value.length>max)throw invalid()
 return value
}
function positiveInt(value:unknown):number{
 if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0||value>1e12)throw invalid()
 return value
}
export const normalizedStarterUnitLabels:Record<BaseUnit,string>={g:'г',ml:'мл',pcs:'шт.'}
export function parseNormalizedStarterCatalog(value:unknown,source:StarterCatalog):NormalizedStarterCatalog{
 const root=record(value,['format','sourceSha256','weightArchiveSha256','license','weightSource','volumeSource','coverage','ingredients','recipes'])
 if(root.format!=='more-food.starter-normalized.v1'||root.sourceSha256!==STARTER_DATA_SHA256||root.weightArchiveSha256!==NORMALIZED_WEIGHT_SHA256||root.license!=='CC BY-SA 4.0'||root.weightSource!=='https://fdc.nal.usda.gov/'||root.volumeSource!==NORMALIZED_VOLUME_SOURCE)throw invalid()
 const counts=record(root.coverage,['count','estimatedMass','estimatedVolume','instructionOnly','metric'])
 const coverage={count:0,estimatedMass:0,estimatedVolume:0,instructionOnly:0,metric:0}
 const ingredients=new Map<string,NormalizedStarterIngredient>()
 if(!Array.isArray(root.ingredients)||root.ingredients.length!==1434)throw invalid()
 for(const raw of root.ingredients){
   const item=record(raw,['id','name','sourceName','unit','preferredId','preferredName','fdcId','nutrition'])
   const id=string(item.id),name=string(item.name),sourceName=string(item.sourceName),unit=item.unit
   if(!/^seed:starter-[a-f0-9]{24}$/.test(id)||ingredients.has(id)||unit!=='g'&&unit!=='ml'&&unit!=='pcs')throw invalid()
   const preferredId=item.preferredId===null?null:string(item.preferredId)
   if(preferredId!==null&&!/^seed:[a-z0-9-]+$/.test(preferredId))throw invalid()
   const preferredName=item.preferredName===null?null:string(item.preferredName),fdcId=item.fdcId===null?null:string(item.fdcId)
   if((preferredId===null)!==(preferredName===null)||fdcId!==null&&!/^\d+$/.test(fdcId)||(fdcId===null)!==(item.nutrition===null))throw invalid()
   let nutrition:Nutrition|null=null
   if(item.nutrition!==null){
     const n=record(item.nutrition,['basis','kcal','proteinG','fatG','carbsG'])
     const nutrient=(value:unknown):number|null=>{if(value===null)return null;if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1000000)throw invalid();return value}
     if(n.basis!=='per100g')throw invalid()
     nutrition={basis:'per100g',kcal:nutrient(n.kcal),proteinG:nutrient(n.proteinG),fatG:nutrient(n.fatG),carbsG:nutrient(n.carbsG)}
   }
   ingredients.set(id,{id,name,sourceName,unit,preferredId,preferredName,fdcId,nutrition})
 }
 const recipes=new Map<string,NormalizedStarterRecipe>()
 const sourceBySlug=new Map(source.recipes.map(r=>[r.slug,r]))
 if(!Array.isArray(root.recipes)||root.recipes.length!==source.recipes.length)throw invalid()
 const used=new Set<string>()
 for(const raw of root.recipes){
   const item=record(raw,['slug','rows']),slug=string(item.slug)
   const original=sourceBySlug.get(slug)
   if(!original||recipes.has(slug)||!Array.isArray(item.rows)||item.rows.length!==original.ingredients.length)throw invalid()
   const rows:NormalizedStarterRow[]=item.rows.map((rawRow,index)=>{
     if(!rawRow||typeof rawRow!=='object'||Array.isArray(rawRow))throw invalid()
     const candidate=rawRow as Record<string,unknown>,kind=candidate.kind,originalRow=original.ingredients[index]!
     if(kind==='note'){
       const row=record(rawRow,['row','kind'])
       if(row.row!==index||originalRow.quantity!==null&&originalRow.unit!=='pinch')throw invalid()
       coverage.instructionOnly++;return {row:index,kind}
     }
     if(kind!=='metric'&&kind!=='estimatedMass'&&kind!=='estimatedVolume'&&kind!=='count')throw invalid()
     const row=record(rawRow,kind==='estimatedMass'?['row','kind','ingredientId','milli','weight']:['row','kind','ingredientId','milli'])
     const ingredientId=string(row.ingredientId),ingredient=ingredients.get(ingredientId),milli=positiveInt(row.milli)
     if(row.row!==index||!ingredient||originalRow.quantity===null||originalRow.unit==='pinch'||ingredient.sourceName.toLocaleLowerCase('ru').replaceAll('ё','е')!==originalRow.name.ru.trim().toLocaleLowerCase('ru').replaceAll('ё','е'))throw invalid()
     used.add(ingredientId)
     if(kind==='metric'){
       const metric=({g:['g',1],kg:['g',1000],ml:['ml',1],l:['ml',1000]} as const)[originalRow.unit as 'g'|'kg'|'ml'|'l']
       if(!metric||ingredient.unit!==metric[0]||milli!==Math.round(originalRow.quantity*metric[1]*1000))throw invalid()
     }else if(kind==='count'){
       if(ingredient.unit!=='pcs'||!['piece','clove','sprig','slice'].includes(originalRow.unit)||milli!==Math.round(originalRow.quantity*1000))throw invalid()
     }else if(kind==='estimatedVolume'){
       if(ingredient.unit!=='ml'||!['tsp','tbsp'].includes(originalRow.unit)||milli!==Math.round(originalRow.quantity*(originalRow.unit==='tsp'?5:15)*1000))throw invalid()
     }else{
       if(ingredient.unit!=='g'||!['piece','clove','sprig','slice','tsp','tbsp'].includes(originalRow.unit))throw invalid()
       const proof=record(row.weight,['fdcId','portionId','assumption']),fdcId=string(proof.fdcId),portionId=string(proof.portionId),assumption=string(proof.assumption)
       if(!/^\d+$/.test(fdcId)||!/^\d+$/.test(portionId)||!['direct','medium','large','cupToTbsp','cupToTsp','tspToTbsp','tbspToTsp'].includes(assumption))throw invalid()
       coverage[kind]++;return {row:index,kind,ingredientId,milli,weight:{fdcId,portionId,assumption}}
     }
     coverage[kind]++;return {row:index,kind,ingredientId,milli}
   })
   if(!rows.some(r=>r.kind!=='note'))throw invalid()
   recipes.set(slug,{slug,rows})
 }
 if(used.size!==ingredients.size||Object.entries(coverage).some(([key,n])=>counts[key]!==n)||Object.values(coverage).reduce((a,b)=>a+b,0)!==5404)throw invalid()
 return {ingredients,recipes,coverage}
}
export function normalizedStarterRows(template:StarterRecipeTemplate,catalog:NormalizedStarterCatalog){
 const recipe=catalog.recipes.get(template.slug)
 if(!recipe)throw invalid()
 return recipe.rows.map(row=>({row,source:template.ingredients[row.row]!,ingredient:row.kind==='note'?undefined:catalog.ingredients.get(row.ingredientId)!}))
}
