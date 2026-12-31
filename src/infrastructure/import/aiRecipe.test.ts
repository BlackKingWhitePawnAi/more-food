import {journal} from '../diagnostics/journal'
import {OBSERVED_PROMPT_V1,OBSERVED_PROMPT_V2} from './corpus.fixture'
import {describe,it,expect,vi,afterEach} from 'vitest'
import {AI_RECIPE_PROMPT,AI_RECIPE_EXAMPLE_V1,AI_RECIPE_PROMPT_V2,AI_RECIPE_EXAMPLE_V2,aiRecipeImportDraft,fetchAiRecipeJson,parseAiRecipeJson,parsePastedAiRecipeJson,publicRecipeJsonUrl,MAX_AI_JSON_BYTES} from './aiRecipe'
const source={schemaVersion:1,recipes:[{title:'Салат',servings:null,category:'lunch',instructions:null,items:[{name:'Масло',amount:1,unit:'tbsp',rawText:'1 ложка масла'},{name:'Соль',amount:null,unit:null,rawText:'Соль по вкусу'}]}]}
afterEach(()=>vi.unstubAllGlobals())
describe('strict AI recipe interchange',()=>{
 it('keeps unknown and kitchen units, does not synthesize stock or nutrition',()=>{
  const recipe=parseAiRecipeJson(JSON.stringify(source))[0]!
  const draft=aiRecipeImportDraft(recipe,{ingredients:[],products:[]})
  expect(draft.servings).toBeNull()
  expect(draft.items[0]).toMatchObject({amount:1,unit:'tbsp',matchStatus:'unmatched'})
  expect(draft.items[1]).toMatchObject({amount:null,unit:null,rawText:'Соль по вкусу'})
  expect(draft.items[0]?.issues.some(issue=>issue.code==='measure-volume-required')).toBe(true)
  expect(draft.items.every(item=>!item.productId)).toBe(true)
  expect(AI_RECIPE_PROMPT).toContain(JSON.stringify(AI_RECIPE_EXAMPLE_V1))
  expect(()=>parseAiRecipeJson(JSON.stringify(AI_RECIPE_EXAMPLE_V1))).not.toThrow()
 })

 it('accepts pasted Markdown fences and escaped structural brackets without changing string values',()=>{
  const recipe={...source.recipes[0]!,instructions:'Сохранить [скобки], {текст}, \\ и "кавычки".',items:[...source.recipes[0]!.items,{name:'Укроп',amount:null,unit:null,rawText:'укроп'}]}
  const raw=JSON.stringify({...source,recipes:[recipe]})
  const escaped=raw.slice(0,-4)+String.raw`\]\}\]\}`
  for(const text of [raw,'\uFEFF'+raw,'```json\n'+raw+'\n```',escaped,'```JSON\r\n'+escaped+'\r\n```']){
    expect(parsePastedAiRecipeJson(text)).toEqual([recipe])
  }
  expect(()=>parseAiRecipeJson(escaped)).toThrow()
  expect(()=>parseAiRecipeJson('```json\n'+raw+'\n```')).toThrow()
 })
 it('does not repair malformed content, execute prose, bypass schema or accept multiple documents',()=>{
  const raw=JSON.stringify(source)
  for(const text of [raw.slice(0,-1),raw+raw,'prose '+raw,'```json\n'+raw+'\n```\n```json\n'+raw+'\n```',
    raw.replace('Соль по вкусу',String.raw`Соль \] по вкусу`),raw.replace('"schemaVersion":1','"schemaVersion":2'),
    JSON.stringify({...source,id:'forbidden'}),' '.repeat(MAX_AI_JSON_BYTES)+raw]){
    expect(()=>parsePastedAiRecipeJson(text)).toThrow()
  }
 })
 it('rejects unexpected ids, types, units, versions, sizes',()=>{
  for(const value of [{...source,schemaVersion:2},{...source,recipes:[]},{...source,recipes:[{...source.recipes[0],id:'abc'}]},
   {...source,recipes:[{...source.recipes[0],servings:0}]},{...source,recipes:[{...source.recipes[0],items:[{...source.recipes[0]!.items[0],unit:'cup'}]}]}])
   expect(()=>parseAiRecipeJson(JSON.stringify(value))).toThrow()
  expect(()=>parseAiRecipeJson('x'.repeat(MAX_AI_JSON_BYTES+1))).toThrow()
 })
 it.each(['http://public.org/data','https://127.0.0.1/data','https://0x7f000001/data','https://[::1]/x','https://a.local/x','https://a.internal/x','https://localhost/x','https://u:p@public.org/x','https://public.org:444/x','https://public.org/x?token=z','https://public.org/x#fragment'])('rejects unsafe URL %s',url=>expect(()=>publicRecipeJsonUrl(url)).toThrow())
 it('distinguishes real HTTP timeout from user cancellation without logging the link',async()=>{
  const fetcher=vi.fn<typeof fetch>((_url,init)=>new Promise((_resolve,reject)=>{
   init?.signal?.addEventListener('abort',()=>reject(new DOMException('private link','AbortError')),{once:true})
  }))
  vi.stubGlobal('fetch',fetcher);vi.useFakeTimers()
  const log=vi.spyOn(journal,'record')
  try{
   const first=fetchAiRecipeJson('https://public.org/private-recipe.json')
   const rejected=expect(first).rejects.toMatchObject({name:'TimeoutError'})
   await vi.advanceTimersByTimeAsync(15000);await rejected
   const controller=new AbortController()
   const second=fetchAiRecipeJson('https://public.org/private-recipe.json',controller.signal)
   const cancelled=expect(second).rejects.toMatchObject({name:'AbortError'})
   controller.abort();await cancelled
   const ends=log.mock.calls.filter(c=>c[2]!=='started'&&c[1]==='import')
   expect(ends[0]).toEqual(['recipes','import','error',expect.any(Number),'timeout',expect.objectContaining({context:expect.objectContaining({network:'timeout',endpoint:'recipe-json'})})])
   expect(ends[1]!.slice(0,5)).toEqual(['recipes','import','cancelled',expect.any(Number),'aborted'])
   expect(JSON.stringify(ends)).not.toContain('private-recipe')
  }finally{log.mockRestore();vi.useRealTimers()}
 })
 it('fetches one explicit public HTTPS JSON with no credentials/redirects and rejects oversized body',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(source))).mockResolvedValueOnce(new Response('x'.repeat(MAX_AI_JSON_BYTES+1)))
  vi.stubGlobal('fetch',fetcher)
  expect(await fetchAiRecipeJson('https://public.org/recipes.json')).toHaveLength(1)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',mode:'cors',cache:'no-store'})
  await expect(fetchAiRecipeJson('https://public.org/recipes.json')).rejects.toThrow(/2 МиБ/)
 })
})

