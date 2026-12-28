/** Build-only copy of the already-pinned ORT runtime. No food weights or data. */
import {createHash} from 'node:crypto'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const manifest=JSON.parse(await readFile(join(root,'src/infrastructure/vision/manifest.json'),'utf8'))
const pkg=join(root,'node_modules/onnxruntime-web')
if(JSON.parse(await readFile(join(pkg,'package.json'),'utf8')).version!=='1.24.3')throw Error('Food Vision ORT version mismatch')
const dest=join(root,'public/food-vision')
await mkdir(dest,{recursive:true})
for(const [name,pin] of [['model.onnx',manifest.model],['products.onnx',manifest.products]]){const model=await readFile(join(dest,name));if(model.length!==pin.bytes||createHash('sha256').update(model).digest('hex')!==pin.sha256)throw Error('Food Vision model integrity mismatch: '+name)}
for(const [name,pinned] of Object.entries(manifest.runtime)){
  const data=await readFile(join(pkg,'dist',name))
  if(data.length!==pinned.bytes||createHash('sha256').update(data).digest('hex')!==pinned.sha256)throw Error('Food Vision integrity mismatch: '+name)
  await writeFile(join(dest,name),data)
}
const source=await readFile(join(root,'scripts/verified-vision-worker.template.js'),'utf8')
const worker='const VISION_MANIFEST='+JSON.stringify({model:manifest.model,products:manifest.products,runtime:manifest.runtime})+';\n'+source
if(manifest.worker.bytes!==Buffer.byteLength(worker)||manifest.worker.sha256!==createHash('sha256').update(worker).digest('hex'))throw Error('Food Vision worker integrity mismatch')
await writeFile(join(dest,'worker.js'),worker)
console.log('Food Vision experimental model and runtime verified.')
