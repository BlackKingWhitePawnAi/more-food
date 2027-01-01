import {createTranslator} from '../../i18n/translate'
import {message,renderMessage,type MessageDescriptor} from '../../i18n/message'
const canonical=createTranslator('ru')
export class MenuImportFailure extends Error{constructor(readonly description:MessageDescriptor,options?:ErrorOptions){super(renderMessage(canonical,description),options)}}
import {z} from 'zod'
import type {Ingredient} from '../../domain/catalogue/types'
import {normalizeQuantity} from '../../domain/quantities'
import type {RestaurantRecipeDraft,RestaurantItemDraft} from '../../domain/venues'
import {linkIngredient,normalizeWords} from '../import/matching'
const text=z.string().trim().min(1).max(4000)
const short=z.string().trim().min(1).max(200)
const unit=z.enum(['g','ml','pcs'])
const positive=z.number().finite().positive().max(Number.MAX_SAFE_INTEGER/1000)
const nullableNutrient=z.number().finite().nonnegative().nullable()
const ingredient=z.strictObject({name:short,amount:positive.nullable(),unit:unit.nullable(),source:z.enum(['printed','inferred']),amountSource:z.enum(['printed','estimated','unknown'])}).refine(v=>v.amountSource==='unknown'?v.amount===null&&v.unit===null:v.amount!==null&&v.unit!==null,{message:canonical('venue.menu.amountSource')})
const item=z.strictObject({title:short,category:short.nullable(),description:text.nullable(),portion:z.strictObject({amount:positive,unit}).nullable(),price:z.number().finite().nonnegative().nullable(),ingredients:z.array(ingredient).max(50),nutrition:z.strictObject({kcal:nullableNutrient,proteinG:nullableNutrient,fatG:nullableNutrient,carbsG:nullableNutrient,basis:z.enum(['perServing','per100g','per100ml']),source:z.literal('printed')}).nullable(),rawText:text.nullable(),page:z.number().int().positive().nullable(),warnings:z.array(text).max(50)})
export const menuImportSchema=z.strictObject({schemaVersion:z.literal(1),venueName:short.nullable(),currency:z.string().regex(/^[A-Z]{3}$/).nullable(),items:z.array(item).max(300),unparsedLines:z.array(text).max(1000)})
export type MenuImportV1=z.infer<typeof menuImportSchema>
export type MenuImportItem=z.infer<typeof item>
export function parseMenuJson(raw:string):MenuImportV1{
 if(new Blob([raw]).size>2*1024*1024)throw new MenuImportFailure(message('venue.menu.jsonSize'))
 const trimmed=raw.replace(/^\uFEFF/,'').trim(),fenced=/^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
 let data:unknown;try{data=JSON.parse(fenced?.[1]??trimmed)}catch(e){throw new MenuImportFailure(message('venue.menu.invalidJson'),{cause:e})}
 const result=menuImportSchema.safeParse(data)
 if(!result.success)throw new MenuImportFailure(message('venue.menu.invalidSchema'))
 return result.data
}
const blank=(title:string):MenuImportItem=>({title,category:null,description:null,portion:null,price:null,ingredients:[],nutrition:null,rawText:null,page:null,warnings:[]})
const number=(s:string)=>Number(s.replace(',','.'))
const headings=/^(?:завтраки|салаты|супы|горячее|десерты|напитки|закуски|гарниры|другое)$/iu
/** Conservative text extraction: require explicit portion/price separators;
 * raw lines not recognized remain available for manual review. */
