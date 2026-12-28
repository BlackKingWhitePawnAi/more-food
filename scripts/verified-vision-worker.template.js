/** Dedicated worker. Only allowlisted ORT resources, executable bytes verified before import. */
const base=new URL(VISION_BASE),network=self.fetch.bind(self)
const assets=Object.freeze(VISION_MANIFEST.runtime)
let session,ort,busy=false,urls=[]
const hex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')
const digest=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes))
function progress(id,message,done,total){self.postMessage({id,progress:{message,done,total}})}
async function verified(name,id,reload=false){
 const expected=assets[name]
 if(!expected)throw Error('Недопустимый ресурс.')
 const response=await network(new URL(name,base),{credentials:'omit',redirect:'error',cache:reload?'reload':'default'})
 if(!response.ok||response.status!==200||response.redirected||!response.body)throw Error('Ресурс недоступен.')
 const reader=response.body.getReader(),data=new Uint8Array(expected.bytes)
 let offset=0
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>data.length)throw Error('Некорректный ресурс.');data.set(value,offset);offset+=value.length;if(id!==undefined)progress(id,'Загрузка среды распознавания',offset,data.length)}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 if(offset!==data.length||await digest(data)!==expected.sha256){
  if(!reload)return verified(name,id,true)
  throw Error('Контрольная сумма среды распознавания не совпала.')
 }
 return data
}
Object.defineProperty(self,'XMLHttpRequest',{value:class{constructor(){throw Error('XHR refused')}},writable:false,configurable:false})
let activeId
self.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:String(input),base),name=url.href.startsWith(base.href)?url.href.slice(base.href.length):''
 if(!Object.hasOwn(assets,name)||(init?.method??(input instanceof Request?input.method:'GET'))!=='GET')throw Error('Сетевой запрос запрещён.')
 const data=await verified(name,activeId)
 return new Response(data,{status:200,headers:{'content-type':name.endsWith('.wasm')?'application/wasm':'text/javascript'}})
}
async function init(model,id){
 const expected=VISION_MANIFEST.model
 if(!(model instanceof ArrayBuffer)||model.byteLength!==expected.bytes||await digest(model)!==expected.sha256)throw Error('Нужен точный исследовательский ONNX-файл автора.')
 const sdk=URL.createObjectURL(new Blob([await verified('ort.wasm.min.mjs',id)],{type:'text/javascript'}));urls.push(sdk)
 const module=URL.createObjectURL(new Blob([await verified('ort-wasm-simd-threaded.mjs',id)],{type:'text/javascript'}));urls.push(module)
 ort=await import(sdk)
 if(ort.env.versions.web!=='1.24.3')throw Error('Несовместимая среда распознавания.')
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.initTimeout=30000
 ort.env.wasm.wasmPaths={mjs:module,wasm:new URL('ort-wasm-simd-threaded.wasm',base).href}
 progress(id,'Инициализация модели')
 session=await ort.InferenceSession.create(model,{executionProviders:['wasm'],graphOptimizationLevel:'all'})
 if(session.inputNames.length!==1||session.inputNames[0]!=='input'||session.outputNames.length!==1||session.outputNames[0]!=='output1')throw Error('Несовместимый интерфейс модели.')
}
async function run(pixels,id){
 if(!session||!(pixels instanceof ArrayBuffer)||pixels.byteLength!==224*224*4)throw Error('Некорректный кадр.')
 progress(id,'Распознавание еды')
 const rgba=new Uint8ClampedArray(pixels),n=224*224,values=new Float32Array(3*n)
 const means=[.485,.456,.406],stds=[.229,.224,.225]
 for(let c=0;c<3;c++)for(let i=0;i<n;i++)values[c*n+i]=(rgba[i*4+c]/255-means[c])/stds[c]
 const input=new ort.Tensor('float32',values,[1,3,224,224])
 let output
 try{
  output=await session.run({input})
  const result=output.output1
  if(result.dims.length!==2||result.dims[0]!==1||result.dims[1]!==101||result.data.length!==101||Array.from(result.data).some(v=>!Number.isFinite(v)))throw Error('Неожиданный выход модели.')
  return Array.from(result.data)
 }finally{input.dispose();if(output)for(const tensor of Object.values(output))tensor.dispose()}
}
async function dispose(){
 try{await session?.release()}finally{session=undefined;for(const url of urls)URL.revokeObjectURL(url);urls=[]}
}
self.onmessage=async({data})=>{
 if(busy){self.postMessage({id:data.id,error:'Распознавание уже выполняется.'});return}
 busy=true;activeId=data.id
 try{
  if(data.type==='init')await init(data.model,data.id)
  else if(data.type==='run'){const result=await run(data.pixels,data.id);self.postMessage({id:data.id,result});return}
  else throw Error('Неизвестная команда.')
  self.postMessage({id:data.id,result:null})
 }catch(error){await dispose().catch(()=>{});self.postMessage({id:data.id,error:error instanceof Error?error.message:'Ошибка распознавания.'})}
 finally{busy=false;activeId=undefined}
}
