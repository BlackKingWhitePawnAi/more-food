/* Build-time only: derive exact scoped resource allowlist from actual distribution. */
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const here = dirname(fileURLToPath(import.meta.url))
const dist = resolve(here, '../dist')
async function files(dir, prefix='') {
  const entries = await readdir(dir,{withFileTypes:true})
  const found=[]
  for(const entry of entries){
    const relative=prefix+entry.name
    if(entry.isDirectory())found.push(...await files(join(dir,entry.name),relative+'/'))
    else if(entry.isFile()&&relative!=='sw.js')found.push(relative)
  }
  return found.sort()
}
const paths=await files(dist)
const lazy=paths.filter(p=>(p.startsWith('ocr/')&&!p.startsWith('ocr/licenses/'))||p.endsWith('.wasm'))
const core=paths.filter(p=>!lazy.includes(p))
if(!core.includes('index.html')||!core.includes('manifest.webmanifest')||!core.some(p=>p.startsWith('assets/')&&p.endsWith('.js')))throw new Error('PWA distribution shell missing')
const template=await readFile(join(here,'service-worker.template.js'),'utf8')
const digest=createHash('sha256').update(template)
const hashes={},optionalHashes={}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
for(const p of paths){
  const bytes=await readFile(join(dist,p));digest.update(p).update(bytes);
  if(core.includes(p))hashes[p]=hash(bytes)
  else optionalHashes[p]=p.endsWith('.gz')?[hash(bytes),hash(gunzipSync(bytes))]:[hash(bytes)]
}
const version=digest.digest('hex').slice(0,24)
const config={version,core:hashes,lazy:optionalHashes}
await writeFile(join(dist,'sw.js'), 'const BUILD = '+JSON.stringify(config)+';\n'+template)
console.log('PWA shell:', core.length, 'resources; optional:', lazy.length, 'build:', version)