describe('v2 strict schema and local cross-check',()=>{
  const fixture=AI_RECIPE_EXAMPLE_V2
  const recipe=fixture.recipes[0]!
  const sample=recipe.items[0]!
  const catalog={ingredients:[],products:[]}
  const write=(items:unknown[])=>JSON.stringify({schemaVersion:2,recipes:[{...recipe,items}]})
  it('uses the same complete sample in the v2 prompt and reader',()=>{
    expect(AI_RECIPE_PROMPT_V2).toContain(JSON.stringify(fixture))
    const parsed=parseAiRecipeJson(JSON.stringify(fixture))[0]!
    const draft=aiRecipeImportDraft(parsed,catalog)
    expect(draft.items).toHaveLength(5)
    expect(draft.items[0]).toMatchObject({section:'Тесто',quantity:{kind:'range',min:580,max:585},range:{minText:'580',maxText:'585'}})
    expect(draft.items[1]).toMatchObject({quantity:{kind:'exact',value:0.5},amountText:'1/2'})
    expect(draft.items[2]).toMatchObject({name:'Яйцо',amount:1,sourceLine:3,componentIndex:0})
    expect(draft.items[3]).toMatchObject({name:'Желток',amount:1,sourceLine:3,componentIndex:1})
    expect(draft.items[2]?.rawText).toBe(draft.items[3]?.rawText)
    expect(draft.items[4]).toMatchObject({quantity:{kind:'to_taste',value:null}})
    expect(new Set(draft.items.map(row=>row.id)).size).toBe(5)
  })
  it('rejects malformed quantities, unknown keys, duplicate source coordinates, unsupported units and invalid bounds',()=>{
    for(const items of [
      [{...sample,id:'bad'}],[{...sample,quantity:{...sample.quantity,value:580}}],
      [{...sample,quantity:{...sample.quantity,min:600}}],
      [{...sample,quantity:{...sample.quantity,approximate:'yes'}}],
      [{...sample,quantity:{...sample.quantity,kind:'exact',value:1,min:null,max:2}}],
      [{...sample,quantity:{kind:'to_taste',value:1,min:null,max:null,approximate:false}}],
      [{...sample,quantity:{kind:'unspecified',value:null,min:null,max:null,approximate:true}}],
      [{...sample,unit:'bad'}],[{...sample,unit:'other',unitText:null}],
      [{...sample,rawText:' '}],[{...sample,sourceLine:0}],[{...sample,componentIndex:0.2}],
      [sample,{...sample}],[{...sample,section:'x'.repeat(201)}],
    ])expect(()=>parseAiRecipeJson(write(items))).toThrow()
  })
  it('recovers v1 ranges and exact rational quantities, preserves structured conflicts',()=>{
    const value={schemaVersion:1,recipes:[{title:'Рецепт',servings:2,category:'dessert',instructions:'Печь.',items:[
      {name:'Мука',amount:null,unit:'g',rawText:'Мука 580–585 г'},
      {name:'Корица',amount:null,unit:null,rawText:'Корица 1/3 ч. л.'},
      {name:'Кефир',amount:275,unit:'ml',rawText:'Кефир 2,5% 270 мл'},
      {name:'Соль',amount:null,unit:null,rawText:'Соль по вкусу'},
    ]}]}
    const draft=aiRecipeImportDraft(parseAiRecipeJson(JSON.stringify(value))[0]!,catalog)
    expect(draft.category).toBe('dessert')
    expect(draft.instructions).toBe('Печь.')
    expect(draft.items[0]).toMatchObject({amount:null,unit:'g',range:{min:580,max:585},quantityCrossCheck:{status:'recovered'}})
    expect(draft.items[0]?.issues.some(i=>i.code==='missing-amount')).toBe(false)
    expect(draft.items[1]).toMatchObject({amount:1/3,amountText:'1/3',unit:'tsp',quantityCrossCheck:{status:'recovered'}})
    expect(draft.items[2]).toMatchObject({amount:275,quantityCrossCheck:{status:'conflict',structured:{value:275},extracted:{value:270},extractedUnit:'ml',extractedAmountText:'270'}})
    expect(draft.items[3]).toMatchObject({quantity:{kind:'to_taste',value:null}})
  })
  it('preserves raw text verbatim, sections, note, units and conflicting known values',()=>{
    const items=[{...sample,rawText:'  Мука 580–585 г  ',section:'Тесто',note:'Просеять'},
      {...sample,sourceLine:2,quantity:{kind:'exact',value:1,min:null,max:null,approximate:false},unit:'g',unitText:'г',rawText:'Мука 1 мл'}]
    const draft=aiRecipeImportDraft(parsePastedAiRecipeJson('```json\n'+write(items)+'\n```')[0]!,catalog)
    expect(draft.items[0]?.rawText).toBe(items[0]?.rawText)
    expect(draft.items[0]).toMatchObject({section:'Тесто',note:'Просеять'})
    expect(draft.items[1]).toMatchObject({unit:'g',amount:1,quantityCrossCheck:{status:'conflict',structuredUnit:'g',extractedUnit:'ml'}})
  })
})


