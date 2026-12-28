import { describe, expect, it } from 'vitest'
import { encodeTransfer, ShareAssembler, SHARE_LIMITS } from './codec'
import { validateShareEnvelope, type ShareEnvelopeV1 } from './schema'

const fixture = (): ShareEnvelopeV1 => ({
  schemaVersion: 1, transferId: 'd2fb92b8-7aab-4b6c-8d21-8e01ce332afa', createdAt: '2026-12-28T00:00:00.000Z', kind: 'recipe',
  payload: {
    ingredients: [{ ref: 'i1', name: 'Йогурт', aliases: [], baseUnit: 'g', source: 'manual' }],
    products: [{ ref: 'p1', ingredientRef: 'i1', name: 'Йогурт 🍓', gtin14: '04006381333931', packageQty: 150000, packageUnit: 'g', purchaseMode: 'packaged', source: 'manual', nutrition: { basis: 'per100g', kcal: 70, proteinG: null, fatG: 1, carbsG: 0 } }],
    recipe: { title: 'Завтрак', servings: 2, instructions: 'Смешать 🍓', items: [{ ingredientRef: 'i1', productRef: 'p1', inputAmount: '1/2', inputUnit: 'package', normalizedQty: { unit: 'g', milli: 75000 }, conversionFactors: {}, packageBasis: { productRef: 'p1', quantity: { unit: 'g', milli: 150000 } } }] },
  },
})
const assembler = () => new ShareAssembler(validateShareEnvelope)
describe('MF1 protocol', () => {
  it('round trips exact Cyrillic UTF-8, emoji, canonical leading-zero GTIN, unknown nutrient, pinned fraction', async () => {
    const value = fixture(), frames = await encodeTransfer(value, validateShareEnvelope)
    expect(frames).toHaveLength(1)
    expect(await assembler().accept(frames[0]!)).toEqual({ status: 'complete', envelope: value })
  })
  it('assembles out of order, repeats no-op, prevents mixed manifest and conflicting part, rejects corrupt digest', async () => {
    const value = fixture()
    if (value.kind !== 'recipe') throw Error()
    value.payload.recipe.instructions = Array.from({ length: 400 }, () => crypto.randomUUID()).join(' ')
    const frames = await encodeTransfer(value, validateShareEnvelope)
    expect(frames.length).toBeGreaterThan(2)
    expect(frames.every(frame => frame.length <= SHARE_LIMITS.symbol)).toBe(true)
    const reader = assembler(), last = frames.at(-1)!
    expect(await reader.accept(last)).toEqual({ status: 'partial', received: 1, total: frames.length })
    expect(await reader.accept(last)).toEqual({ status: 'partial', received: 1, total: frames.length })
    await expect(reader.accept(last.slice(0, -1) + (last.endsWith('A') ? 'B' : 'A'))).rejects.toThrow(/Конфликт/)
    await expect(reader.accept(frames[0]!.replace(value.transferId, '22fb92b8-7aab-4b6c-8d21-8e01ce332afa'))).rejects.toThrow(/другой/)
    for (const frame of frames.slice(1, -1).reverse()) expect((await reader.accept(frame)).status).toBe('partial')
    expect(await reader.accept(frames[0]!)).toEqual({ status: 'complete', envelope: value })
    const corrupt = assembler()
    for (const frame of frames.slice(1)) await corrupt.accept(frame)
    const first = frames[0]!, broken = first.slice(0, -1) + (first.endsWith('A') ? 'B' : 'A')
    await expect(corrupt.accept(broken)).rejects.toThrow(/сумма/)
  })
  it('rejects malformed version, unsupported codec, malformed base64 and unknown schema fields', async () => {
    const value = fixture()
    expect(() => validateShareEnvelope({ ...value, profile: {} })).toThrow()
    expect(() => validateShareEnvelope({ ...value, schemaVersion: 2 })).toThrow()
    for (const frame of ['MF2:J:AAAA', 'MF1:X:AAAA', 'MF1:J:@@', 'MF1:J:Zh', 'MF1:J:AA==']) await expect(assembler().accept(frame)).rejects.toThrow()
    if (value.kind !== 'recipe') throw Error()
    value.payload.recipe.items[0]!.normalizedQty.milli = 76000
    expect(() => validateShareEnvelope(value)).toThrow(/нормализованное/)
  })
  it('rejects compressed bomb by streamed decompressed size', async () => {
    const bytes = new Uint8Array(SHARE_LIMITS.jsonBytes * 2)
    const compressed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
    const body = btoa(String.fromCharCode(...compressed)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    await expect(assembler().accept('MF1:G:' + body)).rejects.toThrow(/большие/)
  })
  it('validates physical package amount, dates, excludes price and foreign IDs', () => {
    const recipe = fixture()
    const value: ShareEnvelopeV1 = { schemaVersion: 1, transferId: recipe.transferId, createdAt: recipe.createdAt, kind: 'product_stock', payload: { ingredients: recipe.payload.ingredients, products: recipe.payload.products, productRef: 'p1', lots: [{ units: 2, quantity: 300000, purchasedOn: '2026-12-28', expiresOn: '2027-01-01' }] } }
    expect(validateShareEnvelope(value)).toEqual(value)
    expect(() => validateShareEnvelope({ ...value, payload: { ...value.payload, lots: [{ ...value.payload.lots[0], price: 20 }] } })).toThrow()
    value.payload.lots[0]!.quantity = 290000
    expect(() => validateShareEnvelope(value)).toThrow(/фасовка/)
  })
})

describe('additional DTO boundaries', () => {
  it('preserves frozen partial/unknown nutrition, separate cooked dates and servings', async () => {
    const f = fixture()
    const known = { known: 50, knownItems: 1, missingItems: 0, status: 'complete' as const, estimated: true }
    const unknown = { known: 0, knownItems: 0, missingItems: 1, status: 'unknown' as const, estimated: false }
    const snapshot = { title: 'Завтрак', servings: 2, perServing: { kcal: known, proteinG: unknown, fatG: known, carbsG: known }, items: [{ ingredientRef: 'i1', productRef: 'p1', normalizedQty: 75000, normalizedUnit: 'g' as const }] }
    const cooked: ShareEnvelopeV1 = { schemaVersion: 1, transferId: f.transferId, createdAt: f.createdAt, kind: 'cooked_batch', payload: { ingredients: f.payload.ingredients, products: f.payload.products, lots: [{ portions: 1, cookedDate: '2026-12-27', expiresOn: '2026-12-29', snapshot }, { portions: 2, cookedDate: '2026-12-28', snapshot }] } }
    const frames = await encodeTransfer(cooked, validateShareEnvelope), reader = assembler()
    let result
    for (const frame of frames) result = await reader.accept(frame)
    expect(result).toEqual({ status: 'complete', envelope: cooked })
    cooked.payload.lots[0]!.portions = 1.5
    expect(() => validateShareEnvelope(cooked)).toThrow()
  })
  it('rejects unrelated catalogue rows and duplicate product identity', () => {
    const f = fixture()
    f.payload.ingredients.push({ ref: 'i2', name: 'Чужой запас', source: 'manual', aliases: [], baseUnit: 'g' })
    expect(() => validateShareEnvelope(f)).toThrow(/лишние/)
    f.payload.ingredients.pop()
    f.payload.products.push({ ...f.payload.products[0]!, ref: 'p2' })
    expect(() => validateShareEnvelope(f)).toThrow(/GTIN/)
  })
  it('supports uncompressed canonical UTF-8 and reset of incomplete sessions', async () => {
    const f = fixture()
    const body = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(f)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    expect(await assembler().accept('MF1:J:' + body)).toEqual({ status: 'complete', envelope: f })
    if (f.kind !== 'recipe') throw Error()
    f.payload.recipe.instructions = Array.from({ length: 300 }, () => crypto.randomUUID()).join(' ')
    const frames = await encodeTransfer(f, validateShareEnvelope), reader = assembler()
    await reader.accept(frames[0]!)
    await expect(reader.accept('MF1:J:' + body)).rejects.toThrow(/завершите/)
    reader.reset()
    expect((await reader.accept('MF1:J:' + body)).status).toBe('complete')
  })
})
it('rejects cooked portions beyond native fixed-point storage and unsupported cooked yield',()=>{
 const f=fixture(),zero={known:0,status:'unknown' as const,estimated:false,knownItems:0,missingItems:1}
 const snapshot={title:'Тест',servings:1,items:[{ingredientRef:'i1',productRef:'p1',normalizedQty:75000,normalizedUnit:'g' as const}],perServing:{kcal:zero,proteinG:zero,fatG:zero,carbsG:zero}}
 const payload={ingredients:f.payload.ingredients,products:f.payload.products,lots:[{portions:Number.MAX_SAFE_INTEGER,cookedDate:'2026-12-28',snapshot}]}
 const value={schemaVersion:1,transferId:f.transferId,createdAt:f.createdAt,kind:'cooked_batch',payload}
 expect(()=>validateShareEnvelope(value)).toThrow(/порций/)
 payload.lots[0]!.portions=1
 expect(()=>validateShareEnvelope({...value,payload:{...payload,lots:[{...payload.lots[0],snapshot:{...snapshot,cookedYield:{milli:1000,unit:'g'}}}]}})).toThrow(/снимок/)
})
