import { describe, expect, it } from 'vitest'
import { detectedGTIN, expandUpce, manualGTIN, parseGS1GTIN, parseGS1Product, uniqueDetectedGTIN } from './gtin'

const code = '04006381333931'
const separator = '\u001d'
describe('retail barcode normalization', () => {
  it('normalizes EAN-13, EAN-8, UPC-A and GTIN-14 preserving leading zeroes', () => {
    expect(manualGTIN('4006381333931')).toBe(code)
    expect(detectedGTIN({ format: 'EAN8', text: '96385074' })).toBe('00000096385074')
    expect(detectedGTIN({ format: 'UPCA', text: '036000291452' })).toBe('00036000291452')
    expect(manualGTIN(code)).toBe(code)
  })
  it('expands UPC-E before check digit validation', () => {
    expect(expandUpce('04252614')).toBe('042100005264')
    expect(manualGTIN('04252614', 'upce')).toBe('00042100005264')
    expect(detectedGTIN({ format: 'UPCE', text: '04252614' })).toBe('00042100005264')
    expect(detectedGTIN({ format: 'UPCE', text: '0042100005264' })).toBe('00042100005264')
    expect(() => manualGTIN('04252615', 'upce')).toThrow('контрольный')
  })
  it('rejects invalid check digits and ordinary QR payloads', () => {
    expect(() => manualGTIN('4006381333932')).toThrow('контрольный')
    expect(() => detectedGTIN({ format: 'QRCode', text: `01${code}` })).toThrow()
    expect(() => detectedGTIN({ format: 'DataMatrix', text: `01${code}` })).toThrow()
    expect(() => detectedGTIN({ format: 'DataMatrix', text: `]d201${code}`, symbologyIdentifier: ']d1' })).toThrow()
    expect(() => detectedGTIN({ format: 'DataMatrix', text: `${separator}01${code}`, symbologyIdentifier: ']d1' })).toThrow()
    expect(() => manualGTIN(`https://example.com/${code}`)).toThrow()
  })
})
describe('GS1 element strings', () => {
  it('uses explicit AI 01 and does not return the serial or trailing marking', () => {
    expect(detectedGTIN({ format: 'DataMatrix', text: `01${code}21SERIAL${separator}91SECRET`, symbologyIdentifier: ']d2' })).toBe(code)
    expect(manualGTIN(`]d201${code}21SERIAL`)).toBe(code)
    expect(manualGTIN(`(01)${code}(21)SERIAL(91)TAIL`)).toBe(code)
    expect(manualGTIN(`${separator}01${code}`)).toBe(code)
  })
  it('parses preceding fixed-length fields and separator-delimited variable fields', () => {
    expect(parseGS1GTIN(`1727093001${code}`)).toBe(code)
    expect(parseGS1GTIN(`10BATCH${separator}01${code}21SERIAL`)).toBe(code)
    expect(() => parseGS1GTIN(`10BATCH01${code}`)).toThrow()
    expect(() => parseGS1GTIN(`(17)bad(01)${code}`)).toThrow()
    expect(parseGS1GTIN(`(17)271010(01)${code}`)).toBe(code)
    expect(() => parseGS1GTIN(`not-an-ai01${code}`)).toThrow()
    expect(() => parseGS1GTIN(`0104006381333932`)).toThrow()
  })
  it('deduplicates repeated valid results and refuses multiple different products', () => {
    const entry = { format: 'EAN13', text: '4006381333931' }
    expect(uniqueDetectedGTIN([entry, entry, { format: 'QRCode', text: 'anything' }])).toBe(code)
    expect(uniqueDetectedGTIN([{ ...entry, isValid: false }])).toBeUndefined()
    expect(() => uniqueDetectedGTIN([entry, { format: 'UPCA', text: '036000291452' }])).toThrow('несколько')
  })
  it('extracts the explicit serial for GS1 formats and validates the entire element string', () => {
    expect(parseGS1Product(`]d201${code}21SERIAL${separator}91TAIL`)).toEqual({gtin:code,serial:'SERIAL'})
    expect(parseGS1Product(`(01)${code}(21)SERIAL(91)TAIL`)).toEqual({gtin:code,serial:'SERIAL'})
    expect(parseGS1Product(`01${code}`)).toEqual({gtin:code})
    expect(() => parseGS1Product(`01${code}21`)).toThrow('GTIN')
    expect(() => parseGS1Product(`(01)${code}(01)${code}`)).toThrow('GTIN')
  })
})