it('strictly reads both actual observed synthetic prompt trial outputs, and recovers v1 ranges',()=>{
  const v1=parseAiRecipeJson(JSON.stringify(OBSERVED_PROMPT_V1))[0]!
  const v2=parseAiRecipeJson(JSON.stringify(OBSERVED_PROMPT_V2))[0]!
  expect(v1.items).toHaveLength(11)
  expect(v2.items).toHaveLength(11)
  expect(v1.servings).toBeNull()
  expect(v2.servings).toBeNull()
  expect(v1.instructions).toBe(v2.instructions)
  const [legacy,modern]=[v1,v2].map(recipe=>aiRecipeImportDraft(recipe,{ingredients:[],products:[]}))
  for(const result of [legacy!,modern!]){
    expect(result.items.filter(row=>row.range).map(row=>[row.range!.min,row.range!.max])).toEqual([[580,585],[265,270],[65,70]])
    expect(result.items[2]?.rawText).toBe(result.items[3]?.rawText)
    expect(result.items[2]?.amount).toBe(1)
    expect(result.items[3]?.amount).toBe(1)
    expect(result.items[5]?.amountText).toBe('1/2')
    expect(result.items[7]?.amountText).toBe('3/2')
  }
  expect(modern!.items.every(row=>!!row.section)).toBe(true)
  expect(new Set(modern!.items.map(row=>row.sourceLine+':'+row.componentIndex)).size).toBe(11)
  expect(modern!.items[6]?.quantity?.kind).toBe('to_taste')
  expect(modern!.items[8]?.name).toBeNull()
  expect(modern!.items[10]?.quantity?.approximate).toBe(true)
})
