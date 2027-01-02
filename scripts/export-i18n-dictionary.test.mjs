import {test} from 'node:test'
import assert from 'node:assert/strict'
import {dictionaryEntries,exportDictionary,serializeDictionary} from './export-i18n-dictionary.mjs'
test('one row per key, distinct locale cells, exact whitespace, lossless plural categories and definition paths',()=>{
 const sources={
  'src/i18n/en.ts':"import {part} from './part.en'; export const en={...part,'common.name':' Name ', 'count':{kind:'plural',one:'{count} item',other:'{count} items'}}",
  'src/i18n/ru.ts':"export const ru={'common.name':' Название ', 'common.unit.g':'г', 'count':{kind:'plural',one:'{count} предмет',few:'{count} предмета',many:'{count} предметов',other:'{count} предметов'}}",
  'src/i18n/part.en.ts':"export const part={'common.unit.g':'g'}"
 }
 const read=path=>sources[path],result=exportDictionary(dictionaryEntries('src/i18n/en.ts',read),dictionaryEntries('src/i18n/ru.ts',read))
 assert.equal(result.count,3)
 assert.deepEqual(result.columns,['key','ru','en','kind','ruSource','enSource'])
 assert.deepEqual(result.rows.find(row=>row[0]==='common.name').slice(0,4),['common.name',' Название ',' Name ','text'])
 assert.equal(result.rows.find(row=>row[0]==='common.unit.g')[5],'src/i18n/part.en.ts')
 const plural=result.rows.find(row=>row[0]==='count')
 assert.deepEqual(JSON.parse(plural[1]),{kind:'plural',one:'{count} предмет',few:'{count} предмета',many:'{count} предметов',other:'{count} предметов'})
 assert.deepEqual(JSON.parse(plural[2]),{kind:'plural',one:'{count} item',other:'{count} items'})
 assert.deepEqual(JSON.parse(serializeDictionary(result)),result)
})
test('rejects duplicate keys including imported spreads, parity drift and malformed plurals',()=>{
 assert.throws(()=>dictionaryEntries('src/i18n/en.ts',()=> "export const en={'x':'one','x':'two'}"),/Duplicate/)
 assert.throws(()=>dictionaryEntries('src/i18n/en.ts',path=>path.endsWith('/en.ts')?"import {part} from './part.en'; export const en={...part,'x':'two'}":"export const part={'x':'one'}"),/Duplicate/)
 assert.throws(()=>dictionaryEntries('src/i18n/en.ts',()=> "export const en={'x':{kind:'plural',one:'one'}}"),/Invalid plural/)
 assert.throws(()=>exportDictionary(new Map([['x',{kind:'text',value:'a',source:'a'}]]),new Map()),/parity/)
})
