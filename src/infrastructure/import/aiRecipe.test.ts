import {journal} from '../diagnostics/journal'
import {describe,it,expect,vi,afterEach} from 'vitest'
import {AI_RECIPE_PROMPT,aiRecipeImportDraft,fetchAiRecipeJson,parseAiRecipeJson,parsePastedAiRecipeJson,publicRecipeJsonUrl,MAX_AI_JSON_BYTES} from './aiRecipe'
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
  expect(()=>parseAiRecipeJson(AI_RECIPE_PROMPT.split('Строго формат:\n')[1]!)).not.toThrow()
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
