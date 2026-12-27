import type { Nutrition, Provenance } from '../../domain/catalogue/types'
import { isSafeOffImageUrl, normalizeGTIN, normalizeSearch, toMilliQuantity } from '../../domain/catalogue/validation'

const ORIGIN='https://world.openfoodfacts.org'
export const OFF_IDENTITY='MoreFood/0.1 (https://github.com/BlackKingWhitePawnAi/more-food)'
export const OFF_LICENSE='ODbL 1.0 / DbCL 1.0'
// Request only draft fields and optional image URLs; no image bytes here.
export const OFF_FIELDS=[
  'code','product_name_ru','product_name_en','product_name','brands',
  'quantity','product_quantity','product_quantity_unit',
  'ingredients_text_ru','ingredients_text_en','ingredients_text',
  'nutrition_data_per','no_nutrition_data','nutriments','image_front_url','image_url',
].join(',')

type Package={packageQty:number;packageUnit:'g'|'ml'}
type OffProvenance=Required<Pick<Provenance,'sourceId'|'sourceUrl'|'retrievedAt'|'license'>>&{source:'off'}
export interface OffDraft {
  gtin14:string
  name?:string
  brand?:string
  packageQty?:number
  packageUnit?:'g'|'ml'
  composition?:string
  nutrition?:Nutrition
  /** Validated OFF pointer only; download requires a separate explicit action. */
  imageUrl?:string
  provenance:OffProvenance
  /** Human-readable fields to complete/verify on the local form. */
  missing:string[]
  ambiguous:string[]
}
type OffFailure={status:'not_found'|'unavailable'|'invalid_response'|'invalid_gtin'|'cancelled';reason:string;retryAfterSeconds?:number}
export type OffLookupResult={status:'found';draft:OffDraft}|OffFailure
type Dict=Record<string,unknown>
const record=(value:unknown):Dict|undefined=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Dict:undefined
const string=(value:unknown,max=2000):string|undefined=>typeof value==='string'&&value.trim()&&value.trim().length<=max?value.trim():undefined
const decimal=(value:unknown):number|undefined=>{
  if(typeof value!=='number'&&(typeof value!=='string'||!/^\d+(?:[.,]\d+)?$/.test(value.trim())))return undefined
  const n=typeof value==='number'?value:Number(value.trim().replace(',','.'))
  return Number.isFinite(n)&&n>=0?n:undefined
}
const validCode=(value:unknown):string|undefined=>{
  if(typeof value!=='string'||!/^\d+$/.test(value))return undefined
  try{return normalizeGTIN(value)}catch{return undefined}
}
const invalidResponse=():OffFailure=>({status:'invalid_response',reason:'Open Food Facts вернул непонятный или несовместимый ответ. Проверьте этикетку вручную.'})
const notFound=():OffFailure=>({status:'not_found',reason:'Товар не найден в Open Food Facts. Можно заполнить карточку вручную.'})
const cancelled=():OffFailure=>({status:'cancelled',reason:'Поиск отменён.'})

/** OFF uses 8, 13 or 14 digits after normalizing leading zeroes. Keep the local
 * 14-digit GTIN for comparisons; use the documented OFF spelling in the URL. */
export function offBarcode(gtin14:string):string{
  const valid=normalizeGTIN(gtin14)
  const digits=valid.replace(/^0+/,'')
  return digits.padStart(digits.length<=8?8:digits.length<=13?13:14,'0')
}

