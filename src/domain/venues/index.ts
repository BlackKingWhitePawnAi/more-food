import {createTranslator} from '../../i18n/translate'
import {message,renderMessage,type MessageDescriptor} from '../../i18n/message'
import {DomainValidationError} from '../validationError'
import type {Ingredient} from '../catalogue/types'
import {calculateNutrition,NUTRIENT_KEYS,type NutritionTotals,type NutrientKey,type NutrientTotal,type Nutrition} from '../nutrition'
import {convertQuantity,isQuantity,type Quantity,type ConversionFactors,type BaseUnit} from '../quantities'
import {isRecipeCategory,type RecipeCategory} from '../recipes'
const canonical=createTranslator('ru')
export class VenueValidationError extends DomainValidationError{
 constructor(readonly description:MessageDescriptor){super(renderMessage(canonical,description))}
}
export const VENUE_KINDS=['grocery','cafe','restaurant','fastFood','other'] as const
export type VenueKind=typeof VENUE_KINDS[number]
export interface VenueMetadata{brand?:string;nameRu?:string;altNames?:string[];openingHours?:string;website?:string;phone?:string;cuisine?:string}
export interface VenueDraft{id:string;kind:VenueKind;name:string;lat:number;lng:number;address?:string;source:'manual'|'osm'|'other';sourceId?:string;sourceUrl?:string;fetchedAt?:string;favorite:boolean;metadata?:VenueMetadata}
export interface VenueRecord extends VenueDraft{nameNormalized:string;createdAt:string;updatedAt:string;archivedAt?:string}
export const normalizeMenuText=(value:string)=>value.normalize('NFKC').trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ')
type VenueValidationField='venue'|'ID'|'name'|'address'|'source'|'metadata'|'website'|'quantity'|'price'|'menuNutrition'|'manualNutrition'|'dishTitle'|'menuRow'|'ingredient'|'ingredientId'|'row'|'dish'|'import'|'factors'|'ingredientNutrition'|'recipe'|'warning'|'text'|'brand'|'nameRu'|'openingHours'|'phone'|'cuisine'|'id'|'venueId'|'requestKey'|'menuCategory'|'description'|'variant'
export function exact(value:unknown,keys:readonly string[],path:VenueValidationField):asserts value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw new VenueValidationError(message(`venue.validation.fields.${path}`))
}
export function text(value:unknown,path:VenueValidationField,max=4000):asserts value is string{if(typeof value!=='string'||!value.trim()||value.length>max)throw new VenueValidationError(message(`venue.validation.text.${path}`))}
export function timestamp(value:unknown):asserts value is string{if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw new VenueValidationError(message('venue.validation.invalidDate'))}
export function safeVenueLink(value:unknown):string|undefined{
 if(typeof value!=='string')return
 try{const url=new URL(value);if(url.protocol==='https:'&&!url.username&&!url.password)return url.href}catch{/* invalid */}
}
const venueKeys=['id','kind','name','lat','lng','address','source','sourceId','sourceUrl','fetchedAt','favorite','metadata'] as const
export function validateVenueDraft(draft:VenueDraft):VenueDraft{
 exact(draft,venueKeys,'venue');text(draft.id,'ID',200);text(draft.name,'name',200)
 if(!VENUE_KINDS.includes(draft.kind)||!['manual','osm','other'].includes(draft.source)||typeof draft.favorite!=='boolean'||!Number.isFinite(draft.lat)||Math.abs(draft.lat)>90||!Number.isFinite(draft.lng)||Math.abs(draft.lng)>180)throw new VenueValidationError(message('venue.validation.invalidVenue'))
 if(draft.address!==undefined)text(draft.address,'address')
 if(draft.sourceId!==undefined)text(draft.sourceId,'source',200)
 if(draft.source==='manual'&&draft.sourceId!==undefined||draft.source==='osm'&&(!draft.sourceId||!/^(node|way|relation)\/[1-9]\d{0,19}$/.test(draft.sourceId)))throw new VenueValidationError(message('venue.validation.invalidSource'))
 if(draft.sourceUrl!==undefined&&!safeVenueLink(draft.sourceUrl))throw new VenueValidationError(message('venue.validation.invalidLink'))
 if(draft.source==='osm'&&draft.sourceUrl!=='https://www.openstreetmap.org/'+draft.sourceId)throw new VenueValidationError(message('venue.validation.osmLinkMismatch'))
 if(draft.fetchedAt!==undefined)timestamp(draft.fetchedAt)
 if(draft.metadata!==undefined){
  const m=draft.metadata;exact(m,['brand','nameRu','altNames','openingHours','website','phone','cuisine'],'metadata')
  for(const key of ['brand','nameRu','openingHours','phone','cuisine'] as const)if(m[key]!==undefined)text(m[key],key,200)
  if(m.website!==undefined){text(m.website,'website',1000);if(!safeVenueLink(m.website))throw new VenueValidationError(message('venue.validation.invalidWebsite'))}
  if(m.altNames!==undefined){if(!Array.isArray(m.altNames)||m.altNames.length>12)throw new VenueValidationError(message('venue.validation.invalidAliases'));for(const name of m.altNames)text(name,'name',200)}
 }
 return structuredClone(draft)
}
export function validateVenueRecord(record:VenueRecord):VenueRecord{
 exact(record,[...venueKeys,'nameNormalized','createdAt','updatedAt','archivedAt'],'venue')
 const {nameNormalized,createdAt,updatedAt,archivedAt,...draft}=record
 if(normalizeMenuText(draft.name)!==nameNormalized)throw new VenueValidationError(message('venue.validation.invalidName'))
 timestamp(createdAt);timestamp(updatedAt);if(archivedAt!==undefined)timestamp(archivedAt)
 return {...validateVenueDraft(draft),nameNormalized,createdAt,updatedAt,...(archivedAt===undefined?{}:{archivedAt})}
}
export type NullableNutrition=Record<NutrientKey,number|null>
export type MenuNutrition=NullableNutrition&{basis:'perServing'|'per100g'|'per100ml';source:'printed'}
export type NutritionOverrides=Partial<NullableNutrition>
export interface MenuPrice{amount:number;currency:string|null}
export interface RestaurantItemDraft{id:string;ingredientId?:string;ingredientName:string;rawText?:string;amount:Quantity|null;ingredientSource:'printed'|'inferred'|'manual';amountSource:'printed'|'estimated'|'manual'|'unknown'}
export interface RestaurantItem extends RestaurantItemDraft{sourceKind:'restaurant';matchStatus:'matched'|'unresolved';normalizedQty?:Quantity;ingredientBaseUnit?:BaseUnit;conversionFactors?:ConversionFactors;ingredientNutrition?:Nutrition}
export interface RestaurantRecipeDraft{id:string;sourceKind:'restaurant';venueId:string;title:string;servings:1;category?:RecipeCategory;menuCategory?:string;description?:string;portion?:Quantity;menuPrice?:MenuPrice;menuNutrition?:MenuNutrition;nutritionOverrides?:NutritionOverrides;compositionReviewed:boolean;variant?:string;items:readonly RestaurantItemDraft[]}
export interface RestaurantRecipeRecord extends Omit<RestaurantRecipeDraft,'items'>{createdAt:string;updatedAt:string;menuImportId?:string;archivedAt?:string}
export interface RestaurantRecipeItemRecord extends RestaurantItem{recipeId:string;order:number}
export interface StoredRestaurantRecipe extends RestaurantRecipeRecord{items:readonly RestaurantItem[]}
export type RestaurantNutrientSource='manual'|'menu'|'ingredients'|'unknown'
export interface RestaurantNutritionResult{calculated:NutritionTotals;printed:NullableNutrition;perServing:NutritionTotals;sources:Record<NutrientKey,RestaurantNutrientSource>;warnings:string[]}
export interface RestaurantSnapshotEvidence{recipeId:string;venueId:string;venueName:string;menuCategory?:string;portion?:Quantity;menuPrice?:MenuPrice;compositionReviewed:boolean;components:readonly RestaurantItem[];menuNutrition?:MenuNutrition;nutritionOverrides?:NutritionOverrides;sources:Record<NutrientKey,RestaurantNutrientSource>}
const itemKeys=['id','ingredientId','ingredientName','rawText','amount','ingredientSource','amountSource'] as const
const itemRecordKeys=[...itemKeys,'sourceKind','matchStatus','normalizedQty','ingredientBaseUnit','conversionFactors','ingredientNutrition']
const recipeKeys=['id','sourceKind','venueId','title','servings','category','menuCategory','description','portion','menuPrice','menuNutrition','nutritionOverrides','compositionReviewed','variant'] as const
function qty(value:Quantity){exact(value,['milli','unit'],'quantity');if(!isQuantity(value)||value.milli<=0)throw new VenueValidationError(message('venue.validation.positiveQuantity'))}
function nutrient(value:unknown){if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0))throw new VenueValidationError(message('venue.validation.invalidNutrition'))}
function nutritionFields(d:Pick<RestaurantRecipeDraft,'portion'|'menuPrice'|'menuNutrition'|'nutritionOverrides'>){
 if(d.portion!==undefined)qty(d.portion)
 if(d.menuPrice!==undefined){exact(d.menuPrice,['amount','currency'],'price');if(!Number.isFinite(d.menuPrice.amount)||d.menuPrice.amount<0||d.menuPrice.currency!==null&&(typeof d.menuPrice.currency!=='string'||!/^[A-Z]{3}$/.test(d.menuPrice.currency)))throw new VenueValidationError(message('venue.validation.invalidPrice'))}
 if(d.menuNutrition!==undefined){exact(d.menuNutrition,['basis','source',...NUTRIENT_KEYS],'menuNutrition');if(!['perServing','per100g','per100ml'].includes(d.menuNutrition.basis)||d.menuNutrition.source!=='printed')throw new VenueValidationError(message('venue.validation.invalidBasis'));for(const key of NUTRIENT_KEYS)nutrient(d.menuNutrition[key])}
 if(d.nutritionOverrides!==undefined){exact(d.nutritionOverrides,NUTRIENT_KEYS,'manualNutrition');for(const value of Object.values(d.nutritionOverrides))nutrient(value)}
}
function recipeBase(d:Omit<RestaurantRecipeDraft,'items'>){
 text(d.id,'ID',200);text(d.venueId,'venue',200);text(d.title,'dishTitle',200)
 if(d.sourceKind!=='restaurant'||d.servings!==1||typeof d.compositionReviewed!=='boolean'||d.category!==undefined&&!isRecipeCategory(d.category))throw new VenueValidationError(message('venue.validation.invalidDish'))
 for(const key of ['menuCategory','description','variant'] as const)if(d[key]!==undefined)text(d[key],key)
 nutritionFields(d)
}
function validateItem(d:RestaurantItemDraft){
 exact(d,itemKeys,'menuRow');text(d.id,'ID',200);text(d.ingredientName,'ingredient',200)
 if(d.ingredientId!==undefined)text(d.ingredientId,'ingredientId',200)
 if(d.rawText!==undefined)text(d.rawText,'row')
 if(!['printed','inferred','manual'].includes(d.ingredientSource)||!['printed','estimated','manual','unknown'].includes(d.amountSource)||(d.amount===null)!==(d.amountSource==='unknown'))throw new VenueValidationError(message('venue.validation.invalidAmountSource'))
 if(d.amount!==null)qty(d.amount)
}
export function validateRestaurantDraft(d:RestaurantRecipeDraft):RestaurantRecipeDraft{
 exact(d,[...recipeKeys,'items'],'dish');recipeBase(d)
 if(!Array.isArray(d.items)||d.items.length>50||new Set(d.items.map(i=>i.id)).size!==d.items.length||d.compositionReviewed&&!d.items.length)throw new VenueValidationError(message('venue.validation.invalidComposition'))
 d.items.forEach(validateItem);return structuredClone(d)
}
export function validateRestaurantRecord(d:RestaurantRecipeRecord):RestaurantRecipeRecord{
 exact(d,[...recipeKeys,'createdAt','updatedAt','menuImportId','archivedAt'],'dish');recipeBase(d);timestamp(d.createdAt);timestamp(d.updatedAt);if(d.archivedAt!==undefined)timestamp(d.archivedAt);if(d.menuImportId!==undefined)text(d.menuImportId,'import',200);return structuredClone(d)
}
export function resolveRestaurantItem(d:RestaurantItemDraft,ingredient?:Ingredient):RestaurantItem{
 validateItem(d);if(d.ingredientId!==undefined&&ingredient?.id!==d.ingredientId)throw new VenueValidationError(message('venue.validation.ingredientMissing'))
 const base:RestaurantItem={...structuredClone(d),sourceKind:'restaurant',matchStatus:d.ingredientId?'matched':'unresolved'}
 if(!ingredient||!d.ingredientId)return base
 const conversionFactors:ConversionFactors={...(ingredient.densityGPerMl===undefined?{}:{densityGPerMl:ingredient.densityGPerMl}),...(ingredient.pieceWeightG===undefined?{}:{pieceWeightG:ingredient.pieceWeightG})}
 const converted=d.amount?convertQuantity(d.amount,ingredient.baseUnit,conversionFactors):undefined
 return {...base,ingredientBaseUnit:ingredient.baseUnit,conversionFactors,...(converted?.ok&&converted.value.milli>0?{normalizedQty:converted.value}:{}),...(ingredient.defaultNutrition?{ingredientNutrition:{...ingredient.defaultNutrition}}:{})}
}
export function validateRestaurantItem(d:RestaurantItem):RestaurantItem{
 exact(d,itemRecordKeys,'row');const {sourceKind,matchStatus,normalizedQty,ingredientBaseUnit,conversionFactors,ingredientNutrition,...base}=d;validateItem(base)
 if(sourceKind!=='restaurant'||matchStatus!==(base.ingredientId?'matched':'unresolved'))throw new VenueValidationError(message('venue.validation.invalidMatch'))
 if(!base.ingredientId){if(normalizedQty!==undefined||ingredientBaseUnit!==undefined||conversionFactors!==undefined||ingredientNutrition!==undefined)throw new VenueValidationError(message('venue.validation.unresolvedIngredient'))}
 else{
  if(ingredientBaseUnit!=='g'&&ingredientBaseUnit!=='ml'&&ingredientBaseUnit!=='pcs')throw new VenueValidationError(message('venue.validation.invalidUnit'))
  exact(conversionFactors,['densityGPerMl','pieceWeightG'],'factors');for(const n of Object.values(conversionFactors))if(typeof n!=='number'||!Number.isFinite(n)||n<=0)throw new VenueValidationError(message('venue.validation.invalidFactor'))
  if(ingredientNutrition){exact(ingredientNutrition,['basis',...NUTRIENT_KEYS],'ingredientNutrition');if(!['per100g','per100ml'].includes(ingredientNutrition.basis))throw new VenueValidationError(message('venue.validation.wrongBasis'));for(const key of NUTRIENT_KEYS)nutrient(ingredientNutrition[key])}
  const converted=base.amount?convertQuantity(base.amount,ingredientBaseUnit,conversionFactors):undefined
  if(converted?.ok&&converted.value.milli>0){if(!normalizedQty)throw new VenueValidationError(message('venue.validation.missingQuantity'));qty(normalizedQty);if(normalizedQty.milli!==converted.value.milli||normalizedQty.unit!==converted.value.unit)throw new VenueValidationError(message('venue.validation.quantityMismatch'))}
  else if(normalizedQty!==undefined)throw new VenueValidationError(message('venue.validation.invalidConversion'))
 }
 return structuredClone(d)
}
export function validateRestaurantItemRecord(d:RestaurantRecipeItemRecord):RestaurantRecipeItemRecord{
 exact(d,[...itemRecordKeys,'recipeId','order'],'row');const {recipeId,order,...item}=d;text(recipeId,'recipe',200);if(!Number.isInteger(order)||order<0||order>=50)throw new VenueValidationError(message('venue.validation.invalidOrder'));return {...validateRestaurantItem(item),recipeId,order}
}
const record=<T>(fn:(key:NutrientKey)=>T)=>Object.fromEntries(NUTRIENT_KEYS.map(key=>[key,fn(key)])) as Record<NutrientKey,T>
type NutritionInput=Pick<RestaurantRecipeDraft,'compositionReviewed'|'portion'|'menuNutrition'|'nutritionOverrides'>&{items:readonly RestaurantItem[]}
export function calculateRestaurantNutrition(input:NutritionInput):RestaurantNutritionResult{
 nutritionFields(input)
 if(typeof input.compositionReviewed!=='boolean'||!Array.isArray(input.items)||input.items.length>50||new Set(input.items.map(i=>i.id)).size!==input.items.length||input.compositionReviewed&&!input.items.length)throw new VenueValidationError(message('venue.validation.invalidComposition'))
 const items=input.items.map(validateRestaurantItem),usable=items.filter(i=>i.normalizedQty)
 const computed=calculateNutrition({servings:1,items:usable.map(i=>({id:i.id,normalizedQty:i.normalizedQty!,conversionFactors:i.conversionFactors,nutritionSources:{ingredient:i.ingredientNutrition}}))})
 if(!computed.ok)throw new DomainValidationError(computed.error.message)
 const missing=items.length-usable.length+(!input.compositionReviewed||!items.length?1:0),warnings:string[]=[]
 if(missing)warnings.push(canonical('venue.warning.partialComposition'))
 const calculated=record<NutrientTotal>(key=>{const v=computed.value.perServing[key],missingItems=v.missingItems+missing;return {...v,missingItems,status:v.knownItems===0?'unknown':missingItems?'partial':'complete'}})
 const menu=input.menuNutrition,factor=menu?.basis==='perServing'?1:menu?.basis==='per100g'&&input.portion?.unit==='g'||menu?.basis==='per100ml'&&input.portion?.unit==='ml'?input.portion!.milli/100000:undefined
 if(menu&&factor===undefined)warnings.push(canonical('venue.warning.unknownYield'))
 const printed=record(key=>{const value=menu?.[key];if(value==null||factor===undefined)return null;const n=value*factor;if(!Number.isFinite(n))throw new VenueValidationError(message('venue.validation.overflow'));return n})
 const sources=record<RestaurantNutrientSource>(key=>Object.hasOwn(input.nutritionOverrides??{},key)?'manual':printed[key]!==null?'menu':calculated[key].knownItems?'ingredients':'unknown')
 const perServing=record<NutrientTotal>(key=>{const source=sources[key];if(source==='ingredients'||source==='unknown')return {...calculated[key]};const n=source==='manual'?input.nutritionOverrides![key]??null:printed[key];return n===null?{known:0,status:'unknown',estimated:false,knownItems:0,missingItems:1}:{known:n,status:'complete',estimated:false,knownItems:1,missingItems:0}})
 if(input.portion?.unit==='g'&&perServing.proteinG.known+perServing.fatG.known+perServing.carbsG.known>input.portion.milli/1000+.5)warnings.push(canonical('venue.warning.massOverflow'))
 return {calculated,printed,perServing,sources,warnings}
}
export const menuIdentity=(d:Pick<RestaurantRecipeDraft,'title'|'menuCategory'|'portion'|'variant'>)=>JSON.stringify([normalizeMenuText(d.title),normalizeMenuText(d.menuCategory??''),d.portion?.unit??null,d.portion?.milli??null,normalizeMenuText(d.variant??'')])

