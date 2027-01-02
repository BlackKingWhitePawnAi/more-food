/** Trusted-main only live comparison. Never prints cells, IDs, response text or credentials. */
import fs from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

export const SHEET_ID='11BYu2kDF8pOl35nQSkGhFIT6yXZIq8MGZI2Pdk3MSeg'
export const HEADER=['ID контрола','Название / подпись (RU)','Тип','Test ID','Источник (путь)','Ключи i18n']
const RANGE="'Контролы'!A1:F1000"
const MAX_BYTES=2*1024*1024
const normalize=s=>s.replace(/\s+/gu,' ').trim()
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
class SafeError extends Error {}
export function validateConfig(env){
 if(env.GITHUB_REPOSITORY_ID!=='1513643459'||env.GITHUB_REF!=='refs/heads/main'||!['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)||env.GITHUB_WORKFLOW_REF!=='BlackKingWhitePawnAi/more-food/.github/workflows/ux-sheet-readonly.yml@refs/heads/main')throw new SafeError('Untrusted workflow context')
 if(env.UX_SPREADSHEET_ID!==SHEET_ID)throw new SafeError('Spreadsheet configuration missing or wrong')
 if(!/^projects\/[0-9]+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/.test(env.GCP_WIF_PROVIDER??'')||!/^[-a-z0-9]+@[-a-z0-9]+\.iam\.gserviceaccount\.com$/.test(env.GCP_SERVICE_ACCOUNT??''))throw new SafeError('WIF configuration missing or invalid')
}
export function compareRows(values,snapshot){
 if(!Array.isArray(values)||!same(values[0],HEADER))throw new SafeError('Unexpected controls tab schema')
 // The API omits trailing empty rows; reaching the boundary is inconclusive.
 if(values.length>=1000)throw new SafeError('CONTROLS_RANGE_LIMIT: bounded comparison incomplete')
 const expected=new Map(),additions=new Set()
 for(const r of snapshot.controls){if(expected.has(r.id))throw new SafeError('Invalid reviewed snapshot');expected.set(r.id,r)}
 for(const r of snapshot.repositoryAdditions??[]){if(expected.has(r.id))throw new SafeError('Invalid reviewed snapshot');expected.set(r.id,r);additions.add(r.id)}
 const result={matched:0,changed:0,unknown:0,duplicate:0,invalid:0,missing:0,pendingAdditions:0}
 const seen=new Set()
 for(const row of values.slice(1)){
  if(!Array.isArray(row)||row.length>6||row.some(c=>typeof c!=='string')){result.invalid++;continue}
  if(row.every(c=>!c.trim()))continue
  if(row.length<6||!row[0].trim()||!row[1].trim()||!row[2].trim()||!row[3].trim()){result.invalid++;continue}
  const [id,label,kind,anchor,,keyText]=row
  if(seen.has(id)){result.duplicate++;continue}
  seen.add(id)
  const expectedRow=expected.get(id)
  if(!expectedRow){result.unknown++;continue}
  const keys=keyText.trim()==='-'?[]:keyText.split(',').map(s=>s.trim())
  if(expectedRow.kind!==kind||expectedRow.anchor!==anchor||normalize(expectedRow.label)!==normalize(label)||!same(expectedRow.keys,keys))result.changed++
  else result.matched++
 }
 for(const id of expected.keys())if(!seen.has(id)){if(additions.has(id))result.pendingAdditions++;else result.missing++}
 return result
}
export async function fetchControls(id,token,fetcher=fetch){
 if(id!==SHEET_ID||typeof token!=='string'||!token.trim())throw new SafeError('Missing authorized read configuration')
 const url='https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(id)+'/values/'+encodeURIComponent(RANGE)+'?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE'
 let response
 try{response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(20000)})}catch{throw new SafeError('Google read unavailable')}
 if(!response.ok){
  if(response.status===401||response.status===403)throw new SafeError('Google read denied; check WIF and Viewer access')
  if(response.status===429)throw new SafeError('Google read rate limited')
  throw new SafeError('Google read failed')
 }
 let parsed
 try{
  const reader=response.body.getReader(),chunks=[]
  let total=0
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await reader.cancel();throw new SafeError('Bounded response exceeded limit')}chunks.push(value)}
  parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'))
 }catch(e){if(e instanceof SafeError)throw e;throw new SafeError('Invalid Google read response')}
 if(parsed?.majorDimension!=='ROWS'||parsed?.range!=="Контролы!A1:F1000"&&parsed?.range!==RANGE)throw new SafeError('Unexpected Google read range')
 return parsed.values
}
export async function run(env,argv,log=console.log,fetcher=fetch,read=()=>fs.readFile(new URL('../docs/ux/control-labels.sheet.json',import.meta.url),'utf8')){
 try{
  validateConfig(env)
  if(argv.includes('--preflight')){log('Read-only configuration valid (authentication not attempted).');return 0}
  const snapshot=JSON.parse(await read())
  const values=await fetchControls(env.UX_SPREADSHEET_ID,env.SHEETS_ACCESS_TOKEN,fetcher)
  log('Google read authenticated (bounded controls range).')
  const result=compareRows(values,snapshot)
  log('Sheet comparison: '+JSON.stringify(result))
  const drift=Object.entries(result).some(([k,v])=>k!=='matched'&&v>0)
  log(drift?'Drift detected; reviewed synchronization required.':'No drift detected in checked metadata.')
  return drift?1:0
 }catch(e){log(e instanceof SafeError?e.message:'Read-only comparison failed');return 1}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))process.exitCode=await run(process.env,process.argv.slice(2))
