/** Pinned official archives, never user images. Only the exact ONNX and YAML
 * files are retained, in a deterministic minimal ustar archive. */
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile,rename,rm} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const manifest=JSON.parse(await readFile(join(root,'src/infrastructure/ocr/paddle-manifest.json'),'utf8'))
const cache=resolve(process.env.MORE_FOOD_PADDLE_CACHE||join(root,'.cache/paddle-models'))
const output=join(root,'public/ocr/paddle')
await mkdir(cache,{recursive:true});await mkdir(output,{recursive:true})
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
function verified(bytes,expected,label){if(bytes.length!==expected.bytes||sha(bytes)!==expected.sha256)throw new Error('Paddle asset mismatch: '+label);return bytes}
async function archive(model){
 const path=join(cache,model.name+'.tar'),expected={bytes:model.archiveBytes,sha256:model.archiveSha256}
 try{return verified(await readFile(path),expected,path)}catch{/* exact official source retry */}
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),120_000)
 const temp=path+'.'+process.pid+'.tmp'
 try{
  const response=await fetch(model.archiveUrl,{redirect:'error',credentials:'omit',cache:'no-store',signal:abort.signal})
  if(!response.ok||response.status!==200||!response.body)throw new Error('Official Paddle model archive unavailable')
  const reader=response.body.getReader(),bytes=Buffer.alloc(expected.bytes);let size=0
  try{for(;;){const {done,value}=await reader.read();if(done)break;if(size+value.length>bytes.length)throw new Error('Paddle archive exceeds pinned size');bytes.set(value,size);size+=value.length}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  if(size!==bytes.length)throw new Error('Incomplete Paddle archive')
  verified(bytes,expected,path);await writeFile(temp,bytes,{flag:'wx'});await rename(temp,path);return bytes
 }finally{clearTimeout(timer);abort.abort();await rm(temp,{force:true})}
}
function tarFiles(bytes,model){
 const files=new Map()
 for(let i=0;i+512<=bytes.length;){
  const header=bytes.subarray(i,i+512)
  if(header.every(byte=>byte===0))break
  const name=header.subarray(0,100).toString().replace(/\0.*$/s,''),sizeText=header.subarray(124,136).toString().replace(/\0.*$/s,'').trim()
  if(!/^[0-7]+$/.test(sizeText))throw new Error('Invalid pinned tar header')
  const size=parseInt(sizeText,8),start=i+512,end=start+size
  if(!Number.isSafeInteger(size)||end>bytes.length)throw new Error('Invalid pinned tar size')
  for(const [file,expected] of Object.entries(model.files))if(name===model.name+'_onnx_infer/'+file){
   if(files.has(file)||!['0','\0'].includes(String.fromCharCode(header[156])))throw new Error('Invalid pinned model entry')
   files.set(file,verified(bytes.subarray(start,end),expected,file))
  }
  i=start+Math.ceil(size/512)*512
 }
 if(files.size!==Object.keys(model.files).length)throw new Error('Pinned model files missing')
 return files
}
function minimalTar(files){
 const parts=[]
 for(const [name,bytes] of [...files].sort(([a],[b])=>a<b?-1:a>b?1:0)){
  const header=Buffer.alloc(512)
  header.write(name,0,'ascii');header.write('0000644\0',100,'ascii');header.write('0000000\0',108,'ascii');header.write('0000000\0',116,'ascii')
  header.write(bytes.length.toString(8).padStart(11,'0')+'\0',124,'ascii');header.write('00000000000\0',136,'ascii')
  header.fill(32,148,156);header[156]=48;header.write('ustar\0',257,'ascii');header.write('00',263,'ascii')
  const checksum=header.reduce((sum,b)=>sum+b,0);header.write(checksum.toString(8).padStart(6,'0')+'\0 ',148,'ascii')
  parts.push(header,bytes,Buffer.alloc((512-bytes.length%512)%512))
 }
 return Buffer.concat([...parts,Buffer.alloc(1024)])
}
const runtime={}
for(const model of manifest.models){
 const bytes=minimalTar(tarFiles(await archive(model),model)),name=model.role+'.tar'
 verified(bytes,model.distribution,name)
 await writeFile(join(output,name),bytes);runtime[name]={bytes:bytes.length,sha256:sha(bytes)}
}
const packageVersion=JSON.parse(await readFile(join(root,'node_modules/@paddleocr/paddleocr-js/package.json'),'utf8')).version
const ortVersion=JSON.parse(await readFile(join(root,'node_modules/onnxruntime-web/package.json'),'utf8')).version
if(packageVersion!==manifest.sdk.version||ortVersion!==manifest.sdk.embeddedOrt)throw new Error('Paddle SDK/ORT runtime versions differ from pinned worker')
for(const [name,{source,...expected}] of Object.entries(manifest.runtime)){
 const bytes=verified(await readFile(join(root,'node_modules',source)),expected,name)
 await writeFile(join(output,name),bytes);runtime[name]=expected
}
const template=await readFile(join(root,'scripts/verified-paddle-worker.template.js'),'utf8')
await writeFile(join(output,'verified-worker.js'),'const PADDLE_ASSETS='+JSON.stringify(runtime)+';\n'+template)
console.log('Paddle assets verified:',Object.keys(runtime).length)
