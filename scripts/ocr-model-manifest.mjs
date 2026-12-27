import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
export const modelManifestPath=join(root,'src/infrastructure/ocr/model-manifest.json')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const sha256=/^[0-9a-f]{64}$/
const safeId=/^[a-z][a-z0-9_]*$/

/** Manifest is a reviewed project file, not data from the network. */
export async function readModelManifest(){
  const data=JSON.parse(await readFile(modelManifestPath,'utf8'))
  const upstream=data.upstream
  if(data.format!==1||!upstream||!(/^[0-9a-f]{40}$/.test(upstream.commit))
    ||upstream.repository!=='https://github.com/tesseract-ocr/tessdata_fast'
    ||upstream.archiveUrl!=='https://codeload.github.com/tesseract-ocr/tessdata_fast/tar.gz/'+upstream.commit
    ||!Number.isSafeInteger(upstream.archiveBytes)||upstream.archiveBytes<=0||upstream.archiveBytes>700*1024*1024
    ||!sha256.test(upstream.archiveSha256)||!Array.isArray(data.models))throw new Error('Invalid OCR source manifest')
  const ids=new Set()
  for(const model of data.models){
    if(!safeId.test(model.id)||ids.has(model.id)||!['npm','fast'].includes(model.source)
      ||!Number.isSafeInteger(model.rawBytes)||model.rawBytes<=0||model.rawBytes>30*1024*1024
      ||!Number.isSafeInteger(model.compressedBytes)||model.compressedBytes<=0||model.compressedBytes>model.rawBytes+65536
      ||!sha256.test(model.sha256)||typeof model.label!=='string'||!model.label.trim()
      ||typeof model.native!=='string'||!model.native.trim()||!Array.isArray(model.locales)||!Array.isArray(model.aliases)
      ||(model.source==='npm'&&(!['rus','eng'].includes(model.id)||!sha256.test(model.gzipSha256))))throw new Error('Invalid OCR model manifest entry: '+model.id)
    ids.add(model.id)
  }
  if(!ids.has('rus')||!ids.has('eng')||data.models.filter(model=>model.source==='npm').length!==2
    ||data.models.reduce((sum,model)=>sum+model.rawBytes,0)>700*1024*1024)throw new Error('Invalid OCR model distribution')
  const version='more-food-ocr-'+hash(data.models.map(model=>model.id+':'+model.sha256+'\n').join('')).slice(0,20)
  if(data.cacheVersion!==version)throw new Error('OCR model cache version mismatch')
  return data
}

export async function verifyModelFile(path,model){
  const info=await lstat(path)
  // Never trust a cache symlink or an unbounded compressed input.
  if(!info.isFile()||info.size<=0||info.size>model.rawBytes+65536)throw new Error('Invalid OCR model file: '+model.id)
  const gzip=await readFile(path)
  if(model.source==='npm'&&hash(gzip)!==model.gzipSha256)throw new Error('Unexpected npm OCR model content: '+model.id)
  const raw=gunzipSync(gzip,{maxOutputLength:model.rawBytes})
  if(raw.length!==model.rawBytes||hash(raw)!==model.sha256)throw new Error('OCR model SHA256 mismatch: '+model.id)
}
export async function assertModelDirectory(directory,manifest){
  const expected=manifest.models.map(model=>model.id+'.traineddata.gz').sort()
  const observed=(await readdir(directory)).sort()
  if(JSON.stringify(expected)!==JSON.stringify(observed))throw new Error('Unexpected OCR model distribution contents')
  for(const model of manifest.models)await verifyModelFile(join(directory,model.id+'.traineddata.gz'),model)
}
