/** Research only. Run with existing exact node_modules, never npm install.
 * No runtime or model binaries are added to production dist. */
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {readFile,writeFile} from 'node:fs/promises'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {EXPECTED,OUTPUT_SHAPE,graphBytes} from './graph.mjs'

const local=dirname(fileURLToPath(import.meta.url))
const deps=resolve(process.env.MORE_FOOD_SPIKE_NODE_MODULES??'node_modules')
const require=createRequire(join(deps,'../package.json'))
const {chromium,devices}=require('@playwright/test')
const ortDir=join(deps,'onnxruntime-web')
assert.equal(JSON.parse(await readFile(join(ortDir,'package.json'),'utf8')).version,'1.24.3')
const hashes={
 'ort.wasm.min.mjs':'d5a6d7bc8ee587648fb3742dde8c0094d17cbd3822a68bbec8ddfcd4f2adb88e',
 'ort-wasm-simd-threaded.mjs':'5687566b1bc1c8cf628d76c2ddb16b2a3b81a7997273d4666564880495088e57',
 'ort-wasm-simd-threaded.wasm':'be0e129949062ad50290ef94683fac8be5bb6156f709e030b7a5f1661a2f6c17',
}
const hash=data=>createHash('sha256').update(data).digest('hex')
const files=new Map()
for(const name of ['index.html','graph.mjs','harness.mjs','runtime-worker.mjs'])files.set('/'+name,await readFile(join(local,name)))
for(const [name,expected] of Object.entries(hashes)){
 const data=await readFile(join(ortDir,'dist',name));assert.equal(hash(data),expected)
 files.set('/'+name,data)
}
files.set('/',files.get('/index.html'))
const server=createServer((req,res)=>{
 const body=files.get(req.url)
 if(req.method!=='GET'||!body){res.writeHead(404);res.end();return}
 res.writeHead(200,{'content-type':req.url.endsWith('.wasm')?'application/wasm':req.url.endsWith('.mjs')?'text/javascript':'text/html','cache-control':'no-store'})
 res.end(body)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
const report={runtime:'onnxruntime-web 1.24.3 WASM single thread',syntheticGraph:{bytes:graphBytes().length,sha256:hash(graphBytes()),expected:EXPECTED},browser:browser.version(),profiles:[]}
const percentile=(data,p)=>[...data].sort((a,b)=>a-b)[Math.ceil(data.length*p)-1]
async function ready(page){await page.goto(origin);await page.waitForFunction(()=>!!window.harness)}
try{
 for(const [name,device] of [['desktop',devices['Desktop Chrome']],['mobile-emulation',devices['Pixel 7']]]){
  const context=await browser.newContext({...device,serviceWorkers:'block'})
  const outbound=[],requests=[]
  context.on('request',r=>{requests.push({url:r.url(),type:r.resourceType()});if(!r.url().startsWith(origin+'/'))outbound.push(r.url())})
  await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
  const page=await context.newPage();await ready(page)
  const wallStart=Date.now(),init=await page.evaluate(()=>window.harness.request('init'))
  assert.equal(init.version,'1.24.3');assert.equal(init.threads,1)
  const wallInitMs=Date.now()-wallStart
  const timings=await page.evaluate(async({expected,dims})=>{
   const values=[]
   // Five warmup calls; measure thirty subsequent calls, all exact output.
   for(let i=0;i<35;i++){
    const result=await window.harness.request('run')
    if(JSON.stringify(result.dims)!==JSON.stringify(dims)||result.values.some((v,j)=>Math.abs(v-expected[j])>1e-5))throw Error('incorrect graph output')
    if(i>=5)values.push(result.ms)
   }
   const first=window.harness.request('run')
   let secondRejected=false;try{await window.harness.request('run')}catch(e){secondRejected=String(e).includes('busy')}
   await first
   if(!secondRejected)throw Error('concurrent request accepted')
   await window.harness.request('dispose');window.harness.terminate()
   return {values,secondRejected,jsHeapBytes:performance.memory?.usedJSHeapSize??null}
  },{expected:EXPECTED,dims:OUTPUT_SHAPE})
  // Corrupt runtime bytes without SW: cannot reach successful inference.
  const wasm='**/ort-wasm-simd-threaded.wasm',corruptTypes=[]
  await context.route(wasm,route=>{corruptTypes.push(route.request().resourceType());return route.fulfill({status:200,contentType:'application/wasm',body:Buffer.from([0,97,115,109,1,0,0,0])})})
  const rejected=await page.evaluate(async()=>{try{await window.harness.request('init');return false}catch{return true}finally{window.harness.terminate()}})
  assert(rejected);assert(corruptTypes.length>0&&corruptTypes.every(x=>x==='fetch'))
  await context.unroute(wasm)
  // Actual termination while model runtime request is delayed.
  let release,seen;const gate=new Promise(r=>release=r),started=new Promise(r=>seen=r)
  await context.route(wasm,async route=>{seen();await gate;await route.abort().catch(()=>{})})
  const task=page.evaluate(async()=>{try{await window.harness.request('init');return false}catch(e){return String(e).includes('cancelled')}})
  await started;await page.evaluate(()=>window.harness.terminate());assert(await task);release()
  await context.unroute(wasm)
  assert.equal(page.workers().length,0)
  assert.deepEqual(outbound,[])
  report.profiles.push({name,initMs:init.initMs,wallInitMs,warmIterations:timings.values.length,warmP50Ms:percentile(timings.values,.5),warmP95Ms:percentile(timings.values,.95),warmAllMs:timings.values,jsHeapBytes:timings.jsHeapBytes,jsHeapCaveat:'main-page JS heap only; not worker/WASM peak',singleInFlight:timings.secondRejected,tamperedWasmRejected:rejected,tamperedRequestTypes:corruptTypes,workerTerminated:true,externalRequests:outbound,requests:requests.map(r=>({path:new URL(r.url).pathname,type:r.type}))})
  await context.close()
 }
 console.log(JSON.stringify(report,null,2))
 if(process.env.MORE_FOOD_SPIKE_REPORT)await writeFile(process.env.MORE_FOOD_SPIKE_REPORT,JSON.stringify(report,null,2)+'\n')
}finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