export interface MenuImportRecord{id:string;venueId:string;requestKey:string;method:'text'|'ocr'|'chatgpt'|'manual';sourceHash:string;intentHash:string;schemaVersion:1;importedAt:string;recipeIds:string[];warnings:string[];rawText?:string}
export function validateMenuImportRecord(r:MenuImportRecord):MenuImportRecord{
 exact(r,['id','venueId','requestKey','method','sourceHash','intentHash','schemaVersion','importedAt','recipeIds','warnings','rawText'],'import')
 for(const key of ['id','venueId','requestKey'] as const)text(r[key],key,200)
 timestamp(r.importedAt)
 if(!['text','ocr','chatgpt','manual'].includes(r.method)||r.schemaVersion!==1||typeof r.sourceHash!=='string'||typeof r.intentHash!=='string'||!(/^[a-f0-9]{64}$/).test(r.sourceHash)||!(/^[a-f0-9]{64}$/).test(r.intentHash)||!Array.isArray(r.recipeIds)||!r.recipeIds.length||r.recipeIds.length>300||new Set(r.recipeIds).size!==r.recipeIds.length||!Array.isArray(r.warnings)||r.warnings.length>300)throw new VenueValidationError(message('venue.validation.invalidImport'))
 r.recipeIds.forEach(id=>text(id,'recipe',200));r.warnings.forEach(w=>text(w,'warning'));if(r.rawText!==undefined)text(r.rawText,'text',100000);return structuredClone(r)
}
export interface MenuThresholds {maxKcal?:number;minProteinG?:number;onlyMenu?:boolean}
export type MenuMatch='match'|'no-match'|'unknown'
/** One dish must satisfy every active threshold. Incomplete or non-menu
 * values in only-menu mode never become false certainty. */
