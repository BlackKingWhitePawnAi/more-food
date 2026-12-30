import {diagnose,DiagnosticFailure,DiagnosticRejection} from '../diagnostics/journal'
import { isRecipeCategory, type RecipeCategory } from '../../domain/recipes'
import { linkIngredient } from './matching'
import type { CatalogIndex, ImportedRecipeDraft, ImportedUnit, ExtractedItem } from './types'

export const MAX_AI_JSON_BYTES = 2 * 1024 * 1024
export const MAX_AI_RECIPES = 20
const units = ['g','kg','ml','l','pcs','tbsp','tsp','glass','unknown'] as const
type AiUnit = typeof units[number]
export interface AiRecipe {
  title: string | null
  servings: number | null
  category: RecipeCategory | null
  instructions: string | null
  items: {name:string|null; amount:number|null; unit:AiUnit|null; rawText:string}[]
}

export const AI_RECIPE_PROMPT = `Преобразуй мои заметки или фото рецептов в файл recipes.json с валидным JSON. Если файл создать нельзя, верни один блок JSON; не экранируй структурные скобки обратными слешами. Не выдумывай граммы, объём, порции, категорию или КБЖУ. Неизвестное = null. Сохраняй исходную строку ингредиента; ложки и стаканы не переводить в граммы. Не добавляй идентификаторы, ссылки, продукты базы или другие поля. Допустимые category: breakfast, lunch, dinner, dessert, snack или null. Допустимые unit: g, kg, ml, l, pcs, tbsp, tsp, glass, unknown или null. Максимум 20 рецептов. Строго формат:
{"schemaVersion":1,"recipes":[{"title":"Гречка","servings":null,"category":null,"instructions":null,"items":[{"name":"Гречка","amount":100,"unit":"g","rawText":"Гречка 100 г"},{"name":"Соль","amount":null,"unit":null,"rawText":"Соль по вкусу"}]}]}`

function record(value: unknown, keys: readonly string[]): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || !keys.every(key=>Object.hasOwn(value,key)))
    throw new Error('JSON не соответствует схеме версии 1.')
  return value as Record<string,unknown>
}
function boundedText(value:unknown, max:number):string {
  if(typeof value!=='string'||!value.trim()||value.length>max)throw new Error('Некорректное текстовое поле в JSON.')
  return value.trim()
}
function optionalPositive(value:unknown,max:number):number|null {
  if(value===null)return null
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>max)throw new Error('Некорректное количество в JSON.')
  return value
}
function checkInputSize(text:string) {
  if(new TextEncoder().encode(text).length>MAX_AI_JSON_BYTES)throw new DiagnosticRejection('invalid','JSON больше 2 МиБ.')
}
export function parseAiRecipeJson(text:string):AiRecipe[] {
  checkInputSize(text)
  let value:unknown
  try{value=JSON.parse(text)}catch{throw new Error('Не удалось прочитать JSON. Проверьте, что он полностью скопирован.')}

  return validateAiRecipes(value)
}

/** Some chat clients copy a Markdown fence and/or backslashes before JSON
 * structural brackets. Only normalize transport punctuation outside strings;
 * do not repair data, guess missing fields, or interpret executable text. */
export function parsePastedAiRecipeJson(text:string):AiRecipe[] {
  checkInputSize(text)
  const trimmed=text.trim()
  let value:unknown
  try{value=JSON.parse(trimmed)}catch{
    const fence=trimmed.match(/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i)
    const source=fence?.[1]??trimmed
    let inside=false
    let normalized=''
    for(let i=0;i<source.length;i++){
      const char=source[i]!
      if(inside&&char==='\\'){
        normalized+=char
        if(i+1<source.length)normalized+=source[++i]
        continue
      }
      if(char==='"')inside=!inside
      if(!inside&&char==='\\'&&'{}[]'.includes(source[i+1]??' ')){
        normalized+=source[++i]
      }else normalized+=char
    }
    try{value=JSON.parse(normalized)}catch{throw new Error('Не удалось прочитать JSON. Скопируйте его целиком или откройте файл .json.')}
  }
  return validateAiRecipes(value)
}
function validateAiRecipes(value:unknown):AiRecipe[] {
  const root=record(value,['schemaVersion','recipes'])
  if(root.schemaVersion!==1||!Array.isArray(root.recipes)||root.recipes.length<1||root.recipes.length>MAX_AI_RECIPES)
    throw new Error('Нужна версия 1 и от 1 до 20 рецептов.')
  return root.recipes.map(value=>{
    const recipe=record(value,['title','servings','category','instructions','items'])
    if(recipe.category!==null&&!isRecipeCategory(recipe.category))throw new Error('Неизвестная категория рецепта.')
    if(!Array.isArray(recipe.items)||recipe.items.length<1||recipe.items.length>100)throw new Error('Нужно от 1 до 100 ингредиентов на рецепт.')
    return {title:recipe.title===null?null:boundedText(recipe.title,200),servings:optionalPositive(recipe.servings,10000),
      category:recipe.category as RecipeCategory|null,
      instructions:recipe.instructions===null?null:boundedText(recipe.instructions,20000),
      items:recipe.items.map(value=>{
        const item=record(value,['name','amount','unit','rawText'])
        if(item.unit!==null&&!units.some(unit=>unit===item.unit))throw new Error('Неизвестная единица измерения.')
        return {name:item.name===null?null:boundedText(item.name,200),amount:optionalPositive(item.amount,1000000),unit:item.unit as AiUnit|null,rawText:boundedText(item.rawText,1000)}
      })}
  })
}
export function aiRecipeImportDraft(recipe:AiRecipe,catalog:CatalogIndex):ImportedRecipeDraft {
  let offset=0
  const items:ExtractedItem[]=recipe.items.map((item,index)=>{
    const match=linkIngredient(item.name??'',catalog.ingredients)
    const start=offset; offset+=item.rawText.length+1
    const issues:ExtractedItem['issues']=[]
    if(item.amount===null)issues.push({code:'missing-amount',message:'Количество не указано в источнике.',blocking:true})
    if(item.unit===null||item.unit==='unknown')issues.push({code:'unknown-unit',message:'Нужно выбрать исходную или измеренную единицу.',blocking:true})
    if(item.unit==='tbsp'||item.unit==='tsp'||item.unit==='glass')issues.push({code:'measure-volume-required',message:'Укажите измеренное количество; пересчёт не выполняется автоматически.',blocking:true})
    return {id:'ai-row-'+index,rawText:item.rawText,span:{line:index+1,start,end:offset-1},
      name:item.name,brand:null,amount:item.amount,amountText:item.amount===null?null:String(item.amount),
      rawAmountText:item.amount===null?null:String(item.amount),unit:item.unit as ImportedUnit|null,rawUnitText:item.unit,
      candidateIds:match.candidateIds,ingredientId:match.status==='exact'?match.ingredientId:undefined,
      productCandidateIds:[],matchStatus:match.status,issues}
  })
  return {title:recipe.title,servings:recipe.servings,items,instructions:recipe.instructions??'',notes:'',issues:[],
    rawText:items.map(item=>item.rawText).join('\n'),requiresReview:true}
}

