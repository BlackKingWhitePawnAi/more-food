import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {compareRows,fetchControls,run,validateConfig,HEADER,SHEET_ID} from './check-sheet-live.mjs'

const env={GITHUB_REPOSITORY_ID:'1513643459',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_WORKFLOW_REF:'BlackKingWhitePawnAi/more-food/.github/workflows/ux-sheet-readonly.yml@refs/heads/main',UX_SPREADSHEET_ID:SHEET_ID,GCP_WIF_PROVIDER:'projects/123/locations/global/workloadIdentityPools/test/providers/github',GCP_SERVICE_ACCOUNT:'fixture@test.iam.gserviceaccount.com',SHEETS_ACCESS_TOKEN:'fixture-token'}
const reviewed={id:'fixture.control',label:'{n} элемент / {n} элемента',kind:'Button',anchor:'legacy-id',keys:['one','two']}
const newRow={id:'fixture.added',label:'[Описание] Новый',kind:'Input',anchor:'new-id',keys:[]}
const snapshot={controls:[reviewed],repositoryAdditions:[newRow]}
const row=[reviewed.id,reviewed.label,reviewed.kind,reviewed.anchor,'src/example','one, two']
const added=[newRow.id,newRow.label,newRow.kind,newRow.anchor,'src/example','-']
const response=values=>new Response(JSON.stringify({majorDimension:'ROWS',range:"'Контролы'!A1:F1000",values}),{status:200})
test('metadata comparison is whitespace-normalized and order independent; imported and added rows distinguished',()=>{
 assert.deepEqual(compareRows([HEADER,added,[row[0],'  {n} элемент   / {n} элемента ',...row.slice(2)]],snapshot),{matched:2,changed:0,unknown:0,duplicate:0,invalid:0,missing:0,pendingAdditions:0})
 assert.equal(compareRows([HEADER,row],snapshot).pendingAdditions,1)
 assert.equal(compareRows([HEADER,added],snapshot).missing,1)
})
test('changed templates, keys, binding and kind are drift; unknown, malformed and duplicate rows counted without contents',()=>{
 for(const index of [1,2,3,5]){const changed=[...row];changed[index]='PRIVATE_FIXTURE';assert.equal(compareRows([HEADER,changed,added],snapshot).changed,1)}
 const r=compareRows([HEADER,row,row,['private id','private label','Button','private binding','src/example','private key'],[42]],snapshot)
 assert.equal(r.duplicate,1);assert.equal(r.unknown,1);assert.equal(r.invalid,1);assert.doesNotMatch(JSON.stringify(r),/private/i)
 assert.throws(()=>compareRows([['bad header']],snapshot),/schema/)
 assert.throws(()=>compareRows([HEADER,...Array.from({length:999},()=>row)],snapshot),/CONTROLS_RANGE_LIMIT/)
})
test('populated boundary or cap prevents claiming synchronization; diagnostics contain no cells',async()=>{
 const log=[]
 const capped=[HEADER,row,added,...Array.from({length:996},()=>[]),['PRIVATE_FIXTURE']]
 assert.equal(capped.length,1000)
 assert.equal(await run(env,[],v=>log.push(v),async()=>response(capped),()=>JSON.stringify(snapshot)),1)
 assert.match(log.join(' '),/authenticated.*CONTROLS_RANGE_LIMIT/)
 assert.doesNotMatch(log.join(' '),/PRIVATE_FIXTURE|No drift/)
 assert.throws(()=>compareRows([...capped,[]],snapshot),/CONTROLS_RANGE_LIMIT/)
})
test('preflight rejects any other repo, refs, event, workflow or spreadsheet; no network before validation',async()=>{
 for(const key of ['GITHUB_REPOSITORY_ID','GITHUB_REF','GITHUB_EVENT_NAME','GITHUB_WORKFLOW_REF','UX_SPREADSHEET_ID','GCP_WIF_PROVIDER','GCP_SERVICE_ACCOUNT'])assert.throws(()=>validateConfig({...env,[key]:'bad'}))
 let calls=0
 const log=[]
 assert.equal(await run({...env,UX_SPREADSHEET_ID:'PRIVATE_FIXTURE'},[],v=>log.push(v),async()=>{calls++;return response([])}),1)
 assert.equal(calls,0);assert.doesNotMatch(log.join(' '),/PRIVATE_FIXTURE/)
 assert.equal(await run(env,['--preflight'],()=>{},async()=>{calls++;return response([])}),0);assert.equal(calls,0)
})
test('one bounded HTTPS GET only, bearer not in URL, redirect forbidden, no retries or raw denial logs',async()=>{
 let calls=0
 const fetcher=async(url,options)=>{
  calls++;assert.equal(new URL(url).origin,'https://sheets.googleapis.com')
  assert.match(decodeURIComponent(url),/\/values\/'Контролы'!A1:F1000\?/)
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error')
  assert.equal(options.headers.Authorization,'Bearer fixture-token');assert.doesNotMatch(url,/fixture-token/)
  return response([HEADER,row,added])
 }
 const logs=[]
 assert.equal(await run(env,[],v=>logs.push(v),fetcher,()=>JSON.stringify(snapshot)),0)
 assert.equal(calls,1);assert.match(logs.join(' '),/authenticated/);assert.doesNotMatch(logs.join(' '),/fixture-token|fixture.control/)
 for(const status of [401,403,429,500]){
  const logs=[];let calls=0
  assert.equal(await run(env,[],v=>logs.push(v),async()=>{calls++;return new Response('PRIVATE_FIXTURE',{status})},()=>JSON.stringify(snapshot)),1)
  assert.equal(calls,1);assert.doesNotMatch(logs.join(' '),/PRIVATE_FIXTURE|authenticated/)
 }
})
test('drift fails distinctly from successful read; invalid response, redirected request and limits fail closed',async()=>{
 const logs=[]
 assert.equal(await run(env,[],v=>logs.push(v),async()=>response([HEADER,row]),()=>JSON.stringify(snapshot)),1)
 assert.match(logs.join(' '),/authenticated.*pendingAdditions":1.*Drift/)
 assert.doesNotMatch(logs.join(' '),/fixture\.added/)
 await assert.rejects(fetchControls(SHEET_ID,'token',async()=>new Response('x'.repeat(2*1024*1024+1))),/limit/)
 await assert.rejects(fetchControls(SHEET_ID,'token',async()=>new Response(JSON.stringify({majorDimension:'ROWS',range:'Другой!A1:F1000',values:[]}))),/range/)
 await assert.rejects(fetchControls(SHEET_ID,'token',async()=>{throw Error('PRIVATE_FIXTURE')}),/Google read unavailable/)
})
test('workflow isolates trusted schedule and dispatch, pinned actions and read-only scope',async()=>{
 const yaml=await fs.readFile(new URL('../.github/workflows/ux-sheet-readonly.yml',import.meta.url),'utf8')
 assert.match(yaml,/^on:\n  workflow_dispatch:\n  schedule:\n/m)
 assert.doesNotMatch(yaml,/pull_request|secrets\.|contents: write|credentials_json|upload-artifact|push:/)
 assert.match(yaml,/permissions: \{\}/)
 assert.match(yaml,/github\.repository_id == '1513643459' && github\.ref == 'refs\/heads\/main'/)
 assert.match(yaml,/contents: read\n      id-token: write/)
 assert.match(yaml,/access_token_scopes: https:\/\/www\.googleapis\.com\/auth\/spreadsheets\.readonly/)
 assert.match(yaml,/create_credentials_file: false\n          export_environment_variables: false/)
 assert.match(yaml,/SHEETS_ACCESS_TOKEN: \$\{\{ steps\.auth\.outputs\.access_token \}\}/)
 assert.equal([...yaml.matchAll(/uses: [^@\n]+@([a-f0-9]{40})(?: |\n)/g)].length,3)
})
