/** Build-time only: pinned OCR resources. Never downloads photos or client data. */
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prepareFastModels } from './prepare-ocr-languages.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const assets = join(root, 'public/ocr')
const files = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'licenses/worker.min.js.LICENSE.txt'],
  ['tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'licenses/tesseract.min.js.LICENSE.txt'],
  ['tesseract.js/LICENSE.md', 'licenses/tesseract-js-LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'licenses/tesseract-core-LICENSE'],
  // Only LSTM assets required by our LSTM_ONLY configuration. Include SIMD and fallback.
  ...['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map(kind => [
    `tesseract.js-core/tesseract-core-${kind}.wasm.js`, `core/tesseract-core-${kind}.wasm.js`,
  ]),
  ['@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz', 'lang/rus.traineddata.gz'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
]
const hashes = {
  'lang/rus.traineddata.gz':'f51f5edc992249ff9b70a227b22f242dfa47b2b1bbc7ae0ea74908640c101f6a',
  'lang/eng.traineddata.gz':'45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91',
}
for (const [source, target] of files) {
  const path = join(assets, target)
  await mkdir(dirname(path), { recursive: true })
  const sourcePath = join(root, 'node_modules', source)
  if (hashes[target] && createHash('sha256').update(await readFile(sourcePath)).digest('hex') !== hashes[target]) {
    throw new Error('Unexpected OCR model content: ' + target)
  }
  await copyFile(sourcePath, path)
}

// Source-pinned license texts (including models and native libraries) are tracked.
const notices = join(root, 'third-party/ocr')
for (const name of await readdir(notices)) {
  const relative = join('licenses', name)
  await copyFile(join(notices, name), join(assets, relative))
}
await copyFile(join(root, 'OCR-NOTICES.md'), join(assets, 'licenses', 'OCR-NOTICES.md'))

const manifest=await prepareFastModels(assets)
const template=await readFile(join(root,'scripts/verified-ocr-worker.template.js'),'utf8')
const workerConfig={version:manifest.cacheVersion,models:Object.fromEntries(manifest.models.map(model=>[model.id,{rawBytes:model.rawBytes,sha256:model.sha256}]))}
await writeFile(join(assets,'verified-worker.js'),'const OCR_MODELS = '+JSON.stringify(workerConfig)+';\n'+template)