export function parseMenuPages(pages:readonly string[]):MenuImportV1{
 if(new Blob([...pages]).size>2*1024*1024)throw new MenuImportFailure(message('venue.menu.menuSize'))
 const items:MenuImportItem[]=[],unparsedLines:string[]=[];let category:string|null=null,currency:string|null=null
 for(const [page,raw] of pages.entries()){
  let conflictingBasis=false;let previous:MenuImportItem|undefined,pendingBasis:'perServing'|'per100g'|'per100ml'|undefined
  for(const line of raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)){
   if(headings.test(line)){category=line;previous=undefined;pendingBasis=undefined;conflictingBasis=false;continue}
   // Nutrition headings and macro lines are not dish names. Only an
   // explicitly stated compatible basis can turn printed numbers into data.
   if(/^(?:кбжу|пищевая ценность|энергетическая ценность|калорийность|белки|жиры|углеводы)/iu.test(line)){
    const basis=/на\s*100\s*мл/iu.test(line)?'per100ml':/на\s*100\s*г(?:\s|$|:)/iu.test(line)?'per100g':/на\s*порцию/iu.test(line)?'perServing':pendingBasis??previous?.nutrition?.basis
    if(previous&&basis&&pendingBasis&&pendingBasis!==basis&&!conflictingBasis){conflictingBasis=true;previous.warnings.push(canonical('venue.menu.mixedBasis'));previous.nutrition=null}
    if(!previous||!basis||conflictingBasis||/[<>≤≥~≈]|[-−]\s*\d|\d\s*[-–—/]\s*\d/u.test(line)){unparsedLines.push(line);continue}
    const read=(re:RegExp)=>{const m=re.exec(line);return m?number(m[1]!):null}
    const next={kcal:read(/(\d+(?:[.,]\d+)?)\s*ккал/iu),proteinG:read(/(?:белки|Б)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*г/iu),fatG:read(/(?:жиры|Ж)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*г/iu),carbsG:read(/(?:углеводы|У)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*г/iu)}
    if(Object.values(next).every(v=>v===null)){pendingBasis=basis;unparsedLines.push(line);continue}
    pendingBasis=basis
    const prior=previous.nutrition
    const merged={...next}
    for(const k of ['kcal','proteinG','fatG','carbsG'] as const){if(next[k]===null)merged[k]=prior?.[k]??null;else if(prior?.[k]!=null&&prior[k]!==next[k]){merged[k]=null;previous.warnings.push(canonical('venue.menu.conflictingValues'))}}
    previous.nutrition={...merged,basis,source:'printed'};previous.rawText+='\n'+line;continue
   }
   const price=/(\d+(?:[.,]\d+)?)\s*(₽|руб\.?|RUB)\s*$/iu.exec(line),portion=/(?:^|[\s—–-])(\d+(?:[.,]\d+)?)\s*(кг|г|мл|л|шт\.?|kg|g|ml|l|pcs)(?=\s|$|[—–-])/iu.exec(line)
   if(price||portion){
    const before=line.slice(0,Math.min(price?.index??line.length,portion?.index??line.length)).replace(/[\s—–-]+$/,'').trim()
    if(!before||before.length>200||/^(?:телефон|тел\.|страница)/iu.test(before)||/\d\s*[/-]\s*\d/.test(line)){unparsedLines.push(line);previous=undefined;continue}
    const next=blank(before);next.category=category;next.rawText=line;next.page=page+1
    if(price){next.price=number(price[1]!);currency='RUB'}
    if(portion){const u=portion[2]!.toLowerCase().replace('.',''),isKg=u==='кг'||u==='kg',isL=u==='л'||u==='l';next.portion={amount:number(portion[1]!)*(isKg||isL?1000:1),unit:isKg||u==='г'||u==='g'?'g':isL||u==='мл'||u==='ml'?'ml':'pcs'}}
    next.warnings.push(canonical('venue.menu.reviewLine'))
    items.push(next);previous=next;pendingBasis=undefined;conflictingBasis=false
   }else if(previous&&line.includes(',')&&!/\d{5,}/.test(line)&&!previous.description){
    previous.description=line;previous.rawText+='\n'+line
    previous.ingredients=line.split(',').map(s=>s.trim()).filter(Boolean).slice(0,50).map(name=>({name,amount:null,unit:null,source:'printed',amountSource:'unknown'}))
   }else {unparsedLines.push(line);previous=undefined;pendingBasis=undefined;conflictingBasis=false}
  }
 }
 return parseMenuJson(JSON.stringify({schemaVersion:1,venueName:null,currency,items,unparsedLines}))
}
export function menuDraft(item:MenuImportItem,venueId:string,currency:string|null,ingredients:readonly Ingredient[],id=crypto.randomUUID()):RestaurantRecipeDraft{
 const quantity=(amount:number,unit:'g'|'ml'|'pcs')=>{const result=normalizeQuantity({amount,unit},{baseUnit:unit});if(!result.ok||result.value.milli<=0)throw new MenuImportFailure(message('venue.menu.invalidQuantity'));return result.value}
 const rawIngredients=[...item.ingredients]
 // Exact aliases and bounded word forms only; negated/flavour identity is not a positive match.
 // Named ingredients from title are candidates only if explicit token phrase, never invent hidden components.
 const title=normalizeWords(item.title).replace(/\bбез\s+\p{L}+/gu,'')
 for(const i of ingredients){
  const aliases=[i.name,...i.aliases].map(normalizeWords).filter(Boolean).sort((a,b)=>b.length-a.length)
  const alias=aliases.find(a=>(' '+title+' ').includes(' '+a+' '))
  if(alias&&!rawIngredients.some(r=>normalizeWords(r.name)===alias)&&!/без|со вкусом|веганск/u.test(item.title.toLowerCase()))rawIngredients.push({name:alias,amount:null,unit:null,source:'printed',amountSource:'unknown'})
 }
 const rows:RestaurantItemDraft[]=rawIngredients.slice(0,50).map(r=>{
  const negative=/^(?:без\s|со вкусом\s)|веганск/iu.test(r.name),m=negative?undefined:linkIngredient(r.name.replace(/курицей/giu,'курица').replace(/томатами/giu,'томат'),ingredients)
  return {id:crypto.randomUUID(),ingredientName:r.name,...(m?.status==='exact'&&m.ingredientId?{ingredientId:m.ingredientId}:{}),amount:r.amount!==null&&r.unit?quantity(r.amount,r.unit):null,ingredientSource:r.source,amountSource:r.amountSource}
 })
 return {id,sourceKind:'restaurant',venueId,title:item.title,servings:1,compositionReviewed:false,items:rows,...(item.category?{menuCategory:item.category}:{}),...(item.description?{description:item.description}:{}),...(item.portion?{portion:quantity(item.portion.amount,item.portion.unit)}:{}),...(item.price!==null?{menuPrice:{amount:item.price,currency}}:{}),...(item.nutrition?{menuNutrition:item.nutrition}:{})}
}
const promptSchemas={portionSchema:'{amount,unit:g/ml/pcs}',ingredientSchema:'{name,amount,unit,source:printed/inferred,amountSource:printed/estimated/unknown}',nutritionSchema:'{kcal,proteinG,fatG,carbsG,basis:perServing/per100g/per100ml,source:printed}'} as const
export const menuPrompt=(t:ReturnType<typeof createTranslator>)=>t('venue.menu.prompt',promptSchemas)
export const MENU_PROMPT=menuPrompt(canonical)

const parseWarningKeys=['venue.menu.mixedBasis','venue.menu.conflictingValues','venue.menu.reviewLine'] as const
export function parserMenuWarning(value:string):MessageDescriptor|undefined{const key=parseWarningKeys.find(key=>canonical(key)===value);return key?message(key):undefined}
