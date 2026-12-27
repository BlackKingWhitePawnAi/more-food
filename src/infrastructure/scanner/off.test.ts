import { describe,expect,it,vi } from 'vitest'
import { createOffClient,mapOffProduct,offBarcode,OFF_FIELDS,OFF_IDENTITY,OFF_LICENSE } from './off'

const code='4006381333931',canonical='04006381333931',timestamp='2026-12-27T10:00:00.000Z'
const base={
  code,product_name_ru:'Товар',product_name_en:'Product',product_name:'Produit',
  brands:'Бренд',ingredients_text_ru:'Состав',ingredients_text_en:'Ingredients',
  quantity:'500 g',product_quantity:'500',product_quantity_unit:'g',nutrition_data_per:'100g',
  nutriments:{'energy-kcal_100g':0,proteins_100g:0,fat_100g:'2.5',carbohydrates_100g:null},
}
const body=(fields:Record<string,unknown>=base)=>({status:'success',result:{id:'en:product-found'},product:fields})
function mapped(fields:Record<string,unknown>=base,gtin=canonical){
  const r=mapOffProduct(body(fields),gtin,timestamp)
  if(r.status!=='found')throw new Error(r.reason)
  return r.draft
}
const json=(payload:unknown,status=200,headers:Record<string,string>={})=>new Response(JSON.stringify(payload),{status,headers:{'Content-Type':'application/json',...headers}})
describe('OFF mapping of bounded, validated draft',()=>{
  it('keeps Russian fields, exact zero/null and provenance; rejects unsafe photo pointer',()=>{
    const d=mapped({...base,image_url:'https://example.invalid/pic',url:'https://example.invalid',photoId:'wrong'})
    expect(d).toMatchObject({gtin14:canonical,name:'Товар',brand:'Бренд',composition:'Состав',packageQty:500000,packageUnit:'g',
      nutrition:{basis:'per100g',kcal:0,proteinG:0,fatG:2.5,carbsG:null},
      provenance:{source:'off',sourceId:code,sourceUrl:'https://world.openfoodfacts.org/product/'+code,retrievedAt:timestamp,license:OFF_LICENSE}})
    expect(d.missing).toEqual(['Углеводы'])
    expect(d.ambiguous).toEqual([])
    expect(d).not.toHaveProperty('image_url');expect(d).not.toHaveProperty('imageUrl');expect(d).not.toHaveProperty('photoId')
  })
  it('keeps an OFF image URL pointer only when matched to product GTIN, prefers front image',()=>{
    const code='4607047610733',canonical='04607047610733'
    const front='https://images.openfoodfacts.org/images/products/460/704/761/0733/front_ru.6.400.jpg'
    const fallback='https://images.openfoodfacts.org/images/products/460/704/761/0733/1.400.jpg'
    expect(mapped({code,image_front_url:front,image_url:fallback},canonical).imageUrl).toBe(front)
    expect(mapped({code,image_front_url:'https://evil.example/'+code+'.jpg',image_url:fallback},canonical).imageUrl).toBe(fallback)
    expect(mapped({code,image_front_url:front.replace('/0733/','/0734/')},canonical).imageUrl).toBeUndefined()
    expect(mapped({code,image_front_url:front+'?track=1'},canonical).imageUrl).toBeUndefined()
  })
  it('uses explicit English then main-language fallback, no arbitrary generic name',()=>{
    expect(mapped({...base,product_name_ru:' ',ingredients_text_ru:undefined})).toMatchObject({name:'Product',composition:'Ingredients'})
    expect(mapped({...base,product_name_ru:null,product_name_en:42,ingredients_text_ru:null,ingredients_text_en:undefined,ingredients_text:'FR'})).toMatchObject({name:'Produit',composition:'FR'})
    const d=mapped({code,generic_name:'do not guess'})
    expect(d.name).toBeUndefined();expect(d.missing).toContain('Название');expect(d.missing).toContain('КБЖУ')
    expect(d.packageQty).toBeUndefined();expect(d.nutrition).toBeUndefined()
  })
  it.each([
    ['0,5 кг',500000,'g'],['2 × 60 g',120000,'g'],['1.5 L',1500000,'ml'],
    ['6 x 250 ml',1500000,'ml'],['10 cl ℮',100000,'ml'],['125 мг',125,'g'],['0.125 г',125,'g'],
  ])('parses unambiguous quantity %s',(quantity,packageQty,packageUnit)=>{
    expect(mapped({code,quantity})).toMatchObject({packageQty,packageUnit})
  })
  it('accepts explicit numeric normalized quantity and matching raw text',()=>{
    expect(mapped({code,product_quantity:750,product_quantity_unit:'ml',quantity:'0.75 l'})).toMatchObject({packageQty:750000,packageUnit:'ml'})
    expect(mapped({code,product_quantity:'125.125',product_quantity_unit:'g'})).toMatchObject({packageQty:125125,packageUnit:'g'})
  })
  it.each([
    {quantity:'6 eggs'}, {quantity:'500 g / 350 g'}, {quantity:'3 порции'}, {quantity:'0 g'}, {quantity:'0.1 mg'},
    {product_quantity:'250'}, {product_quantity:'1e999',product_quantity_unit:'g'},
    {quantity:'500 ml',product_quantity:500,product_quantity_unit:'g'},
    {quantity:'500 g',product_quantity:300,product_quantity_unit:'g'},
    {quantity:'500 g / 350 g',product_quantity:500,product_quantity_unit:'g'},
  ])('does not guess ambiguous package %j',fields=>{
    const d=mapped({code,...fields})
    expect(d.packageQty).toBeUndefined();expect(d.packageUnit).toBeUndefined();expect(d.ambiguous.join(' ')).toContain('Фасовка')
  })
  it('accepts explicit 100ml basis, never infers it from volume; kJ converted only from named per-100 field',()=>{
    const liquid={code,quantity:'1 л',nutrition_data_per:'100g',nutriments:{'energy-kcal_100g':15,proteins_100g:0}}
    expect(mapped(liquid).nutrition).toBeUndefined()
    expect(mapped(liquid).ambiguous.join(' ')).toContain('КБЖУ')
    expect(mapped({...liquid,nutrition_data_per:'100ml'}).nutrition).toEqual({basis:'per100ml',kcal:15,proteinG:0,fatG:null,carbsG:null})
    const kj=mapped({...base,nutriments:{'energy-kj_100g':418.4,proteins_100g:-1,fat_100g:'abc',carbohydrates_100g:false}}).nutrition
    expect(kj).toMatchObject({basis:'per100g',proteinG:null,fatG:null,carbsG:null});expect(kj?.kcal).toBeCloseTo(100)
    expect(mapped({...base,nutriments:{'energy-kcal_100g':0,'energy-kj_100g':418.4}}).nutrition?.kcal).toBe(0)
    expect(mapped({...base,nutriments:{energy_100g:418.4,energy_unit:'kcal'}}).nutrition).toBeUndefined()
  })
  it.each([
    {nutrition_data_per:'serving'}, {nutrition_data_per:undefined},
    {quantity:undefined,product_quantity:undefined,product_quantity_unit:undefined},
    {no_nutrition_data:'on'}, {nutriments:{'energy-kcal_prepared_100g':90,proteins_serving:10}},
  ])('does not infer portion/prepared/unknown basis %j',fields=>{
    expect(mapped({...base,...fields}).nutrition).toBeUndefined()
  })
  it.each([
    ['036000291452','0036000291452','00036000291452'],
    ['96385074','96385074','00000096385074'],
    ['4006381333931','4006381333931',canonical],
    ['04607047610733','4607047610733','04607047610733'],
  ])('preserves string identity and OFF normalization %s',(input,returned,gtin)=>{
    const d=mapped({code:returned},input)
    expect(d.gtin14).toBe(gtin);expect(d.provenance.sourceId).toBe(returned)
    expect(offBarcode(input)).toBe(returned)
  })
  it.each([null,{},[],{status:1,product:base},body({...base,code:4006381333931}),body({...base,code:'4006381333932'}),
    body({...base,code:'96385074'}),{...body(),code:'96385074'}, {...body(),status:'failure'}, {...body(),status:'success_with_errors'},
  ])('rejects wrong or malformed v3 response %j',payload=>{
    expect(mapOffProduct(payload,canonical,timestamp).status).toBe('invalid_response')
  })
  it('accepts the observed live CORS sample with absent nutrition metadata',()=>{
    const sample={code:'3274080005003',errors:[],product:{code:'3274080005003',product_name:'isabelle',quantity:'1500 ml'},result:{id:'product_found',lc_name:'Product found',name:'Product found'},status:'success',warnings:[]}
    const r=mapOffProduct(sample,'3274080005003',timestamp)
    expect(r).toMatchObject({status:'found',draft:{name:'isabelle',packageQty:1500000,packageUnit:'ml',missing:['Бренд','Состав','КБЖУ']}})
  })
  it('distinguishes explicit v3 not found',()=>{
    expect(mapOffProduct({status:'failure',result:{id:'en:product-not-found'}},canonical,timestamp).status).toBe('not_found')
  })
})

