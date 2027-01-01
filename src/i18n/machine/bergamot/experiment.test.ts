import {expect,it} from 'vitest'
import {assetNames,bergamotManifest,boundedRead,checkedBytes,digest,packBytes} from './assets'
import {bergamotExperimentIdentity,createCheckedWorkerSource} from './client'
const signal=()=>new AbortController().signal
it('pins exactly one experiment pack and its complete asset identity',async()=>{
 expect(bergamotManifest.status).toBe('private-experiment-only');expect(packBytes).toBe(30137305)
 expect(await digest(new TextEncoder().encode(assetNames.map(name=>bergamotManifest.files[name].sha256).join('')))).toBe(bergamotExperimentIdentity.assetDigest)
 expect(assetNames).toHaveLength(6);expect(bergamotExperimentIdentity).not.toHaveProperty('verified')
})
it('fails closed on shorter, longer and wrong checksum content',async()=>{
 const bytes=new Uint8Array([1,2,3]),hash=await digest(bytes)
 await expect(checkedBytes(new Response(bytes),{bytes:3,sha256:hash},signal())).resolves.toEqual(bytes)
 await expect(checkedBytes(new Response(bytes),{bytes:2,sha256:hash},signal())).rejects.toThrow('exceeds')
 await expect(checkedBytes(new Response(bytes),{bytes:4,sha256:hash},signal())).rejects.toThrow('length')
 await expect(checkedBytes(new Response(bytes),{bytes:3,sha256:'0'.repeat(64)},signal())).rejects.toThrow('checksum')
})
it('cancels in-flight bounded read and rejects the pending read',async()=>{
 const c=new AbortController();let cancelled=false
 const stream=new ReadableStream<Uint8Array>({cancel:()=>{cancelled=true}})
 const read=boundedRead(stream,5,c.signal);c.abort();await expect(read).rejects.toMatchObject({name:'AbortError'});expect(cancelled).toBe(true)
})
it('adapts only exact checked path expressions to private Blob URLs',()=>{
 const source="const response=await self.fetch(new URL('./bergamot-translator-worker.wasm', self.location)); self.importScripts('bergamot-translator-worker.js');"
 const result=createCheckedWorkerSource(source,'blob:wasm','blob:glue')
 expect(result).toBe('const response=await self.fetch("blob:wasm"); self.importScripts("blob:glue");')
 expect(()=>createCheckedWorkerSource(source+source,'blob:wasm','blob:glue')).toThrow('Unexpected')
 expect(()=>createCheckedWorkerSource(source,'https://example.com/a','blob:glue')).toThrow('Blob')
})
