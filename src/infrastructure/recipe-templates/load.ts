import {diagnose,type DiagnosticTrace} from '../diagnostics/journal'
import {verifiedResourceResponse} from '../diagnostics/resourceFetch'
import {parseStarterCatalog,STARTER_DATA_BYTES,STARTER_DATA_FILE,STARTER_DATA_SHA256,type StarterCatalog} from '../../domain/recipe-templates'
import {NORMALIZED_STARTER_FILE,NORMALIZED_STARTER_BYTES,NORMALIZED_STARTER_SHA256,parseNormalizedStarterCatalog,type NormalizedStarterCatalog} from '../../domain/recipe-templates/normalized'

async function loadVerifiedJson(file:string,length:number,expected:string,signal:AbortSignal|undefined,reload:boolean,trace:DiagnosticTrace):Promise<unknown>{
  const url=new URL(import.meta.env.BASE_URL+file,document.baseURI)
  if(url.origin!==location.origin)throw new Error('Подборка должна загружаться с адреса приложения.')
  const response=await verifiedResourceResponse('recipes','loadStarter',file===NORMALIZED_STARTER_FILE?'starter-normalized':'starter-recipes',()=>fetch(url,{signal,cache:reload?'reload':'default',credentials:'omit',redirect:'error'}),'Готовые рецепты не загружены. Подключитесь к сети и повторите попытку.',{},trace)
  const reader=response.body!.getReader(),bytes=new Uint8Array(length)
  let size=0
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break
      if(size+value.byteLength>bytes.length)throw new Error('Размер подборки не совпадает с проверенным.')
      bytes.set(value,size);size+=value.byteLength
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(size!==bytes.length)throw new Error('Размер подборки не совпадает с проверенным.')
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  if(digest!==expected)throw new Error('Контрольная сумма подборки не совпадает.')
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown
}
async function retryOnce<T>(load:(reload:boolean)=>Promise<T>,signal?:AbortSignal):Promise<T>{
  try{return await load(false)}catch(error){
    if(signal?.aborted)throw error
    return load(true)
  }
}
export function loadStarterRecipes(signal?:AbortSignal):Promise<StarterCatalog>{
  return diagnose('recipes','loadStarter',(_context,trace)=>retryOnce(async reload=>parseStarterCatalog(await loadVerifiedJson(STARTER_DATA_FILE,STARTER_DATA_BYTES,STARTER_DATA_SHA256,signal,reload,trace)),signal))
}
export function loadNormalizedStarterRecipes(source:StarterCatalog,signal?:AbortSignal):Promise<NormalizedStarterCatalog>{
  return diagnose('recipes','loadStarter',(_context,trace)=>retryOnce(async reload=>parseNormalizedStarterCatalog(await loadVerifiedJson(NORMALIZED_STARTER_FILE,NORMALIZED_STARTER_BYTES,NORMALIZED_STARTER_SHA256,signal,reload,trace),source),signal))
}
export async function loadReadyRecipes(signal?:AbortSignal){
  const source=await loadStarterRecipes(signal)
  const normalized=await loadNormalizedStarterRecipes(source,signal)
  return {source,normalized}
}