describe('OFF request policy and local fallback',()=>{
  it('requests only fixed HTTPS metadata fields, no cookies, tracking referrer, redirects, image bytes or retries',async()=>{
    const imageUrl='https://images.openfoodfacts.org/images/products/400/638/133/3931/front_en.4.400.jpg'
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(json(body({...base,image_url:imageUrl})))
    const lookup=createOffClient({fetcher,now:()=>Date.parse(timestamp)})
    expect(await lookup(canonical)).toMatchObject({status:'found',draft:{imageUrl}})
    expect(fetcher).toHaveBeenCalledTimes(1)
    const [url,init]=fetcher.mock.calls[0]!
    const parsed=new URL(String(url))
    expect(parsed.origin+parsed.pathname).toBe('https://world.openfoodfacts.org/api/v3.6/product/'+code+'.json')
    expect(parsed.searchParams.get('fields')).toBe(OFF_FIELDS)
    expect(OFF_FIELDS.split(',').filter(field=>/image|photo/.test(field))).toEqual(['image_front_url','image_url'])
    expect(init).toMatchObject({method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{Accept:'application/json','X-User-Agent':OFF_IDENTITY}})
    expect(init?.signal?.aborted).toBe(false)
  })
  it('looks up requested GTIN-14 04607047610733 as EAN-13 without losing canonical storage identity',async()=>{
    const raw='04607047610733',ean13='4607047610733'
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(json({...body({...base,code:ean13}),code:ean13}))
    const lookup=createOffClient({fetcher,now:()=>Date.parse(timestamp)})
    const result=await lookup(raw)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(new URL(String(fetcher.mock.calls[0]?.[0])).pathname).toBe('/api/v3.6/product/4607047610733.json')
    expect(result).toMatchObject({status:'found',draft:{gtin14:raw,provenance:{sourceId:ean13,sourceUrl:'https://world.openfoodfacts.org/product/'+ean13}}})
    expect((await lookup('04607047610734')).status).toBe('invalid_gtin')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it.each(['https://example.org/4006381333931','(01)04006381333931','4006381333932','00000000','123'])('does not fetch invalid or arbitrary code %s',async input=>{
    const fetcher=vi.fn<typeof fetch>()
    expect((await createOffClient({fetcher})(input)).status).toBe('invalid_gtin');expect(fetcher).not.toHaveBeenCalled()
  })
  it('does not request while offline or already aborted',async()=>{
    const fetcher=vi.fn<typeof fetch>(),a=new AbortController();a.abort()
    expect((await createOffClient({fetcher,isOnline:()=>false})(code)).status).toBe('unavailable')
    expect((await createOffClient({fetcher})(code,{signal:a.signal})).status).toBe('cancelled')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('deduplicates concurrent searches and limits request starts <15/min',async()=>{
    let now=0,resolve!: (response:Response)=>void
    const fetcher=vi.fn<typeof fetch>().mockImplementationOnce(()=>new Promise(r=>resolve=r)).mockImplementation(async()=>json(body()))
    const lookup=createOffClient({fetcher,now:()=>now})
    const first=lookup(code)
    expect((await lookup(canonical)).status).toBe('unavailable')
    expect(fetcher).toHaveBeenCalledTimes(1)
    resolve(json(body()));expect((await first).status).toBe('found')
    for(now=1000;now<60000;now+=1000)await lookup(code)
    expect(fetcher).toHaveBeenCalledTimes(12) // integer-second explicit attempts; at most 14 mathematically
  })
  it('honors server Retry-After for 429/503; never auto-retries',async()=>{
    let now=0
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(json({},429,{'Retry-After':'10'})).mockResolvedValueOnce(json({},503)).mockResolvedValueOnce(json(body()))
    const lookup=createOffClient({fetcher,now:()=>now})
    expect(await lookup(code)).toMatchObject({status:'unavailable',retryAfterSeconds:10})
    now=9999;expect(await lookup(code)).toMatchObject({status:'unavailable',retryAfterSeconds:1})
    now=10000;expect(await lookup(code)).toMatchObject({status:'unavailable',retryAfterSeconds:60})
    now=69999;expect((await lookup(code)).status).toBe('unavailable')
    expect(fetcher).toHaveBeenCalledTimes(2)
    now=70000;expect((await lookup(code)).status).toBe('found')
    expect(fetcher).toHaveBeenCalledTimes(3)
  })
  it.each([404,500,403,204])('classifies HTTP %i',async status=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(null,{status}))
    expect((await createOffClient({fetcher})(code)).status).toBe(status===404?'not_found':status===204?'invalid_response':'unavailable')
  })
  it.each(['<html>error</html>','{broken','x'.repeat(129*1024)])('rejects malformed or oversized JSON',async payload=>{
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(payload,{headers:{'Content-Type':'application/json'}}))
    expect((await createOffClient({fetcher})(code)).status).toBe('invalid_response')
  })
  it('rejects HTML and network exceptions without retry',async()=>{
    const bad=vi.fn<typeof fetch>().mockResolvedValue(new Response('unexpected',{headers:{'Content-Type':'text/html'}}))
    expect((await createOffClient({fetcher:bad})(code)).status).toBe('invalid_response')
    const failed=vi.fn<typeof fetch>().mockRejectedValue(new TypeError('network error'))
    expect((await createOffClient({fetcher:failed})(code)).status).toBe('unavailable')
    expect(failed).toHaveBeenCalledTimes(1)
  })
  it('cancels in progress and times out without leaking active lock',async()=>{
    let now=0
    const fetcher=vi.fn<typeof fetch>().mockImplementation((_url,init)=>new Promise((_r,reject)=>init?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})))
    const lookup=createOffClient({fetcher,timeoutMs:10,now:()=>now})
    const controller=new AbortController(),pending=lookup(code,{signal:controller.signal})
    controller.abort();expect((await pending).status).toBe('cancelled')
    now=5000;expect(await lookup(code)).toMatchObject({status:'unavailable',reason:expect.stringContaining('истекло')})
    now=10000;fetcher.mockResolvedValueOnce(json(body()))
    expect((await lookup(code)).status).toBe('found')
  })
})
