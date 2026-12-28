/** Verify reviewed notice bytes, original embedded sources and distributed
 * optional runtime. No network requests or mutation. */
import {createHash} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const expectedFileNames=[
 'PADDLE-NOTICES.md','PP-OCRv5_mobile_det-model-card.txt','clipper-Boost-Software-License.txt','clipper-source-notice.txt',
 'cyrillic_PP-OCRv5_mobile_rec-model-card.txt','emscripten-1.39.20-LICENSE.txt','emscripten-1.39.20-musl-COPYRIGHT.txt',
 'js-yaml-LICENSE.txt','jsbn-LICENSE.txt','llvm10-compiler-rt-LICENSE.txt','llvm10-libcxx-LICENSE.txt','llvm10-libcxxabi-LICENSE.txt',
 'onnxruntime-LICENSE.txt','onnxruntime-ThirdPartyNotices.txt','onnxruntime-deps.txt','opencv-LICENSE.txt',
 'opencv-build-information.txt','opencv-flatbuffers-LICENSE.txt','opencv-openjpeg-LICENSE.txt','opencv-protobuf-LICENSE.txt',
 'opencv-quirc-LICENSE.txt','opencv-softfloat-fdlibm-notice.txt','opencv-zlib-LICENSE.txt','paddle-sdk-LICENSE.txt','techstark-opencv-js-LICENSE.txt',
]
const embedded={
 'js-yaml/dist/js-yaml.mjs':'efbc45850bf15f0c8ee3434983f512be656002d7507dc292c7ade4449b5d57fa',
 'clipper-lib/clipper.js':'a650c6946682edc1a64016f6553eeb5c32ce45eb7ca0ad5d8221961af011d97c',
 '@techstark/opencv-js/dist/opencv.js':'19b46167b59efbef9cc3836264b0b657110833e4b1df84282004b8b3141c048d',
 'onnxruntime-web/dist/ort.bundle.min.mjs':'647b039fd94e4fd5fc686ec30f637fdf99e164a512a98a84905e12bb54511d86',
}
const sdkRoot='@paddleocr/paddleocr-js'
const workerPath=sdkRoot+'/dist/assets/worker-entry-C9UNuyOJ.js'
const exactAssets={
 'sdk-worker.js':{source:workerPath,bytes:11341486,sha256:'477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52'},
 'ort-wasm-simd-threaded.jsep.mjs':{source:'onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs',bytes:46595,sha256:'9a99acd12acc495184c9ea4d458ac9424f8180aacfbc7b8371ed64f9351e4a81'},
 'ort-wasm-simd-threaded.jsep.wasm':{source:'onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm',bytes:25014754,sha256:'2e0a3d0e3f6b7c13ecfaba38c13691fd19c9ed470e72f9d7d8416ca59ab6dbcd'},
}
const exactModels={
 det:{bytes:4829696,sha256:'a42ca8ed8491af29ba7828d05c0415c365e92e64173370754d79fdf88c7f883f',archiveSha256:'781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30'},
 rec:{bytes:8058368,sha256:'13616ee81ed3de0ebcf169283b9a812bee2a1f1300159276d41a48f2f0e7576d',archiveSha256:'3f5657de92e90edeb63483424aadcf19caee571b45d35af75a163a2ca576a260'},
}
function assert(condition,message){if(!condition)throw new Error('Paddle distribution: '+message)}
async function pinned(path,{bytes,sha256}){
 const data=await readFile(path)
 assert(data.length===bytes&&digest(data)===sha256,'hash/size mismatch '+path)
 return data
}
export async function assertPaddleNotices({noticesOnly=false}={}){
 const pub=join(root,'public/licenses/paddle'),dest=join(root,'dist/licenses/paddle')
 const sourceManifest=await readFile(join(pub,'notice-manifest.json'))
 const manifest=JSON.parse(sourceManifest)
 assert(manifest.schemaVersion===1&&Array.isArray(manifest.files),'invalid notice manifest')
 const names=manifest.files.map(file=>file.name)
 assert(names.length===expectedFileNames.length&&new Set(names).size===names.length&&expectedFileNames.every(name=>names.includes(name)),'incomplete notice inventory')
 const inventory=[...names,'notice-manifest.json'].sort()
 assert(JSON.stringify((await readdir(pub)).sort())===JSON.stringify(inventory),'unexpected notice source file')
 if(!noticesOnly){
  assert(JSON.stringify((await readdir(dest)).sort())===JSON.stringify(inventory),'unexpected notice distribution file')
  assert(sourceManifest.equals(await readFile(join(dest,'notice-manifest.json'))),'notice manifest mismatch')
 }
 const index=(await readFile(join(root,noticesOnly?'public/licenses/index.html':'dist/licenses/index.html'))).toString()
 for(const name of inventory)assert(index.includes('href="paddle/'+name+'"'),'missing Settings license link '+name)
 for(const file of manifest.files){
  assert(typeof file.source==='string'&&file.source.length>0&&Number.isSafeInteger(file.bytes)&&file.bytes>0&&/^[a-f0-9]{64}$/.test(file.sha256),'invalid notice entry '+file.name)
  const original=await pinned(join(pub,file.name),file)
  if(!noticesOnly)assert(original.equals(await pinned(join(dest,file.name),file)),'notice mismatch '+file.name)
 }
 if(noticesOnly)return
 const packageLock=JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'))
 assert(packageLock.packages['node_modules/'+sdkRoot]?.version==='0.4.2'&&packageLock.packages['node_modules/'+sdkRoot].integrity==='sha512-vpwSaFVKcpTaRaNXIXL7R76lyvGjqQ8K17d7L/gsugQZYkNfwMR+yesAkLwzZtXmQVdMhVGtQmqBAQNkjvQ3EQ==','SDK package lock mismatch')
 assert(packageLock.packages['node_modules/onnxruntime-web']?.version==='1.24.3','ORT package lock mismatch')
 const mapBytes=await readFile(join(root,'node_modules',workerPath+'.map'))
 assert(digest(mapBytes)==='9a04c3cb01c1558983a9ff03cd5ebc3bd3a81e271b2b394c388e097610a62d33','SDK worker map mismatch')
 const map=JSON.parse(mapBytes),seen=new Set()
 for(const [i,source] of map.sources.entries()){
  const name=source.split('/node_modules/').at(-1)
  if(!Object.hasOwn(embedded,name))continue
  const content=Buffer.from(map.sourcesContent[i])
  assert(!seen.has(name)&&digest(content)===embedded[name],'embedded source mismatch '+name)
  seen.add(name)
  if(!name.startsWith('js-yaml/'))assert(content.equals(await readFile(join(root,'node_modules',name))),'installed source differs '+name)
  else assert(content.toString().includes('js-yaml 4.1.1'),'embedded js-yaml version mismatch')
 }
 assert(seen.size===Object.keys(embedded).length,'embedded source inventory incomplete')
 const techstarkNotice=await readFile(join(root,'node_modules/@techstark/opencv-js/LICENSE'))
 assert(techstarkNotice.equals(await readFile(join(pub,'techstark-opencv-js-LICENSE.txt'))),'OpenCV JS license mismatch')
 const clipper=await readFile(join(root,'node_modules/clipper-lib/clipper.js'),'utf8')
 assert(clipper.split('\n').slice(0,65).join('\n')+'\n'===await readFile(join(pub,'clipper-source-notice.txt'),'utf8'),'Clipper source header mismatch')
 const runtimeManifest=JSON.parse(await readFile(join(root,'src/infrastructure/ocr/paddle-manifest.json'),'utf8'))
 assert(runtimeManifest.sdk.version==='0.4.2'&&runtimeManifest.sdk.embeddedOrt==='1.24.3','runtime manifest version mismatch')
 const runtime=join(root,'dist/ocr/paddle')
 assert(Object.keys(runtimeManifest.runtime).length===Object.keys(exactAssets).length,'unexpected runtime asset')
 for(const [name,expected] of Object.entries(exactAssets)){
  const actual=runtimeManifest.runtime[name]
  assert(actual?.source===expected.source&&actual.bytes===expected.bytes&&actual.sha256===expected.sha256,'runtime manifest mismatch '+name)
  assert((await pinned(join(root,'node_modules',expected.source),expected)).equals(await pinned(join(runtime,name),expected)),'runtime distribution mismatch '+name)
 }
 assert(runtimeManifest.models.length===2,'unexpected model inventory')
 const roles=new Set(),workerAssets={}
 for(const model of runtimeManifest.models){
  const expected=exactModels[model.role]
  assert(expected&&!roles.has(model.role)&&model.archiveSha256===expected.archiveSha256&&model.distribution.bytes===expected.bytes&&model.distribution.sha256===expected.sha256&&model.license==='Apache-2.0','model manifest mismatch')
  roles.add(model.role)
  await pinned(join(runtime,model.role+'.tar'),expected)
  workerAssets[model.role+'.tar']={bytes:model.distribution.bytes,sha256:model.distribution.sha256}
 }
 for(const [name,{source,...expected}] of Object.entries(runtimeManifest.runtime)){void source;workerAssets[name]=expected}
 const template=await readFile(join(root,'scripts/verified-paddle-worker.template.js'),'utf8')
 assert((await readFile(join(runtime,'verified-worker.js'),'utf8'))==='const PADDLE_ASSETS='+JSON.stringify(workerAssets)+';\n'+template,'verifier differs from exact manifest/template')
 assert(JSON.stringify((await readdir(runtime)).sort())===JSON.stringify([...Object.keys(exactAssets),'det.tar','rec.tar','verified-worker.js'].sort()),'unexpected Paddle distribution resources')
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 await assertPaddleNotices({noticesOnly:process.argv.includes('--notices-only')})
 console.log('Paddle notices'+(process.argv.includes('--notices-only')?' (source only)':' and exact runtime')+' verified.')
}
