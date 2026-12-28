import {parseStarterCatalog,STARTER_DATA_BYTES,STARTER_DATA_FILE,STARTER_DATA_SHA256,type StarterCatalog} from '../../domain/recipe-templates'

async function load(signal:AbortSignal|undefined,reload:boolean):Promise<StarterCatalog>{
  const url=new URL(import.meta.env.BASE_URL+STARTER_DATA_FILE,document.baseURI)
  if(url.origin!==location.origin)throw new Error('Подборка должна загружаться с адреса приложения.')
  const response=await fetch(url,{signal,cache:reload?'reload':'default',credentials:'omit',redirect:'error'})
  if(!response.ok||response.status!==200||response.redirected||!response.body)throw new Error('Готовые рецепты не загружены. Подключитесь к сети и повторите попытку.')
  const reader=response.body.getReader(),bytes=new Uint8Array(STARTER_DATA_BYTES)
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
  if(digest!==STARTER_DATA_SHA256)throw new Error('Контрольная сумма подборки не совпадает.')
  return parseStarterCatalog(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))
}
export async function loadStarterRecipes(signal?:AbortSignal):Promise<StarterCatalog>{
  try{return await load(signal,false)}catch(error){
    if(signal?.aborted)throw error
    // Exactly one cache refresh, not an arbitrary network retry loop.
    return load(signal,true)
  }
}
