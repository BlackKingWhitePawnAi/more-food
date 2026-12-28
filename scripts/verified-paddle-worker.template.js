/* Same-origin, exact assets only. No image bytes or user text enter fetch. */
const base=new URL('./',self.location.href)
const originalFetch=self.fetch.bind(self)
// Emscripten falls back to synchronous XHR after fetch rejection. That path
// would bypass verification, including when no service worker controls us.
Object.defineProperty(self,'XMLHttpRequest',{value:class{
 constructor(){throw new Error('Paddle XMLHttpRequest is disabled')}
},writable:false,configurable:false})
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
async function verifiedBytes(name,reload=false){
 const expected=PADDLE_ASSETS[name]
 if(!expected)throw new Error('Unknown Paddle asset')
 const response=await originalFetch(new URL(name,base),{credentials:'omit',redirect:'error',cache:reload?'reload':'default'})
 if(!response.ok||response.status!==200||response.redirected||!response.body)throw new Error('Paddle asset unavailable')
 const reader=response.body.getReader(),bytes=new Uint8Array(expected.bytes)
 let size=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(size+value.byteLength>bytes.length)throw new Error('Paddle asset too large');bytes.set(value,size);size+=value.byteLength}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(size!==bytes.length||await hash(bytes)!==expected.sha256)throw new Error('Paddle asset integrity mismatch')
 return bytes
}
async function checked(name){try{return await verifiedBytes(name)}catch{return verifiedBytes(name,true)}}
self.fetch=async(input,init)=>{
 const request=input instanceof Request?input:undefined
 const url=new URL(request?request.url:String(input),base)
 const name=url.href.startsWith(base.href)?url.href.slice(base.href.length):''
 if(!Object.hasOwn(PADDLE_ASSETS,name)||(init?.method??request?.method??'GET')!=='GET')throw new Error('Paddle refuses non-local request')
 const bytes=await checked(name)
 return new Response(bytes,{status:200,headers:{'content-type':name.endsWith('.wasm')?'application/wasm':name.endsWith('.js')||name.endsWith('.mjs')?'text/javascript':'application/octet-stream'}})
}
let sdkUrl,mjsUrl
try{
 // Import the exact verified bytes, not a second request to an executable URL.
 sdkUrl=URL.createObjectURL(new Blob([await checked('sdk-worker.js')],{type:'text/javascript'}))
 mjsUrl=URL.createObjectURL(new Blob([await checked('ort-wasm-simd-threaded.jsep.mjs')],{type:'text/javascript'}))
 self.addEventListener('message',event=>{
   if(event.data?.kind==='worker-transport-request'&&event.data.type==='dispose'){
     if(mjsUrl)URL.revokeObjectURL(mjsUrl)
     mjsUrl=undefined
   }
 })
 await import(sdkUrl)
 URL.revokeObjectURL(sdkUrl);sdkUrl=undefined
 self.postMessage({kind:'more-food-paddle-ready',wasmModuleUrl:mjsUrl})
}catch{
 if(sdkUrl)URL.revokeObjectURL(sdkUrl)
 if(mjsUrl)URL.revokeObjectURL(mjsUrl)
 self.postMessage({kind:'more-food-paddle-error'})
}