/** Browser cannot resolve/check DNS IP addresses. Reject literal hosts and
 * known private naming conventions before an explicit, credential-free GET.
 * This is not a server-side SSRF proxy; no redirects or authenticated links. */
export function publicRecipeJsonUrl(input:string):URL {
  let url:URL
  try{url=new URL(input.trim())}catch{throw new Error('Нужна публичная HTTPS-ссылка на JSON.')}
  const host=url.hostname.toLowerCase()
  const labels=host.split('.')
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||url.search
    ||labels.length<2||!labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ||!/[a-z]/.test(labels.at(-1)??'')||/^(?:localhost|local|internal|home|lan|test|invalid|example|onion|arpa|corp)$/.test(labels.at(-1)??'')
    ||host==='localhost.localdomain'||host.endsWith('.localdomain'))throw new Error('Допустима только публичная HTTPS-ссылка без параметров, паролей и локальных адресов.')
  return url
}
export async function fetchAiRecipeJson(input:string,signal?:AbortSignal):Promise<AiRecipe[]> {return diagnose('recipes','import',async setContext=>{
  let url:URL;try{url=publicRecipeJsonUrl(input)}catch(error){throw new DiagnosticRejection('invalid',error instanceof Error?error.message:'Некорректная ссылка.')}
  const controller=new AbortController()
  const abort=()=>controller.abort()
  if(signal?.aborted)abort()
  signal?.addEventListener('abort',abort,{once:true})
  let timedOut=false,httpStatus:number|undefined
  const timeout=setTimeout(()=>{timedOut=true;abort()},15000)
  try{
    setContext({method:'GET',endpoint:'recipe-json'})
    const response=await fetch(url,{method:'GET',credentials:'omit',mode:'cors',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal})
    httpStatus=response.status;setContext({method:'GET',endpoint:'recipe-json',httpStatus,network:'online'})
    if(!response.ok||response.redirected||response.type==='opaque'||!response.body)throw new DiagnosticFailure('unavailable','Не удалось открыть публичный JSON.')
    const size=response.headers.get('content-length')
    if(size&&Number(size)>MAX_AI_JSON_BYTES)throw new DiagnosticRejection('invalid','JSON больше 2 МиБ.')
    const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
    let bytes=0,text=''
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        bytes+=value.byteLength
        if(bytes>MAX_AI_JSON_BYTES)throw new DiagnosticRejection('invalid','JSON больше 2 МиБ.')
        text+=decoder.decode(value,{stream:true})
      }
      text+=decoder.decode()
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
    if(signal?.aborted)throw new DOMException('Отменено','AbortError')
    if(timedOut)throw new DOMException('Время ожидания JSON истекло.','TimeoutError')
    try{return parseAiRecipeJson(text)}catch(error){throw new DiagnosticRejection('invalid',error instanceof Error?error.message:'Некорректный JSON.')}
  }catch(error){
    if(signal?.aborted)throw new DOMException('Отменено','AbortError')
    if(timedOut){setContext({method:'GET',endpoint:'recipe-json',httpStatus,network:'timeout'});throw new DOMException('Время ожидания JSON истекло.','TimeoutError')}
    if(httpStatus===undefined){setContext({method:'GET',endpoint:'recipe-json',network:'error'});throw new DiagnosticFailure('network','Не удалось открыть публичный JSON.')}
    throw error
  }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort)}
})}
