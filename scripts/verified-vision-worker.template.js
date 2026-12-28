/** Dedicated worker. Only allowlisted ORT resources, executable bytes verified before import. */
const base=new URL(VISION_BASE),network=self.fetch.bind(self)
const assets=Object.freeze(VISION_MANIFEST.runtime)
let session,ort,modelKind,busy=false,urls=[]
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
 if(!(model instanceof ArrayBuffer))throw Error('Нужен точный исследовательский ONNX-файл автора.')
 const expected=model.byteLength===VISION_MANIFEST.products.bytes?VISION_MANIFEST.products:VISION_MANIFEST.model
 if(model.byteLength!==expected.bytes||await digest(model)!==expected.sha256)throw Error('Нужен точный исследовательский ONNX-файл автора.')
 modelKind=expected===VISION_MANIFEST.products?'products':'dishes'
 const sdk=URL.createObjectURL(new Blob([await verified('ort.wasm.min.mjs',id)],{type:'text/javascript'}));urls.push(sdk)
 const module=URL.createObjectURL(new Blob([await verified('ort-wasm-simd-threaded.mjs',id)],{type:'text/javascript'}));urls.push(module)
 ort=await import(sdk)
 if(ort.env.versions.web!=='1.24.3')throw Error('Несовместимая среда распознавания.')
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.wasm.initTimeout=30000
 ort.env.wasm.wasmPaths={mjs:module,wasm:new URL('ort-wasm-simd-threaded.wasm',base).href}
 progress(id,'Инициализация модели')
 session=await ort.InferenceSession.create(model,{executionProviders:['wasm'],graphOptimizationLevel:'all'})
 const inputName=modelKind==='products'?'inputs':'input'
 const outputs=modelKind==='products'?['detection_boxes','detection_classes','detection_scores','num_detections']:['output1']
 if(session.inputNames.length!==1||session.inputNames[0]!==inputName||session.outputNames.length!==outputs.length||!outputs.every(name=>session.outputNames.includes(name)))throw Error('Несовместимый интерфейс модели.')
}
async function detectProducts(pixels,id){
 if(!session||!(pixels instanceof ArrayBuffer)||pixels.byteLength!==300*300*4)throw Error('Некорректный кадр продукта.')
 progress(id,'Поиск продуктов')
 const rgba=new Uint8Array(pixels),rgb=new Uint8Array(300*300*3)
 for(let i=0,j=0;i<rgba.length;i+=4,j+=3){rgb[j]=rgba[i];rgb[j+1]=rgba[i+1];rgb[j+2]=rgba[i+2]}
 const input=new ort.Tensor('uint8',rgb,[1,300,300,3])
 let output
 try{
  output=await session.run({inputs:input})
  const {detection_boxes:boxes,detection_classes:classes,detection_scores:scores,num_detections:num}=output
  const n=num.data[0]
  if(num.data.length!==1||!Number.isInteger(n)||n<0||n>100||boxes.dims.length!==3||boxes.dims[0]!==1||boxes.dims[1]!==100||boxes.dims[2]!==4||classes.dims.length!==2||classes.dims[0]!==1||classes.dims[1]!==100||scores.dims.length!==2||scores.dims[0]!==1||scores.dims[1]!==100||boxes.data.length!==400||classes.data.length!==100||scores.data.length!==100)throw Error('Неожиданный выход детектора.')
  const result=[]
  for(let i=0;i<n;i++){
    const classId=classes.data[i],score=scores.data[i],box=Array.from(boxes.data.slice(i*4,i*4+4))
    if(!Number.isInteger(classId)||classId<1||classId>90||!Number.isFinite(score)||score<0||score>1||box.some(x=>!Number.isFinite(x)))throw Error('Неожиданный результат детектора.')
    result.push({classId,score,box})
  }
  return result
 }finally{input.dispose();if(output)for(const tensor of Object.values(output))tensor.dispose()}
}
async function run(pixels,id){
 if(modelKind==='products')return detectProducts(pixels,id)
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
 try{await session?.release()}finally{session=undefined;modelKind=undefined;for(const url of urls)URL.revokeObjectURL(url);urls=[]}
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
