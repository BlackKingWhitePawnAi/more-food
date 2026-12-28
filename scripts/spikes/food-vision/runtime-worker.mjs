import {graphBytes,INPUT_SHAPE} from './graph.mjs'
const assets=Object.freeze({
 'ort.wasm.min.mjs':{bytes:49997,sha256:'d5a6d7bc8ee587648fb3742dde8c0094d17cbd3822a68bbec8ddfcd4f2adb88e'},
 'ort-wasm-simd-threaded.mjs':{bytes:24274,sha256:'5687566b1bc1c8cf628d76c2ddb16b2a3b81a7997273d4666564880495088e57'},
 'ort-wasm-simd-threaded.wasm':{bytes:12361745,sha256:'be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17'},
})
const base=new URL('./',self.location.href),network=self.fetch.bind(self)
function hex(bytes){return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')}
async function verified(name){
 const expected=assets[name]
 if(!expected)throw Error('asset refused')
 const response=await network(new URL(name,base),{credentials:'omit',redirect:'error',cache:'no-store'})
 if(!response.ok||response.status!==200||response.redirected||!response.body)throw Error('asset unavailable')
 const reader=response.body.getReader(),data=new Uint8Array(expected.bytes)
 let offset=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>data.length)throw Error('asset oversized');data.set(value,offset);offset+=value.length}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(offset!==data.length||hex(await crypto.subtle.digest('SHA-256',data))!==expected.sha256)throw Error('asset integrity mismatch')
 return data
}
Object.defineProperty(self,'XMLHttpRequest',{value:class{constructor(){throw Error('XHR refused')}},writable:false,configurable:false})
self.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:String(input),base),name=url.href.startsWith(base.href)?url.href.slice(base.href.length):''
 if(!Object.hasOwn(assets,name)||(init?.method??(input instanceof Request?input.method:'GET'))!=='GET')throw Error('network refused')
 const data=await verified(name)
 return new Response(data,{status:200,headers:{'content-type':name.endsWith('.wasm')?'application/wasm':'text/javascript'}})
}
let ort,session,urls=[],busy=false
async function init(){
 const start=performance.now()
 const sdk=URL.createObjectURL(new Blob([await verified('ort.wasm.min.mjs')],{type:'text/javascript'}));urls.push(sdk)
 const module=URL.createObjectURL(new Blob([await verified('ort-wasm-simd-threaded.mjs')],{type:'text/javascript'}));urls.push(module)
 ort=await import(sdk)
 if(ort.env.versions.web!=='1.24.3')throw Error('wrong runtime')
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.initTimeout=30000
 ort.env.wasm.wasmPaths={mjs:module,wasm:new URL('ort-wasm-simd-threaded.wasm',base).href}
 session=await ort.InferenceSession.create(graphBytes(),{executionProviders:['wasm'],graphOptimizationLevel:'all'})
 return {initMs:performance.now()-start,version:ort.env.versions.web,threads:ort.env.wasm.numThreads,graphBytes:graphBytes().length}
}
async function run(){
 if(!session)throw Error('not initialized')
 const values=new Float32Array(1*3*224*224).fill(.5),input=new ort.Tensor('float32',values,INPUT_SHAPE)
 let output
 const start=performance.now()
 try{
  output=await session.run({X:input})
  return {ms:performance.now()-start,values:Array.from(output.Y.data),dims:Array.from(output.Y.dims)}
 }finally{input.dispose();if(output)for(const tensor of Object.values(output))tensor.dispose()}
}
async function dispose(){
 try{await session?.release()}finally{session=undefined;for(const url of urls)URL.revokeObjectURL(url);urls=[]}
}
self.onmessage=async({data})=>{
 if(busy){self.postMessage({id:data.id,error:'busy'});return}
 busy=true
 try{
  const result=data.type==='init'?await init():data.type==='run'?await run():data.type==='dispose'?await dispose():null
  self.postMessage({id:data.id,result})
 }catch(error){await dispose().catch(()=>{});self.postMessage({id:data.id,error:String(error)})}
 finally{busy=false}
}
