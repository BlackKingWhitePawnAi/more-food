import { readModelManifest, assertModelDirectory } from './ocr-model-manifest.mjs'
import { assertPaddleNotices } from './assert-paddle-notices.mjs'
/** Post-build distribution invariant; no downloads or writes outside dist. */
import { copyFile, readFile, readdir, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const native = [
  'compiler-rt-LICENSE.txt', 'emscripten-LICENSE.txt', 'giflib-COPYING.txt', 'leptonica-LICENSE.txt',
  'libcxx-LICENSE.txt', 'libcxxabi-LICENSE.txt', 'libjpeg-README.txt', 'libpng-LICENSE.txt',
  'libtiff-LICENSE.txt', 'libwebp-COPYING.txt', 'libwebp-PATENTS.txt', 'musl-COPYRIGHT.txt',
  'openlibm-LICENSE.md', 'tesseract-LICENSE.txt', 'zlib-LICENSE.txt',
]
const notices = [...native, 'native-sha256.txt', 'native-sources.tsv', 'OCR-NATIVE-NOTICES.md', 'naptha-tessdata-LICENSE', 'tessdata-best-LICENSE', 'tessdata-fast-LICENSE']
const zxing = [
  'README.md', 'compiler-rt.txt', 'emscripten.txt', 'libcxx.txt', 'libcxxabi.txt', 'libzueci-BSD-3-Clause.txt',
  'libzueci-utf8-hoehrmann.txt', 'musl.txt', 'stb.txt', 'wrapper-MIT.txt', 'wrapper-cpp-Apache-2.0.txt',
  'zint-backend-BSD-3-Clause.txt', 'zint-license-scope.txt', 'zxing-cpp-Apache-2.0.txt',
]
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
async function nonempty(path) {
  const info = await stat(path)
  if (!info.isFile() || info.size === 0) throw new Error('Missing or empty distribution file: ' + path)
  return readFile(path)
}
async function same(source, destination) {
  if (!((await nonempty(join(root, source))).equals(await nonempty(join(dist, destination))))) {
    throw new Error('Distribution contents changed: ' + destination)
  }
}
for (const name of ['LICENSE', 'USDA-SEED.md']) {
  await copyFile(join(root, name), join(dist, name))
  await same(name, name)
}
await nonempty(join(dist, 'THIRD_PARTY_LICENSES.md'))
await same('public/licenses/index.html', 'licenses/index.html')
await same('public/licenses/en.html', 'licenses/en.html')
const materialIcons=['NOTICE.md','Apache-2.0.txt','settings-outlined-24px.svg']
for(const name of materialIcons) await same('public/licenses/material-icons/'+name,'licenses/material-icons/'+name)
for(const [name,expected] of Object.entries({
  'Apache-2.0.txt':'58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd',
  'settings-outlined-24px.svg':'814b7a6eea050c073d4a8d7b1f72512b0bd4f71b33beb584c8063fb0bfa78d41',
})) if(digest(await nonempty(join(dist,'licenses','material-icons',name)))!==expected)throw new Error('Material Icons pinned source/license mismatch: '+name)
await same('node_modules/ol/LICENSE.md','licenses/openlayers/LICENSE.md')
await same('node_modules/zod/LICENSE','licenses/zod/LICENSE.txt')
await same('OCR-NOTICES.md', 'ocr/licenses/OCR-NOTICES.md')
for (const name of notices) await same('third-party/ocr/' + name, 'ocr/licenses/' + name)
for (const name of zxing) await same('public/licenses/zxing-wasm/' + name, 'licenses/zxing-wasm/' + name)

const manifest = (await nonempty(join(dist, 'ocr/licenses/native-sha256.txt'))).toString().trim().split(/\r?\n/)
const verified = new Set()
for (const line of manifest) {
  const match = /^([a-f0-9]{64})\s+([^/\\]+)$/.exec(line)
  if (!match || !native.includes(match[2]) || verified.has(match[2])) throw new Error('Invalid native notice manifest line: ' + line)
  const [, expected, name] = match
  if (digest(await nonempty(join(dist, 'ocr/licenses', name))) !== expected) throw new Error('Native notice hash mismatch: ' + name)
  verified.add(name)
}
if (verified.size !== native.length) throw new Error('Native notice manifest is incomplete.')

const ocrFiles = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'licenses/worker.min.js.LICENSE.txt'],
  ['tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'licenses/tesseract.min.js.LICENSE.txt'],
  ['tesseract.js/LICENSE.md', 'licenses/tesseract-js-LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'licenses/tesseract-core-LICENSE'],
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map(kind => [
    'tesseract.js-core/tesseract-core-' + kind + '.wasm.js', 'core/tesseract-core-' + kind + '.wasm.js',
  ]),
  ['@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz', 'lang/rus.traineddata.gz'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
]
for (const [source, target] of ocrFiles) await same('node_modules/' + source, 'ocr/' + target)
for (const [name, expected] of Object.entries({
  'rus.traineddata.gz': 'f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a',
  'eng.traineddata.gz': '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91',
})) {
  if (digest(await nonempty(join(dist, 'ocr/lang', name))) !== expected) throw new Error('OCR model hash mismatch: ' + name)
}
const modelManifest=await readModelManifest()
await assertModelDirectory(join(dist,'ocr/lang'),modelManifest)
await same('src/infrastructure/ocr/model-manifest.json','ocr/licenses/model-manifest.json')
const modelConfig={version:modelManifest.cacheVersion,models:Object.fromEntries(modelManifest.models.map(model=>[model.id,{rawBytes:model.rawBytes,sha256:model.sha256}]))}
const modelTemplate=(await nonempty(join(root,'scripts/verified-ocr-worker.template.js'))).toString()
const expectedWorker='const OCR_MODELS = '+JSON.stringify(modelConfig)+';\n'+modelTemplate
if((await nonempty(join(dist,'ocr/verified-worker.js'))).toString()!==expectedWorker)throw new Error('OCR verification worker differs from pinned manifest')
const readers = (await readdir(join(dist, 'assets'))).filter(name => /^zxing_reader-.*\.wasm$/.test(name))
if (readers.length !== 1 || digest(await nonempty(join(dist, 'assets', readers[0]))) !== '98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1') {
  throw new Error('ZXing reader asset missing or hash mismatch.')
}
const writers = (await readdir(join(dist,'assets'))).filter(name=>/^zxing_writer-.*\.wasm$/.test(name))
if(writers.length!==1||digest(await nonempty(join(dist,'assets',writers[0])))!=='360244f0ae18bbdb285f89f76e93ae4cc9c1983c1accec73e2b2bbea59a4486c')throw new Error('ZXing writer asset missing or hash mismatch.')
const index = (await nonempty(join(dist, 'licenses/index.html'))).toString()
const englishIndex=(await nonempty(join(dist,'licenses/en.html'))).toString()
const hrefs=html=>[...html.matchAll(/href="([^"]+)"/g)].map(([,href])=>href)
if(JSON.stringify(hrefs(index))!==JSON.stringify(hrefs(englishIndex)))throw new Error('Localized license index links differ from original')
const jpeg = 'This software is based in part on the work of the Independent JPEG Group.'
if (!index.includes(jpeg) || !englishIndex.includes(jpeg) || !(await nonempty(join(dist, 'ocr/licenses/OCR-NOTICES.md'))).toString().includes(jpeg)) {
  throw new Error('Required Independent JPEG Group attribution is missing.')
}
const destinations = new Set()
for (const [, href] of index.matchAll(/href="([^"]+)"/g)) {
  const path = resolve(dist, 'licenses', href)
  const rel = relative(dist, path)
  if (rel.startsWith('..')) throw new Error('License index link outside distribution: ' + href)
  if (!rel) { await nonempty(join(dist, 'index.html')); continue }
  await nonempty(path)
  destinations.add(rel.replaceAll('\\', '/'))
}
const chartNotices = [
  ['echarts/LICENSE','echarts-LICENSE.txt'],['echarts/NOTICE','echarts-NOTICE.txt'],
  ['zrender/LICENSE','zrender-LICENSE.txt'],['tslib/LICENSE.txt','tslib-LICENSE.txt'],
  ['tslib/CopyrightNotice.txt','tslib-CopyrightNotice.txt'],
]
for(const [source,name] of chartNotices){
  await same('node_modules/'+source,'licenses/echarts/'+name)
  await same('public/licenses/echarts/'+name,'licenses/echarts/'+name)
}
const requiredLinks = [...materialIcons.map(name=>'licenses/material-icons/'+name),'licenses/openlayers/LICENSE.md','licenses/zod/LICENSE.txt','LICENSE', 'USDA-SEED.md', 'THIRD_PARTY_LICENSES.md',
  ...notices.map(name => 'ocr/licenses/' + name),
  ...ocrFiles.filter(([, target]) => target.startsWith('licenses/')).map(([,target]) => 'ocr/' + target),
  'ocr/licenses/OCR-NOTICES.md', 'ocr/licenses/model-manifest.json', ...zxing.map(name => 'licenses/zxing-wasm/' + name),...chartNotices.map(([,name])=>'licenses/echarts/'+name)]
for (const link of requiredLinks) if (!destinations.has(link)) throw new Error('License index omits ' + link)
await assertPaddleNotices()
const visionManifest=JSON.parse((await nonempty(join(root,'src/infrastructure/vision/manifest.json'))).toString())
for(const [name,expected] of Object.entries({...visionManifest.runtime,'worker.js':visionManifest.worker,'model.onnx':visionManifest.model,'products.onnx':visionManifest.products})){
  const bytes=await nonempty(join(dist,'food-vision',name))
  if(bytes.length!==expected.bytes||digest(bytes)!==expected.sha256)throw new Error('Food Vision distribution integrity mismatch: '+name)
}
for(const name of ['NOTICE.md','Apache-2.0.txt']){
  const path='licenses/food-vision/'+name
  await same('public/'+path,path)
  if(!destinations.has(path))throw new Error('Food Vision license link missing: '+path)
}
console.log('Distribution notices, native hashes, model/worker, Paddle and ZXing assets verified.')