export function matchMenuNutrition(n:RestaurantNutritionResult,filter:MenuThresholds):MenuMatch{
 const keys:NutrientKey[]=[]
 if(filter.maxKcal!==undefined)keys.push('kcal')
 if(filter.minProteinG!==undefined)keys.push('proteinG')
 if(!keys.length&&filter.onlyMenu)keys.push(...NUTRIENT_KEYS)
 if([filter.maxKcal,filter.minProteinG].some(v=>v!==undefined&&(!Number.isFinite(v)||v<0)))throw new VenueValidationError(message('venue.validation.invalidThreshold'))
 if(keys.some(k=>n.perServing[k].status!=='complete'||filter.onlyMenu&&n.sources[k]!=='menu'))return 'unknown'
 if(filter.maxKcal!==undefined&&n.perServing.kcal.known>filter.maxKcal||filter.minProteinG!==undefined&&n.perServing.proteinG.known<filter.minProteinG)return 'no-match'
 return 'match'
}

const nutritionWarningKeys=['venue.warning.partialComposition','venue.warning.unknownYield','venue.warning.massOverflow'] as const
export function restaurantNutritionWarning(value:string):MessageDescriptor|undefined{const key=nutritionWarningKeys.find(key=>canonical(key)===value);return key?message(key):undefined}
