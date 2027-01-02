import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import {dictionaries} from './translate'
import type {MessageValue} from './types'
type Row=[string,string,string,'text'|'plural',string,string]
describe('public dictionary Sheet export',()=>{
 it('matches every actual runtime key and exact locale value, including all plural forms',()=>{
  const file=JSON.parse(readFileSync(new URL('../../docs/ux/i18n-dictionary.sheet.json',import.meta.url),'utf8')) as {columns:string[];count:number;rows:Row[]}
  expect(file.columns).toEqual(['key','ru','en','kind','ruSource','enSource'])
  const keys=file.rows.map(row=>row[0])
  expect(new Set(keys).size).toBe(file.count)
  expect(keys).toEqual(Object.keys(dictionaries.en).sort())
  expect(keys).toEqual(Object.keys(dictionaries.ru).sort())
  for(const [key,ru,en,kind,ruSource,enSource] of file.rows){
   const actual={ru:(dictionaries.ru as Record<string,MessageValue>)[key],en:(dictionaries.en as Record<string,MessageValue>)[key]}
   expect(kind==='text'?ru:JSON.parse(ru)).toEqual(actual.ru)
   expect(kind==='text'?en:JSON.parse(en)).toEqual(actual.en)
   expect(ruSource).toMatch(/^src\/i18n\//)
   expect(enSource).toMatch(/^src\/i18n\//)
  }
 })
})
