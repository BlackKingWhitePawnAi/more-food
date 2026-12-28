/** MF1 transport. Hashes detect corruption, never authenticate a sender. */
export const SHARE_LIMITS = { symbol: 1200, parts: 32, jsonBytes: 128 * 1024 } as const
export type ShareCodec = 'G' | 'J'
export class ShareError extends Error { override name = 'ShareError' }
const fail = (message: string): never => { throw new ShareError(message) }
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
export const isTransferId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
const bodyLimit = SHARE_LIMITS.symbol * SHARE_LIMITS.parts
function encode64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
function decode64(text: string): Uint8Array<ArrayBuffer> {
  if (!text || text.length > bodyLimit || !/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) fail('Некорректный код передачи.')
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const result = Uint8Array.from(binary, c => c.charCodeAt(0))
  if (encode64(result) !== text) fail('Неканонический код передачи.')
  return result
}
async function boundedRead(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > limit) {
        await reader.cancel()
        fail('Данные слишком большие для QR.')
      }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  const result = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}
const byteStream = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]).stream()
async function hash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
}
export interface TransferEnvelope { schemaVersion: 1; transferId: string }
export async function encodeTransfer<T extends TransferEnvelope>(input: unknown, validate: (value: unknown) => T): Promise<string[]> {
  const envelope = validate(input)
  const raw = encoder.encode(JSON.stringify(envelope))
  if (raw.byteLength > SHARE_LIMITS.jsonBytes) fail('Данные слишком большие для QR.')
  let bytes = raw, codec: ShareCodec = 'J'
  if (typeof CompressionStream !== 'undefined') {
    // Gzip overhead may make small messages larger than plain UTF-8.
    const compressed = await boundedRead(byteStream(raw).pipeThrough(new CompressionStream('gzip')), SHARE_LIMITS.jsonBytes + 1024)
    if (compressed.byteLength < raw.byteLength) { bytes = compressed; codec = 'G' }
  }
  const body = encode64(bytes), single = 'MF1:' + codec + ':' + body
  if (single.length <= SHARE_LIMITS.symbol) return [single]
  const digest = await hash(bytes)
  const prefix = 'MF1:P:' + envelope.transferId + ':' + codec + ':'
  const chunkSize = SHARE_LIMITS.symbol - (prefix.length + 2 + 1 + 2 + 1 + digest.length + 1)
  const total = Math.ceil(body.length / chunkSize)
  if (total > SHARE_LIMITS.parts) fail('Данные слишком большие для QR.')
  return Array.from({ length: total }, (_, i) => prefix + (i + 1) + ':' + total + ':' + digest + ':' + body.slice(i * chunkSize, (i + 1) * chunkSize))
}
async function decodeTransfer<T extends TransferEnvelope>(codec: ShareCodec, bytes: Uint8Array<ArrayBuffer>, validate: (value: unknown) => T): Promise<T> {
  let raw = bytes
  if (codec === 'G') {
    if (typeof DecompressionStream === 'undefined') fail('Этот браузер не поддерживает распаковку QR.')
    try { raw = await boundedRead(byteStream(bytes).pipeThrough(new DecompressionStream('gzip')), SHARE_LIMITS.jsonBytes) }
    catch (error) { if (error instanceof ShareError) throw error; fail('Невозможно распаковать QR.') }
  }
  if (raw.byteLength > SHARE_LIMITS.jsonBytes) fail('Данные слишком большие для QR.')
  let parsed: unknown
  try { parsed = JSON.parse(decoder.decode(raw)) } catch { fail('Некорректный JSON передачи.') }
  return validate(parsed)
}
export type ShareReadResult<T> = { status: 'partial'; received: number; total: number } | { status: 'complete'; envelope: T }
interface Manifest { transferId: string; codec: ShareCodec; total: number; digest: string }
/** One serial scan session. The capture caller must await accept before reading
 * another frame. No database writes; local import idempotency is separate. */
export class ShareAssembler<T extends TransferEnvelope> {
  private manifest: Manifest | undefined
  private chunks = new Map<number, string>()
  private busy = false
  constructor(private readonly validate: (value: unknown) => T) {}
  reset(): void {
    if (this.busy) fail('Подождите завершения обработки QR.')
    this.manifest = undefined; this.chunks.clear()
  }
  async accept(text: string): Promise<ShareReadResult<T>> {
    if (this.busy) fail('Подождите завершения обработки QR.')
    this.busy = true
    try { return await this.read(text) } finally { this.busy = false }
  }
  private async read(text: string): Promise<ShareReadResult<T>> {
    if (text.length > SHARE_LIMITS.symbol || !text.startsWith('MF1:')) fail('Неподдерживаемый QR MoreFood.')
    const fields = text.split(':')
    const [, mode] = fields
    if ((mode === 'J' || mode === 'G') && fields.length === 3) {
      if (this.manifest) fail('Сначала завершите текущую передачу.')
      return { status: 'complete', envelope: await decodeTransfer(mode, decode64(fields[2]!), this.validate) }
    }
    if (mode !== 'P' || fields.length !== 8) fail('Некорректный формат QR.')
    const [, , transferId, codec, indexText, totalText, digest, chunk] = fields
    if (!isTransferId(transferId) || (codec !== 'J' && codec !== 'G') || !/^[1-9][0-9]?$/.test(indexText!) || !/^[1-9][0-9]?$/.test(totalText!) || !/^[0-9a-f]{64}$/.test(digest!) || !/^[A-Za-z0-9_-]+$/.test(chunk!)) fail('Некорректная часть QR.')
    const index = Number(indexText), total = Number(totalText)
    if (total < 2 || total > SHARE_LIMITS.parts || index > total) fail('Некорректный номер части QR.')
    const manifest: Manifest = { transferId: transferId!, codec: codec as ShareCodec, total, digest: digest! }
    if (this.manifest && JSON.stringify(this.manifest) !== JSON.stringify(manifest)) fail('Часть другой передачи или несовместимый манифест.')
    const previous = this.chunks.get(index)
    if (previous !== undefined && previous !== chunk) fail('Конфликт частей QR.')
    this.manifest = manifest
    this.chunks.set(index, chunk!)
    if (this.chunks.size !== total) return { status: 'partial', received: this.chunks.size, total }
    const bytes = decode64(Array.from({ length: total }, (_, i) => this.chunks.get(i + 1)!).join(''))
    if (await hash(bytes) !== digest) fail('Контрольная сумма QR не совпадает.')
    const envelope = await decodeTransfer(manifest.codec, bytes, this.validate)
    if (envelope.transferId !== transferId) fail('Идентификатор QR не совпадает.')
    return { status: 'complete', envelope }
  }
}
