import 'fake-indexeddb/auto'
import {describe,expect,it} from 'vitest'
import {MachineDictionaryCache} from './cache'
describe('isolated machine dictionary cache',()=>{
 it('persists cache across opens and clears only one requested locale',async()=>{
  const name='machine-test-'+crypto.randomUUID()
  const key=(locale:string,hash:string)=>JSON.stringify([locale,'model','tokenizer','asset',hash])
  const de=key('de','a'),fr=key('fr','a'),newSource=key('de','b')
  const cache=new MachineDictionaryCache(name)
  await cache.put(de,'translation');await cache.put(fr,'other');await cache.put(newSource,'new')
  await cache.put('invalid','unknown');expect(await cache.get('invalid')).toBeUndefined()
  await cache.put(key('de','large'),'x'.repeat(16001));expect(await cache.get(key('de','large'))).toBeUndefined()
  cache.close()
  const restored=new MachineDictionaryCache(name)
  expect(await restored.get(de)).toBe('translation')
  await restored.clear('de')
  expect(await restored.get(de)).toBeUndefined();expect(await restored.get(newSource)).toBeUndefined();expect(await restored.get(fr)).toBe('other')
  await restored.clear();expect(await restored.get(fr)).toBeUndefined();restored.close()
 })
})
