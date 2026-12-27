import { expect, it } from 'vitest'
import { OCR_LANGUAGE_PREFERENCE_KEY, readOcrLanguagePreference, saveOcrLanguagePreference } from './ocrLanguagePreference'

function memory(initial?:string){
  let data=initial
  return {
    getItem:(key:string)=>key===OCR_LANGUAGE_PREFERENCE_KEY?data??null:null,
    setItem:(key:string,value:string)=>{expect(key).toBe(OCR_LANGUAGE_PREFERENCE_KEY);data=value},
  }
}
it('uses one mapped browser language or Russian fallback, never implicit English',()=>{
  expect(readOcrLanguagePreference(memory(),['uk-UA'])).toEqual(['ukr'])
  expect(readOcrLanguagePreference(memory(),['sr-Cyrl'])).toEqual(['srp'])
  expect(readOcrLanguagePreference(memory(),['en-US'])).toEqual(['eng'])
  expect(readOcrLanguagePreference(memory(),['ru-RU'])).toEqual(['rus'])
  expect(readOcrLanguagePreference(memory(),['xx-ZZ'])).toEqual(['rus'])
})
it('strictly validates the version and every explicit language, and persists only IDs',()=>{
  for(const bad of ['invalid','null','{}','{"version":2,"languages":["eng"]}','{"version":1,"languages":["rus","unknown"]}','{"version":1,"languages":["rus","rus"]}','{"version":1,"languages":["rus","eng","ukr"]}']){
    expect(readOcrLanguagePreference(memory(bad),['uk-UA'])).toEqual(['ukr'])
  }
  const storage=memory()
  saveOcrLanguagePreference(['rus','ukr'],storage)
  expect(storage.getItem(OCR_LANGUAGE_PREFERENCE_KEY)).toBe('{"version":1,"languages":["rus","ukr"]}')
  expect(readOcrLanguagePreference(storage,['en-US'])).toEqual(['rus','ukr'])
  saveOcrLanguagePreference(['eng'],storage)
  expect(readOcrLanguagePreference(storage,['ru'])).toEqual(['eng'])
})
it('storage failures never prevent selecting a language for the current recognition',()=>{
  const storage={getItem:()=>{throw Error('blocked')},setItem:()=>{throw Error('quota')}}
  expect(readOcrLanguagePreference(storage,['uk-UA'])).toEqual(['ukr'])
  expect(()=>saveOcrLanguagePreference(['ukr'],storage)).not.toThrow()
})