function unitQuantity(value:unknown,unit:unknown,multiplier=1):Package|undefined{
  const amount=decimal(value)
  if(amount===undefined||!amount||!Number.isSafeInteger(multiplier)||multiplier<=0||typeof unit!=='string')return undefined
  const token=unit.trim().toLowerCase()
  const factors:Record<string,readonly ['g'|'ml',number]>={
    g:['g',1],'г':['g',1],kg:['g',1000],'кг':['g',1000],mg:['g',.001],'мг':['g',.001],
    ml:['ml',1],'мл':['ml',1],cl:['ml',10],'сл':['ml',10],l:['ml',1000],'л':['ml',1000],
  }
  const definition=Object.hasOwn(factors,token)?factors[token]:undefined
  if(!definition)return undefined
  const [packageUnit,factor]=definition
  try{return {packageUnit,packageQty:toMilliQuantity(amount*factor*multiplier)}}catch{return undefined}
}
function textQuantity(value:string):Package|undefined{
  // Deliberately not a substring match: a drained weight, multiple competing
  // quantities, portions or an unknown unit need explicit human confirmation.
  const m=/^(?:(\d+)\s*[xх×*]\s*)?(\d+(?:[.,]\d+)?)\s*([\p{L}]+)\s*℮?$/iu.exec(value)
  return m?unitQuantity(m[2],m[3],m[1]?Number(m[1]):1):undefined
}
function packageFields(product:Dict,missing:string[],ambiguous:string[]):Package|undefined{
  const hasPair=product.product_quantity!==undefined&&product.product_quantity!==null&&product.product_quantity!==''
    ||product.product_quantity_unit!==undefined&&product.product_quantity_unit!==null&&product.product_quantity_unit!==''
  const pair=unitQuantity(product.product_quantity,product.product_quantity_unit)
  const text=string(product.quantity)
  const fromText=text?textQuantity(text):undefined
  if((hasPair&&!pair)||(text&&!fromText)||(pair&&fromText&&(pair.packageUnit!==fromText.packageUnit||pair.packageQty!==fromText.packageQty))){
    ambiguous.push('Фасовка: размер или единица требуют проверки по упаковке.')
    return undefined
  }
  const result=pair??fromText
  if(!result)missing.push('Размер и единица упаковки')
  return result
}
function preferredText(product:Dict,keys:string[],max:number,requireName=false):string|undefined{
  for(const key of keys){
    const value=string(product[key],max)
    if(value&&(!requireName||normalizeSearch(value)))return value
  }
  return undefined
}
function nutritionFields(product:Dict,pkg:Package|undefined,missing:string[],ambiguous:string[]):Nutrition|undefined{
  const n=record(product.nutriments)
  if(product.no_nutrition_data==='on'||!n){
    missing.push('КБЖУ')
    return undefined
  }
  // In legacy OFF v3, "100g" metadata and *_100g keys may also denote
  // per 100 ml for liquids. Only accept that legacy basis with confirmed
  // mass units; never infer a volume basis from bottle size or product name.
  const basis=product.nutrition_data_per==='100ml'?'per100ml':
    product.nutrition_data_per==='100g'&&pkg?.packageUnit==='g'?'per100g':undefined
  if(!basis){
    ambiguous.push('КБЖУ: не подтверждена база на 100 г или 100 мл; данные порций и готового продукта не подставлены.')
    return undefined
  }
  const number=(key:string):number|null=>decimal(n[key])??null
  let kcal=number('energy-kcal_100g')
  if(kcal===null){
    // The standard unit of the named energy-kj_100g field is kJ.
    const kj=number('energy-kj_100g')
    if(kj!==null)kcal=kj/4.184
  }
  const nutrition:Nutrition={basis,kcal,proteinG:number('proteins_100g'),fatG:number('fat_100g'),carbsG:number('carbohydrates_100g')}
  const labels=[['kcal','Калорийность'],['proteinG','Белки'],['fatG','Жиры'],['carbsG','Углеводы']] as const
  for(const [key,label] of labels)if(nutrition[key]===null)missing.push(label)
  return labels.some(([key])=>nutrition[key]!==null)?nutrition:undefined
}

/** Pure mapper: accept v3 read responses only, not a guessed remote model. */
export function mapOffProduct(body:unknown,gtin14:string,retrievedAt:string):OffLookupResult{
  const expected=validCode(gtin14)
  if(!expected)return {status:'invalid_gtin',reason:'Проверьте штрихкод GTIN.'}
  const envelope=record(body)
  if(!envelope)return invalidResponse()
  const product=record(envelope.product),result=record(envelope.result)
  const resultId=result?.id
  if(envelope.status==='failure'&&(resultId==='product_not_found'||resultId==='en:product-not-found')&&!product)return notFound()
  if((envelope.status!=='success'&&envelope.status!=='success_with_warnings')||!product||validCode(product.code)!==expected
    ||(envelope.code!==undefined&&validCode(envelope.code)!==expected))return invalidResponse()

  const missing:string[]=[],ambiguous:string[]=[]
  const name=preferredText(product,['product_name_ru','product_name_en','product_name'],300,true)
  const brand=preferredText(product,['brands'],300)
  const composition=preferredText(product,['ingredients_text_ru','ingredients_text_en','ingredients_text'],10000)
  if(!name)missing.push('Название')
  if(!brand)missing.push('Бренд')
  if(!composition)missing.push('Состав')
  const pkg=packageFields(product,missing,ambiguous)
  const nutrition=nutritionFields(product,pkg,missing,ambiguous)
  const code=product.code as string
  const imageUrl=[product.image_front_url,product.image_url].find((url):url is string=>isSafeOffImageUrl(url,code))
  return {status:'found',draft:{gtin14:expected,
    ...(name?{name}:{}),...(brand?{brand}:{}),...(composition?{composition}:{}),
    ...pkg,...(nutrition?{nutrition}:{}),...(imageUrl?{imageUrl}:{}),missing,ambiguous,
    provenance:{source:'off',sourceId:code,sourceUrl:ORIGIN+'/product/'+code,retrievedAt,license:OFF_LICENSE},
  }}
}

