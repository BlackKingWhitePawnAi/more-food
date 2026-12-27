/** Build-time only: one pinned official archive, never a client CDN. Cache
 * stores individually verified gzip models, not photos or runtime data. */
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createReadStream,createWriteStream } from 'node:fs'
import { copyFile,lstat,mkdir,mkdtemp,readFile,readdir,rm,writeFile,rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { Readable,Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { gzipSync } from 'node:zlib'
import { modelManifestPath,root,readModelManifest,verifyModelFile } from './ocr-model-manifest.mjs'

async function verifyArchive(path,upstream){
  const info=await lstat(path)
  if(!info.isFile()||info.size!==upstream.archiveBytes)throw new Error('Unexpected tessdata_fast archive size')
  const digest=createHash('sha256')
  for await(const chunk of createReadStream(path))digest.update(chunk)
  if(digest.digest('hex')!==upstream.archiveSha256)throw new Error('Unexpected tessdata_fast archive SHA256')
}
async function fetchArchive(path,upstream){
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),300_000)
  let bytes=0
  try{
    const response=await fetch(upstream.archiveUrl,{redirect:'error',credentials:'omit',cache:'no-store',signal:controller.signal})
    if(!response.ok||response.status!==200||!response.body)throw new Error('Official OCR model archive unavailable: '+response.status)
    await pipeline(Readable.fromWeb(response.body),new Transform({
      transform(chunk,_encoding,done){
        bytes+=chunk.length
        done(bytes>upstream.archiveBytes?new Error('OCR model archive exceeds pinned size'):null,chunk)
      }
    }),createWriteStream(path,{flags:'wx'}))
  }finally{clearTimeout(timer);controller.abort()}
}
async function extractArchive(archive,temp,manifest,models){
  // Archive hash is verified first. Extract only named regular model files;
  // do not extract the upstream symlink alias, script packs, submodules or config.
  const prefix='tessdata_fast-'+manifest.upstream.commit
  const entries=models.map(model=>prefix+'/'+model.id+'.traineddata')
  await new Promise((resolve,reject)=>{
    const child=spawn('tar',['-xzf',archive,'-C',temp,...entries],{stdio:['ignore','ignore','inherit']})
    child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error('Could not extract pinned OCR archive: '+code)))
  })
  return join(temp,prefix)
}

export async function prepareFastModels(assets){
  const started=Date.now()
  const manifest=await readModelManifest()
  const models=manifest.models.filter(model=>model.source==='fast')
  const cache=resolve(process.env.MORE_FOOD_OCR_CACHE||join(root,'.cache/ocr-models'),manifest.upstream.commit)
  await mkdir(cache,{recursive:true})
  const name=model=>model.id+'.traineddata.gz'
  // Every invocation re-verifies raw SHA256 + size, even if CI restored cache.
  const invalid=[]
  for(const model of models){
    try{await verifyModelFile(join(cache,name(model)),model)}
    catch{invalid.push(model)}
  }
  if(invalid.length){
    const temp=await mkdtemp(join(tmpdir(),'more-food-ocr-'))
    try{
      const supplied=process.env.MORE_FOOD_OCR_ARCHIVE
      const archive=supplied?resolve(supplied):join(temp,'tessdata-fast.tar.gz')
      if(!supplied){
        console.log('Downloading one official pinned OCR archive ('+Math.round(manifest.upstream.archiveBytes/2**20)+' MiB); subsequent builds reuse verified cache.')
        await fetchArchive(archive,manifest.upstream)
      }
      await verifyArchive(archive,manifest.upstream)
      const extracted=await extractArchive(archive,temp,manifest,invalid)
      for(const model of invalid){
        const path=join(extracted,model.id+'.traineddata')
        const info=await lstat(path)
        if(!info.isFile()||info.size!==model.rawBytes)throw new Error('Unexpected extracted OCR model: '+model.id)
        const raw=await readFile(path)
        if(createHash('sha256').update(raw).digest('hex')!==model.sha256)throw new Error('Unexpected extracted OCR model SHA256: '+model.id)
        const tempFile=join(cache,name(model)+'.'+process.pid+'.tmp')
        try{
          // Node gzip output may vary by zlib/platform. Pin the actual model
          // raw SHA256+size; the final built gzip is also hashed by the PWA.
          await writeFile(tempFile,gzipSync(raw,{level:9}),{flag:'wx'})
          await verifyModelFile(tempFile,model)
          await rm(join(cache,name(model)),{force:true})
          await rename(tempFile,join(cache,name(model)))
        }finally{await rm(tempFile,{force:true})}
      }
    }finally{await rm(temp,{recursive:true,force:true})}
  }
  const destination=join(assets,'lang')
  await mkdir(destination,{recursive:true})
  const expected=new Set(manifest.models.map(name))
  // public/ocr is generated, never remove user files or unrelated assets.
  for(const entry of await readdir(destination,{withFileTypes:true})){
    if(entry.isFile()&&entry.name.endsWith('.traineddata.gz')&&!expected.has(entry.name))await rm(join(destination,entry.name))
  }
  for(const model of models)await copyFile(join(cache,name(model)),join(destination,name(model)))
  await mkdir(join(assets,'licenses'),{recursive:true})
  await copyFile(modelManifestPath,join(assets,'licenses/model-manifest.json'))
  console.log('OCR model cache:',models.length,'verified fast models; regenerated:',invalid.length,'seconds:',((Date.now()-started)/1000).toFixed(1))
  return manifest
}
