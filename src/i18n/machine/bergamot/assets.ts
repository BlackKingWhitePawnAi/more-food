import manifest from './manifest.json'

export const bergamotManifest=manifest
export type AssetName=keyof typeof manifest.files
export const assetNames=Object.keys(manifest.files) as AssetName[]
export const packBytes=assetNames.reduce((n,key)=>n+manifest.files[key].bytes,0)
// Distinct experimental cache; do not touch app shell, OCR or domain data.
const cacheName='more-food:i18n-bergamot-uk:0.4.9:a832a434ce97'
export function checkAbort(signal:AbortSignal){if(signal.aborted)throw signal.reason??new DOMException('Aborted','AbortError')}
export async function digest(bytes:Uint8Array<ArrayBuffer>){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')}
export async function boundedRead(body:ReadableStream<Uint8Array>|null,bytes:number,signal:AbortSignal,onBytes?:(n:number)=>void){
 if(!body)throw new Error('Missing asset body')
 const reader=body.getReader(),data=new Uint8Array(bytes);let length=0
 const cancel=()=>{void reader.cancel().catch(()=>undefined)}
 signal.addEventListener('abort',cancel,{once:true})
 try{for(;;){checkAbort(signal);const part=await reader.read();checkAbort(signal);if(part.done)break;if(length+part.value.byteLength>bytes)throw new Error('Asset exceeds pinned size');data.set(part.value,length);length+=part.value.byteLength;onBytes?.(length)}if(length!==bytes)throw new Error('Asset length mismatch');return data}
 catch(error){cancel();throw error}finally{signal.removeEventListener('abort',cancel);reader.releaseLock()}
}
export async function checkedBytes(response:Response,spec:{bytes:number;sha256:string},signal:AbortSignal,onBytes?:(n:number)=>void){
 if(!response.ok)throw new Error('Asset request failed')
 const bytes=await boundedRead(response.body,spec.bytes,signal,onBytes);if(await digest(bytes)!==spec.sha256)throw new Error('Asset checksum mismatch');checkAbort(signal);return bytes
}
function assetUrl(name:AssetName){return new URL(import.meta.env.BASE_URL+'i18n/bergamot/en-uk/'+name,location.origin).href}
export async function clearBergamotExperimentCache(){if(typeof caches!=='undefined')await caches.delete(cacheName)}
export async function loadAsset(name:AssetName,signal:AbortSignal,onBytes?:(n:number)=>void){
 const url=assetUrl(name),spec=manifest.files[name];let cache:Cache|undefined
 try{cache=await caches.open(cacheName)}catch{/* Private or storage-blocked browser */}
 checkAbort(signal)
 if(cache){try{const response=await cache.match(url);if(response)return await checkedBytes(response,spec,signal,onBytes)}catch{checkAbort(signal);await cache.delete(url).catch(()=>undefined)}}
 const output=await checkedBytes(await fetch(url,{signal,credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'reload'}),spec,signal,onBytes)
 checkAbort(signal);await cache?.put(url,new Response(output)).catch(()=>undefined);checkAbort(signal);return output
}
export async function decompressAsset(name:AssetName,compressed:Uint8Array<ArrayBuffer>,signal:AbortSignal){
 const spec=manifest.files[name];if(!('rawBytes'in spec))throw new Error('Not a compressed model asset')
 const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
 const raw=await boundedRead(stream,spec.rawBytes,signal);if(await digest(raw)!==spec.rawSha256)throw new Error('Decompressed asset checksum mismatch');checkAbort(signal);return raw
}