const MAX_BODY_BYTES=128*1024
async function readJson(response:Response):Promise<unknown>{
  if(!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('Content-Type')??''))throw new SyntaxError('Not JSON')
  const declared=Number(response.headers.get('Content-Length'))
  if(declared>MAX_BODY_BYTES||!response.body)throw new SyntaxError('Invalid response size')
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
  let bytes=0,text=''
  try{
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      bytes+=value.byteLength
      if(bytes>MAX_BODY_BYTES)throw new SyntaxError('Response too large')
      text+=decoder.decode(value,{stream:true})
    }
    return JSON.parse(text+decoder.decode())
  }finally{
    // Cancellation after reading the complete stream is harmless.
    await reader.cancel().catch(()=>undefined)
    reader.releaseLock()
  }
}

const REQUEST_INTERVAL=4500 // at most 14 starts within any rolling minute per tab
type OffClientOptions={fetcher?:typeof fetch;now?:()=>number;isOnline?:()=>boolean;timeoutMs?:number}
export function createOffClient({fetcher=(...args)=>fetch(...args),now=Date.now,isOnline=()=>typeof navigator==='undefined'||navigator.onLine!==false,timeoutMs=10000}:OffClientOptions={}){
  let nextRequestAt=0,active=false
  return async function lookup(code:string,{signal}: {signal?:AbortSignal}={}):Promise<OffLookupResult>{
    let gtin14:string
    try{gtin14=normalizeGTIN(code)}catch{return {status:'invalid_gtin',reason:'Введите корректный GTIN из 8, 12, 13 или 14 цифр.'}}
    if(signal?.aborted)return cancelled()
    if(!isOnline())return {status:'unavailable',reason:'Нет подключения к интернету. Можно заполнить карточку вручную.'}
    if(active)return {status:'unavailable',reason:'Поиск уже выполняется. Дождитесь результата.'}
    const started=now()
    if(started<nextRequestAt){
      const retryAfterSeconds=Math.ceil((nextRequestAt-started)/1000)
      return {status:'unavailable',reason:'Повторите поиск немного позже или заполните карточку вручную.',retryAfterSeconds}
    }
    active=true;nextRequestAt=started+REQUEST_INTERVAL
    const controller=new AbortController()
    const abort=()=>controller.abort()
    signal?.addEventListener('abort',abort,{once:true})
    const timeout=setTimeout(abort,timeoutMs)
    const url=new URL(ORIGIN+'/api/v3/product/'+offBarcode(gtin14)+'.json')
    url.searchParams.set('fields',OFF_FIELDS)
    try{
      const response=await fetcher(url.toString(),{
        method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        headers:{Accept:'application/json','X-User-Agent':OFF_IDENTITY},signal:controller.signal,
      })
      if(signal?.aborted)return cancelled()
      if(controller.signal.aborted)return {status:'unavailable',reason:'Время ожидания Open Food Facts истекло. Заполните карточку вручную или повторите позже.'}
      if(response.redirected||response.type==='opaque'||response.type==='opaqueredirect')return invalidResponse()
      if(response.status===404)return notFound()
      if(response.status===429||response.status===503){
        const header=response.headers.get('Retry-After')?.trim()
        const raw=header&&/^\d+$/.test(header)?Number(header):header?Math.ceil((Date.parse(header)-now())/1000):NaN
        const delay=Number.isSafeInteger(raw)&&raw>0?Math.max(5,raw):60
        nextRequestAt=Math.max(nextRequestAt,now()+delay*1000)
        return {status:'unavailable',reason:'Open Food Facts временно ограничил запросы. Повторите позже или заполните карточку вручную.',retryAfterSeconds:delay}
      }
      if(!response.ok)return {status:'unavailable',reason:'Open Food Facts временно недоступен. Можно заполнить карточку вручную.'}
      if(response.status!==200)return invalidResponse()
      let body:unknown
      try{body=await readJson(response)}catch{
        if(controller.signal.aborted)throw new Error('Aborted')
        return invalidResponse()
      }
      if(signal?.aborted)return cancelled()
      if(controller.signal.aborted)return {status:'unavailable',reason:'Время ожидания Open Food Facts истекло.'}
      return mapOffProduct(body,gtin14,new Date(now()).toISOString())
    }catch{
      if(signal?.aborted)return cancelled()
      return {status:'unavailable',reason:controller.signal.aborted?'Время ожидания Open Food Facts истекло.':'Не удалось связаться с Open Food Facts. Можно заполнить карточку вручную.'}
    }finally{
      clearTimeout(timeout);signal?.removeEventListener('abort',abort);active=false
    }
  }
}

/** No side effects until the caller invokes this after an explicit user action. */
export const lookupOffProduct=createOffClient()
