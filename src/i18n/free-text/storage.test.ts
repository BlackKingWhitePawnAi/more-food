import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import {describe,expect,it,vi} from 'vitest'
import {OriginalTextStorage,type OriginalTextRef} from './storage'

const recipe={kind:'recipe',id:'starter-recipe:apple-cake',field:'title'} as const
const product={kind:'product',id:'product-1',field:'composition'} as const
const ingredient={kind:'ingredient',id:'ingredient-1',field:'name'} as const

describe('durable original text language annotations',()=>{
 it('stores only a stable field key, exact UTF-8 digest and explicit canonical language',async()=>{
  const name='original-text-test-'+crypto.randomUUID()
  const store=new OriginalTextStorage(name)
  const french='É 🍏'
  try{
   expect(await store.read(recipe,french)).toBeUndefined()
   expect(await store.set(recipe,french,'fr-ca')).toBe(true)
   expect(await store.read(recipe,french)).toBe('fr-CA')
   expect(await store.read(recipe,'E\u0301 🍏')).toBeUndefined()
   expect(await store.read(recipe,french+' ')).toBeUndefined()
   expect(await store.read({...recipe,field:'instructions'},french)).toBeUndefined()
   // Inspect sidecar directly, without reading any application/domain database.
   const inspector=await new Dexie(name).open()
   try{
    const rows=await inspector.table('annotations').toArray()
    const bytes=new TextEncoder().encode(french)
    const expected=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')
    expect(rows).toEqual([{key:JSON.stringify(['recipe',recipe.id,'title']),sourceHash:expected,locale:'fr-CA'}])
    expect(JSON.stringify(rows)).not.toContain(french)
   }finally{inspector.close()}
   store.close()
   const reopening=new OriginalTextStorage(name)
   try{expect(await reopening.read(recipe,french)).toBe('fr-CA')}finally{reopening.close()}
  }finally{store.close();await Dexie.delete(name)}
 })
 it('handles source replacement and stale removal without annotating edited text',async()=>{
  const name='original-text-edit-'+crypto.randomUUID(),store=new OriginalTextStorage(name)
  try{
   await store.set(recipe,'Old source','en')
   expect(await store.read(recipe,'New source')).toBeUndefined()
   await store.set(recipe,'New source','uk')
   expect(await store.set(recipe,'Old source',undefined)).toBe(true)
   expect(await store.read(recipe,'New source')).toBe('uk')
   expect(await store.read(recipe,'Old source')).toBeUndefined()
   expect(await store.set(recipe,'New source',undefined)).toBe(true)
   expect(await store.read(recipe,'New source')).toBeUndefined()
   await store.set(product,'Milk','en')
   await store.set(ingredient,'Молоко','ru')
   expect(await store.clear(product)).toBe(true)
   expect(await store.read(product,'Milk')).toBeUndefined()
   expect(await store.read(ingredient,'Молоко')).toBe('ru')
   expect(await store.clearAll()).toBe(true)
   expect(await store.read(ingredient,'Молоко')).toBeUndefined()
  }finally{store.close();await Dexie.delete(name)}
 })
 it('rejects malformed refs, unknown/invalid language, oversize or ill-formed source',async()=>{
  const name='original-text-invalid-'+crypto.randomUUID(),store=new OriginalTextStorage(name)
  try{
   for(const locale of ['','en_US','und','und-Latn','mul','zxx','../../ru'])
    expect(await store.set(recipe,'Source',locale)).toBe(false)
   for(const text of ['', ' ', 'x'.repeat(100001),'\ud800','\ud801','\udc00'])
    expect(await store.set(recipe,text,'ru')).toBe(false)
   for(const ref of [{...recipe,field:'quantity'},{...recipe,kind:'private'},{...recipe,id:'free text'},{...recipe,id:'x'.repeat(257)}])
    expect(await store.set(ref as OriginalTextRef,'Source','en')).toBe(false)
   expect(await store.read(recipe,'Source')).toBeUndefined()
  }finally{store.close();await Dexie.delete(name)}
 })
 it('bounds rows atomically without silently dropping durable metadata, serializes local writes',async()=>{
  const name='original-text-capacity-'+crypto.randomUUID()
  const one=new OriginalTextStorage(name,2),two=new OriginalTextStorage(name,2)
  try{
   expect(await Promise.all([one.set(recipe,'First','en'),one.set(recipe,'Second','ru')])).toEqual([true,true])
   expect(await one.read(recipe,'Second')).toBe('ru')
   const attempts=await Promise.all([one.set(product,'Milk','en'),two.set(ingredient,'Молоко','ru')])
   expect(attempts.filter(Boolean)).toHaveLength(1)
   expect(await one.read(recipe,'Second')).toBe('ru')
   expect(await one.set(recipe,'Third','fr')).toBe(true)
   expect(await one.read(recipe,'Third')).toBe('fr')
   expect(await one.clear(recipe)).toBe(true)
   expect(await two.set(recipe,'Fourth','uk')).toBe(true)
  }finally{one.close();two.close();await Dexie.delete(name)}
 })
 it('invalidates mounted listeners only after an actual committed mutation',async()=>{
  const name='original-text-invalidation-'+crypto.randomUUID(),store=new OriginalTextStorage(name,1)
  const seen:Promise<string|undefined>[]=[]
  const unsubscribe=store.subscribe(()=>{seen.push(store.read(recipe,'Source'))})
  const bad=store.subscribe(()=>{throw Error('subscriber failed')})
  try{
   expect(await store.set(recipe,'Source','en')).toBe(true)
   expect(await store.set(recipe,'Source','ru')).toBe(true)
   expect(await store.set(recipe,'Source','ru')).toBe(true)
   expect(await store.set(recipe,'Previous',undefined)).toBe(true)
   expect(await store.set(product,'Other','ru')).toBe(false)
   expect(await store.set(recipe,'Source',undefined)).toBe(true)
   expect(await store.clear(recipe)).toBe(true)
   expect(await Promise.all(seen)).toEqual(['en','ru',undefined])
   unsubscribe();await store.set(recipe,'Source','fr')
   expect(seen).toHaveLength(3)
  }finally{unsubscribe();bad();store.close();await Dexie.delete(name)}
 })
 it('sends only a constant invalidation to other instances and closes lazy channels',async()=>{
  const name='original-text-broadcast-'+crypto.randomUUID(),sent:unknown[]=[]
  const active=new Set<BroadcastChannel>()
  const channel=(n:string)=>{
   const original=new BroadcastChannel(n)
   active.add(original)
   const send=original.postMessage.bind(original),close=original.close.bind(original)
   original.postMessage=(data:unknown)=>{sent.push(data);send(data)}
   original.close=()=>{active.delete(original);close()}
   return original
  }
  const writer=new OriginalTextStorage(name,10,channel),reader=new OriginalTextStorage(name,10,channel)
  const invalidated=vi.fn()
  const unsubscribe=reader.subscribe(invalidated)
  try{
   expect(active.size).toBe(1)
   expect(await writer.set(recipe,'Secret source','uk')).toBe(true)
   await vi.waitFor(()=>expect(invalidated).toHaveBeenCalledTimes(1))
   expect(await reader.read(recipe,'Secret source')).toBe('uk')
   expect(sent).toEqual(['changed'])
   expect(active.size).toBe(1)
   unsubscribe();expect(active.size).toBe(0)
  }finally{unsubscribe();writer.close();reader.close();await Dexie.delete(name)}
 })

 it('round-trips explicit metadata archive, merges only missing refs and invalidates once',async()=>{
  const a='original-text-export-'+crypto.randomUUID(),b='original-text-import-'+crypto.randomUUID()
  const source=new OriginalTextStorage(a),target=new OriginalTextStorage(b)
  const listener=vi.fn(),unsubscribe=target.subscribe(listener)
  try{
   await source.set(recipe,'Private title','en')
   await source.set(product,'Private composition','fr-CA')
   await source.set(ingredient,'Private name','ru')
   const archive=(await source.exportAnnotations())!
   expect(archive).toEqual({format:'more-food.original-text-annotations',version:1,annotations:expect.any(Array)})
   expect(archive.annotations.map(row=>row.key)).toEqual([...archive.annotations.map(row=>row.key)].sort())
   expect(JSON.stringify(archive)).not.toContain('Private')
   // Existing identical ref and differing annotation are both preserved.
   await target.set(recipe,'Private title','en')
   await target.set(ingredient,'Edited name','uk')
   listener.mockClear()
   const result=await target.importAnnotations(JSON.parse(JSON.stringify(archive)))
   expect(result).toEqual({added:1,unchanged:1,conflicts:1})
   expect(listener).toHaveBeenCalledTimes(1)
   expect(await target.read(product,'Private composition')).toBe('fr-CA')
   expect(await target.read(product,'Changed composition')).toBeUndefined()
   expect(await target.read(ingredient,'Private name')).toBeUndefined()
   expect(await target.read(ingredient,'Edited name')).toBe('uk')
   expect(await target.importAnnotations(archive)).toEqual({added:0,unchanged:2,conflicts:1})
   expect(listener).toHaveBeenCalledTimes(1)
  }finally{unsubscribe();source.close();target.close();await Dexie.delete(a);await Dexie.delete(b)}
 })
 it('rejects malformed or duplicate archives before any write and refuses cap overflow atomically',async()=>{
  const a='original-text-archive-'+crypto.randomUUID(),b='original-text-limited-'+crypto.randomUUID()
  const source=new OriginalTextStorage(a),target=new OriginalTextStorage(b,2)
  const listener=vi.fn(),unsubscribe=target.subscribe(listener)
  try{
   await source.set(recipe,'Title','en');await source.set(product,'Milk','fr')
   await target.set(ingredient,'Existing text','ru')
   const archive=(await source.exportAnnotations())!,row=archive.annotations[0]!
   const malformed=[
    {...archive,format:'more-food.backup'},
    {...archive,version:2},
    {...archive,sourceText:'secret'},
    {...archive,annotations:[row,row]},
    {...archive,annotations:[row,{...archive.annotations[1],locale:'fr-ca'}]},
    {...archive,annotations:[row,{...archive.annotations[1],sourceHash:'0'.repeat(63)}]},
    {...archive,annotations:[row,{...archive.annotations[1],key:JSON.stringify(['recipe','private text','title'])}]},
    {...archive,annotations:[row,{...archive.annotations[1],key:JSON.stringify(['product','x','amount'])}]},
    {...archive,annotations:[row,{...archive.annotations[1],key:'[ "recipe","x","title" ]'}]},
    {...archive,annotations:[row,{...archive.annotations[1],text:'source'}]},
    {...archive,annotations:[row,{...archive.annotations[1],locale:'und'}]},
    {...archive,annotations:Array.from({length:10001},()=>row)},
   ]
   listener.mockClear()
   const before=await target.exportAnnotations()
   for(const input of malformed)expect(await target.importAnnotations(input)).toBeUndefined()
   expect(await target.importAnnotations(archive)).toBeUndefined()
   expect(await target.exportAnnotations()).toEqual(before)
   expect(listener).not.toHaveBeenCalled()
   expect(await target.read(ingredient,'Existing text')).toBe('ru')
   expect(await target.read(recipe,'Title')).toBeUndefined()
   expect(await target.read(product,'Milk')).toBeUndefined()
  }finally{unsubscribe();source.close();target.close();await Dexie.delete(a);await Dexie.delete(b)}
 })

})
