/** Optional reproducible synthetic browser smoke. No app build, no publication. */
import {chromium} from '@playwright/test'
import {createServer} from 'node:http'
import {cp,mkdir,mkdtemp,readFile,realpath,rm,symlink,writeFile} from 'node:fs/promises'
import {join,resolve,extname,sep} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
const repo=await realpath(fileURLToPath(new URL('../',import.meta.url)))
if(process.argv.length!==4||process.argv[2]!=='--assets')throw new Error('Usage: node scripts/run-bergamot-experiment.mjs --assets PRIVATE_VERIFIED_DIR')
const assets=await realpath(resolve(process.argv[3]));if(assets===repo||assets.startsWith(repo+sep))throw new Error('Private assets must be outside repository')
const work=await mkdtemp(join(tmpdir(),'mf-bergamot-smoke-'));let server,browser
try{
 const src=join(work,'src/i18n/machine');await mkdir(src,{recursive:true});await cp(join(repo,'src/i18n/machine/bergamot'),join(src,'bergamot'),{recursive:true});await cp(join(repo,'src/i18n/machine/protection.ts'),join(src,'protection.ts'));await symlink(join(repo,'node_modules'),join(work,'node_modules'),'dir')
 await mkdir(join(work,'public/i18n/bergamot'),{recursive:true});await cp(assets,join(work,'public/i18n/bergamot/en-uk'),{recursive:true})
 await writeFile(join(work,'index.html'),'<!doctype html><meta charset=utf-8><script type=module src="/main.ts"></script><p>Private synthetic experiment</p>')
 await writeFile(join(work,'main.ts'),`import {openBergamotUkExperiment,bergamotExperimentIdentity} from './src/i18n/machine/bergamot/client';
import {protectMessage,restoreMessage} from './src/i18n/machine/protection';
let engine,c; const progress=[]; const pack={...bergamotExperimentIdentity,verified:true};
window.proof={progress,start:async()=>{c=new AbortController();let t=performance.now();engine=await openBergamotUkExperiment(c.signal,p=>progress.push(p));return performance.now()-t},translate:async(source)=>{let t=performance.now();let p=protectMessage(source);let result=await engine.translate(p.input,pack,c.signal);return {raw:result,restored:restoreMessage(p,result),ms:performance.now()-t}},close:()=>engine.close(),cancel:async()=>{const promise=engine.translate('Synthetic cancellation example',pack,c.signal);c.abort();try{await promise;return 'unexpected'}catch(e){return e.name}},tamper:async()=>{let cache=await caches.open('more-food:i18n-bergamot-uk:0.4.9:a832a434ce97');await cache.put(new URL('/i18n/bergamot/en-uk/vocab.enuk.spm.gz',location.origin),new Response('bad'))}};`)
 execFileSync(process.execPath,[join(repo,'node_modules/vite/bin/vite.js'),'build'],{cwd:work,stdio:'inherit'})
 const dist=join(work,'dist'),types={'.js':'text/javascript','.html':'text/html','.wasm':'application/wasm','.gz':'application/octet-stream'}
 server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost'),file=resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname));if(!file.startsWith(dist+sep))throw new Error('invalid path');const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)]??'application/octet-stream','Content-Length':bytes.length});res.end(bytes)}catch{res.writeHead(404);res.end()}})
 await new Promise((accept,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',accept)})
 const base='http://127.0.0.1:'+server.address().port+'/'
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
 const context=await browser.newContext(),external=[],requests=[],errors=[]
 await context.route('**/*',route=>{const url=route.request().url();requests.push(url);if(url.startsWith(base))return route.continue();external.push(url);return route.abort()})
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(base);await page.waitForFunction(()=>window.proof!==undefined)
 const out={browser:browser.version(),cold:await page.evaluate(()=>window.proof.start())};out.first=await page.evaluate(()=>window.proof.translate('Energy: 200 kcal'));await page.evaluate(()=>window.proof.close());await context.setOffline(true)
 const before=requests.length;out.offlineWorkerStart=await page.evaluate(()=>window.proof.start());out.offlineTranslation=await page.evaluate(()=>window.proof.translate('Food diary'));out.offlineRequests=requests.length-before;out.cancel=await page.evaluate(()=>window.proof.cancel());await context.setOffline(false)
 await page.evaluate(()=>window.proof.tamper());const prior=requests.length;out.corruptCacheStart=await page.evaluate(()=>window.proof.start());out.recoveryRequests=requests.slice(prior);out.recovered=await page.evaluate(()=>window.proof.translate('Settings'));await page.evaluate(()=>window.proof.close());out.external=external;out.errors=errors
 console.log(JSON.stringify(out,null,2));if(out.first.restored!=='Енергія: 200 kcal'||!out.offlineTranslation.restored||out.offlineRequests!==0||out.cancel!=='AbortError'||out.recoveryRequests.length!==1||!out.recoveryRequests[0].endsWith('/vocab.enuk.spm.gz')||!out.recovered.restored||external.length||errors.length)throw new Error('Private smoke assertion failed')
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(work,{recursive:true,force:true})}
