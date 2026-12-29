/** Synthetic logger-only benchmark; no user data, browser or actual model inference. */
import ts from 'typescript'
import {readFileSync} from 'node:fs'
import {performance} from 'node:perf_hooks'
const source=readFileSync(new URL('../src/infrastructure/diagnostics/journal.ts',import.meta.url),'utf8')
  .replace("import visionManifest from '../vision/manifest.json'",'const visionManifest='+readFileSync(new URL('../src/infrastructure/vision/manifest.json',import.meta.url),'utf8'))
  .replace("import packageInfo from '../../../package.json'",'const packageInfo='+readFileSync(new URL('../package.json',import.meta.url),'utf8'))
const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}})
const {createDiagnosticJournal}=await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'))
const count=500
function sample(mode){
 const rows=new Map(),store={get length(){return rows.size},getItem:key=>rows.get(key)??null,setItem:(key,value)=>rows.set(key,value),removeItem:key=>rows.delete(key),key:i=>[...rows.keys()][i]??null}
 const log=createDiagnosticJournal({storage:()=>store});log.setMode(mode)
 const start=performance.now()
 for(let i=0;i<count;i++){
  log.record('planning','markCooked','success',5,undefined,{context:{transaction:'committed',requiredIngredientsCount:2,missingIngredientsCount:0}})
  log.record('navigation','route','success')
  log.record('scanner','inference','success',100,undefined,{context:{model:'products',processedFrames:20,inferenceMs:5,confidence:.8,confidenceSamples:20}})
 }
 const enqueueMs=performance.now()-start,exportStart=performance.now(),result=log.export()
 return {enqueueMs,exportMs:performance.now()-exportStart,records:result.records.length}
}
for(const mode of ['basic','debug','performance']){
 sample(mode)
 const rows=Array.from({length:5},()=>sample(mode))
 const median=k=>rows.map(r=>r[k]).sort((a,b)=>a-b)[2].toFixed(2)
 console.log(mode,'median enqueue ms:',median('enqueueMs'),'median snapshot+flush ms:',median('exportMs'),'records:',rows[0].records,'/',count*3,'calls')
}
