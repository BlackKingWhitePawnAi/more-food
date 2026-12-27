import {describe,expect,it} from 'vitest'
import manifest from './model-manifest.json'
import {defaultOcrLanguage,isOcrLanguage,OCR_LANGUAGES,validateOcrLanguages} from './languages'

describe('OCR language allowlist and local preference',()=>{
  it('matches every actual pinned model exactly once, including Cyrillic choices and no duplicate symlink',()=>{
    expect(OCR_LANGUAGES.map(x=>x.id).sort()).toEqual(manifest.models.map(x=>x.id).sort())
    expect(OCR_LANGUAGES).toHaveLength(123)
    for(const id of ['rus','eng','ukr','bel','bul','kaz','kir','tat','srp','aze_cyrl','uzb_cyrl','tgk'])expect(isOcrLanguage(id)).toBe(true)
    expect(isOcrLanguage('frk')).toBe(false)
    expect(OCR_LANGUAGES.find(x=>x.id==='deu_latf')?.aliases).toContain('frk')
    expect(OCR_LANGUAGES.every(x=>x.label&&x.native&&x.bytes>0)).toBe(true)
  })
  it.each([
    ['ru-RU','rus'],['en-GB','eng'],['uk-UA','ukr'],['be-BY','bel'],['kk-KZ','kaz'],
    ['ky-KG','kir'],['tt-RU','tat'],['sr-Cyrl-RS','srp'],['sr-Latn-RS','srp_latn'],
    ['az-Cyrl-AZ','aze_cyrl'],['az-AZ','aze'],['uz-Cyrl-UZ','uzb_cyrl'],['uz-UZ','uzb'],
    ['zh-TW','chi_tra'],['zh-CN','chi_sim'],['zh-Hant-HK','chi_tra'],['he-IL','heb'],['nb-NO','nor'],
  ])('maps %s to %s',(locale,id)=>expect(defaultOcrLanguage([locale])).toBe(id))
  it('falls back to next known preference or Russian, never guesses another unsupported model',()=>{
    expect(defaultOcrLanguage(['az-Arab','uk-UA'])).toBe('ukr')
    expect(defaultOcrLanguage(['xx-YY','en-US'])).toBe('eng')
    expect(defaultOcrLanguage(['not a locale','xx-YY'])).toBe('rus')
    expect(defaultOcrLanguage([])).toBe('rus')
  })
  it('retains exact explicit selections, rejects duplicate/unsafe/empty/too-many models',()=>{
    expect(validateOcrLanguages(['ukr'])).toEqual(['ukr'])
    expect(validateOcrLanguages(['kaz','rus'])).toEqual(['kaz','rus'])
    for(const input of [[],['ukr','ukr'],['eng','rus','ukr'],['../eng'],['https://example.test/model'],['rus+eng'],['osd'],['frk'],null])
      expect(validateOcrLanguages(input)).toBeUndefined()
  })
})
