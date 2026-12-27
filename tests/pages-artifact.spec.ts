import { expect, test } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { get, type IncomingHttpHeaders } from 'node:http'

// Playwright and fetch decompress Content-Encoding automatically. Read the
// actual response body from Node HTTP instead (particularly traineddata.gz).
function readRaw(url: string): Promise<{ status: number | undefined; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { 'Accept-Encoding': 'identity' } }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(Buffer.from(chunk)))
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }))
      response.on('error', reject)
    })
    req.on('error', reject)
    req.setTimeout(15_000, () => req.destroy(new Error('Static artifact response timed out: ' + url)))
  })
}

/** Requests the exact production artifacts, not Vite's dev transform or an SPA
 * fallback. This complements the OCR and scanner's real subpath UI scenarios. */
test('Pages subpath serves exact build assets including local decoder and OCR models', async ({ page, baseURL }) => {
  const nested = new URL(baseURL!)
  nested.port = String(Number(nested.port) + 1)
  nested.pathname = '/more-food/'
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.url())
  })
  await page.goto(nested.href)
  await expect(page.getByRole('heading', { name: 'Рацион', exact: true })).toBeVisible()
  expect(errors).toEqual([])

  const root = resolve('dist')
  const fileNames = await readdir(resolve(root, 'assets'))
  const readerFiles = fileNames.filter(name => /^zxing_reader-.*\.wasm$/.test(name))
  expect(readerFiles).toHaveLength(1)
  const coreFiles = (await readdir(resolve(root, 'ocr/core')))
    .filter(name => /^tesseract-core-.*\.wasm\.js$/.test(name))
  expect(coreFiles).toHaveLength(3)
  const files = [
    'index.html',
    'THIRD_PARTY_LICENSES.md',
    'licenses/zxing-wasm/README.md',
    'ocr/licenses/OCR-NOTICES.md',
    'ocr/worker.min.js',
    'ocr/verified-worker.js',
    'ocr/licenses/model-manifest.json',
    'ocr/lang/ukr.traineddata.gz',
    'ocr/lang/kaz.traineddata.gz',
    'ocr/lang/rus.traineddata.gz',
    'ocr/lang/eng.traineddata.gz',
    ...fileNames.map(name => `assets/${name}`),
    ...coreFiles.map(name => `ocr/core/${name}`),
  ]
  const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex')
  for (const file of files) {
    const url = new URL(file, nested).href
    const response = await readRaw(url)
    expect(response.status, file).toBe(200)
    const served = response.body
    const expected = await readFile(resolve(root, file))
    expect(hash(served), file).toBe(hash(expected))
    if (file.endsWith('.wasm')) {
      expect(response.headers['content-type']).toContain('application/wasm')
      expect(served.subarray(0, 4)).toEqual(Buffer.from([0, 97, 115, 109]))
    }
    if (file.endsWith('.traineddata.gz')) {
      expect(served.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]))
    }
  }
})
