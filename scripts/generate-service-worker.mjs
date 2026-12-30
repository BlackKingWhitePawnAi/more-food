/* Build-time only: derive exact scoped resource allowlist from actual distribution. */
import {execFileSync} from 'node:child_process'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const dist = resolve(here, '../dist')
const {version:appVersion}=JSON.parse(await readFile(resolve(here,'../package.json'),'utf8'))
if(!/^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/.test(appVersion))throw new Error('Invalid app release version')
async function files(dir, prefix='') {
  const entries = await readdir(dir,{withFileTypes:true})
  const found=[]
  for(const entry of entries){
    const relative=prefix+entry.name
    if(entry.isDirectory())found.push(...await files(join(dir,entry.name),relative+'/'))
    else if(entry.isFile()&&relative!=='sw.js'&&relative!=='map-vector-source.json')found.push(relative)
  }
  return found.sort()
}
const paths=await files(dist)
const starter='data/unitools-recipes-v2.json',starterLicense='data/unitools-cc-by-sa-4.0.txt',normalizedStarter='data/starter-normalized-v1.json',mapCities='data/map-cities-v1.json'
for(const [path,expected] of [[starter,'393d236a6e1fa70ac069203fe6b8aa4be25a916df2d452085fefe81b70df4b8d'],[starterLicense,'28a9529c7d0bb4dc51f4bf5c116a3d16ef247a052f7591466768ddf563fd1cf5'],[normalizedStarter,'c31e66b4efb26a239cbc19060fd03982e3a8934835844028dc04c8b3d0dfa5fe'],[mapCities,'c380d7cc0caa2e9d0c8311c771881579d2dd764bb651d29fcc7d3657a9b2bedf']]){
  if(createHash('sha256').update(await readFile(join(dist,path))).digest('hex')!==expected)throw new Error('Starter source digest mismatch: '+path)
}
const lazy=paths.filter(p=>p.startsWith('food-vision/')||(p.startsWith('ocr/')&&!p.startsWith('ocr/licenses/'))||p.endsWith('.wasm')||p===starter||p===normalizedStarter||p===mapCities)
const core=paths.filter(p=>!lazy.includes(p))
if(!core.includes('index.html')||!core.includes('manifest.webmanifest')||!core.some(p=>p.startsWith('assets/')&&p.endsWith('.js')))throw new Error('PWA distribution shell missing')
const template=await readFile(join(here,'service-worker.template.js'),'utf8')
const digest=createHash('sha256').update(template).update(appVersion)
const hashes={},optionalHashes={}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
for(const p of paths){
  const bytes=await readFile(join(dist,p));digest.update(p).update(bytes);
  if(core.includes(p))hashes[p]=hash(bytes)
  else optionalHashes[p]=p.endsWith('.gz')?[hash(bytes),hash(gunzipSync(bytes))]:[hash(bytes)]
}
const version=digest.digest('hex').slice(0,24)
let gitCommitSha=''
try{const head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();if((!process.env.GITHUB_SHA||process.env.GITHUB_SHA===head)&&!execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim())gitCommitSha=head}catch{/* unknown source */}
const config={version,appVersion,gitCommitSha:/^[0-9a-f]{40}$/.test(gitCommitSha)?gitCommitSha:null,core:hashes,lazy:optionalHashes}
await writeFile(join(dist,'sw.js'), 'const BUILD = '+JSON.stringify(config)+';\n'+template)
console.log('PWA shell:', core.length, 'resources; optional:', lazy.length, 'app version:', appVersion, 'build:', version)
