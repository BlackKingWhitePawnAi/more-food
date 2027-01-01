import Dexie,{type EntityTable} from 'dexie'
import {canonicalLocale} from '../locale'

const fields={
 recipe:['title','instructions','notes'],
 product:['name','composition','notes'],
 ingredient:['name'],
 venue:['name'],
 menu:['title','name','composition','instructions','text','notes'],
 receipt:['text'],
 ocr:['text'],
} as const
type Kind=keyof typeof fields
/** IDs must be durable, domain-issued identifiers, not free text or an array index. */
export type OriginalTextRef={ [K in Kind]:{readonly kind:K;readonly id:string;readonly field:typeof fields[K][number]} }[Kind]
type Annotation={key:string;sourceHash:string;locale:string}
export interface OriginalTextAnnotationsArchive{
 readonly format:'more-food.original-text-annotations'
 readonly version:1
 readonly annotations:readonly Readonly<Annotation>[]
}
export interface AnnotationImportResult{added:number;unchanged:number;conflicts:number}
/** Separate user-selected JSON file limit; the archive parser independently
 * validates exact keys and metadata bounds even if the caller skips this. */
export const ORIGINAL_TEXT_ARCHIVE_MAX_BYTES=8_000_000
type Mutation={ok:boolean;changed:boolean}
type MetadataChannel=Pick<BroadcastChannel,'onmessage'|'postMessage'|'close'>
type ChannelFactory=(name:string)=>MetadataChannel|undefined
const browserChannel:ChannelFactory=name=>typeof window!=='undefined'&&typeof BroadcastChannel!=='undefined'?new BroadcastChannel(name):undefined
const maxEntries=10000
const maxSourceLength=100000
const encoder=new TextEncoder()
function checkedKey(ref:OriginalTextRef):string|undefined{
 if(!ref||typeof ref.id!=='string'||!/^[-A-Za-z0-9_.:]{1,256}$/.test(ref.id))return
 if(!Object.hasOwn(fields,ref.kind)||!(fields[ref.kind] as readonly string[]).includes(ref.field))return
 return JSON.stringify([ref.kind,ref.id,ref.field])
}
function language(value:unknown):string|undefined{
 const locale=canonicalLocale(value)
 if(!locale||['und','zxx','mul'].includes(locale.split('-')[0]!))return
 return locale
}
function exactRecord(value:unknown,keys:readonly string[]):Record<string,unknown>|undefined{
 if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype||Reflect.ownKeys(value).length!==keys.length)return
 const result:Record<string,unknown>={}
 for(const key of keys){
  const entry=Object.getOwnPropertyDescriptor(value,key)
  if(!entry||!Object.hasOwn(entry,'value')||!entry.enumerable)return
  result[key]=entry.value
 }
 return result
}
function parseAnnotation(input:unknown):Annotation|undefined{
 const value=exactRecord(input,['key','sourceHash','locale'])
 if(!value||typeof value.key!=='string'||value.key.length>320||typeof value.sourceHash!=='string'||!/^[a-f0-9]{64}$/.test(value.sourceHash))return
 const locale=language(value.locale)
 if(!locale||locale!==value.locale)return
 // Validate stable, canonical serialized ref, not arbitrary filename/text.
 try{
  const data:unknown=JSON.parse(value.key)
  if(!Array.isArray(data)||data.length!==3||!data.every(part=>typeof part==='string'))return
  const [kind,id,field]=data
  if(checkedKey({kind,id,field} as OriginalTextRef)!==value.key)return
 }catch{return}
 return {key:value.key,sourceHash:value.sourceHash,locale}
}
function parseArchive(input:unknown):Annotation[]|undefined{
 const archive=exactRecord(input,['format','version','annotations'])
 if(!archive||archive.format!=='more-food.original-text-annotations'||archive.version!==1||!Array.isArray(archive.annotations)||archive.annotations.length>maxEntries)return
 const annotations=archive.annotations
 // Dense, ordinary JSON array only, no hidden properties or accessors.
 if(Object.getPrototypeOf(annotations)!==Array.prototype||Reflect.ownKeys(annotations).length!==annotations.length+1)return
 const result:Annotation[]=[],seen=new Set<string>()
 for(let i=0;i<annotations.length;i++){
  const value=Object.getOwnPropertyDescriptor(annotations,String(i))
  if(!value||!Object.hasOwn(value,'value')||!value.enumerable)return
  const row=parseAnnotation(value.value)
  if(!row||seen.has(row.key))return
  seen.add(row.key);result.push(row)
 }
 return result
}

/** Reject unpaired UTF-16 surrogate code units rather than hashing the UTF-8
 * replacement character. Distinct exact source strings must not alias. */
function validSource(text:unknown):text is string{
 if(typeof text!=='string'||!text.trim()||text.length>maxSourceLength)return false
 for(let i=0;i<text.length;i++){
  const unit=text.charCodeAt(i)
  if(unit>=0xd800&&unit<=0xdbff){
   const next=text.charCodeAt(++i)
   if(!(next>=0xdc00&&next<=0xdfff))return false
  }else if(unit>=0xdc00&&unit<=0xdfff)return false
 }
 return true
}
async function sourceHash(text:string):Promise<string>{
 const bytes=encoder.encode(text)
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
}

/** This independent durable metadata DB is not a translation cache. There are
 * no original/translated texts, model calls, domain table writes, or inferred
 * locale values. Culinary V1–17 backups remain unchanged; annotation export
 * is a separate explicit versioned operation, not part of culinary restore.
 *
 * A hash of short or guessable content is not anonymized data: keep the DB
 * on-device, do not log, broadcast or automatically export hashes/IDs/locales.
 * Entries persist until replaced or explicitly cleared, including inert entries
 * for changed/deleted records. They are not silently discarded as cache.
 * One bounded annotation per entity/field; changed source hashes are inert.
 * No silent eviction: the caller decides whether to retry or explicitly
 * remove old annotations. Explicit writes serialize per instance; Dexie
 * serializes read/modify/write transactions across browser tabs. */
export class OriginalTextStorage{
 private readonly db:Dexie&{annotations:EntityTable<Annotation,'key'>}
 private tail:Promise<unknown>=Promise.resolve()
 private readonly capacity:number
 private readonly channelName:string
 private channel:MetadataChannel|undefined
 private readonly listeners=new Set<()=>void>()
 constructor(name='more-food-original-text',capacity=maxEntries,private readonly createChannel:ChannelFactory=browserChannel){
  this.channelName=name+':metadata-invalidation:v1'
  this.capacity=Number.isSafeInteger(capacity)&&capacity>0?Math.min(capacity,maxEntries):maxEntries
  this.db=new Dexie(name) as OriginalTextStorage['db']
  this.db.version(1).stores({annotations:'key'})
 }
 private emit(){
  for(const listener of [...this.listeners]){try{listener()}catch{/* A subscriber cannot break durable writes. */}}
 }
 private connect(){
  if(!this.channel)try{
   this.channel=this.createChannel(this.channelName)
   if(this.channel)this.channel.onmessage=event=>{if(event.data==='changed')this.emit()}
  }catch{/* Optional cross-tab invalidation unavailable. */}
  return this.channel
 }
 private disconnect(){
  if(this.channel){try{this.channel.close()}catch{/* Optional channel. */}this.channel=undefined}
 }
 /** Invalidation only; consumers re-read the current ref and exact source hash.
  * No annotation content, ref, locale or digest traverses BroadcastChannel. */
 subscribe(listener:()=>void):()=>void{
  const callback=()=>listener()
  this.listeners.add(callback);this.connect()
  return ()=>{this.listeners.delete(callback);if(this.listeners.size===0)this.disconnect()}
 }
 private publish(){
  this.emit()
  const channel=this.connect()
  try{channel?.postMessage('changed')}catch{/* Optional cross-tab invalidation. */}
  if(this.listeners.size===0)this.disconnect()
 }
 private write(operation:()=>Promise<Mutation>):Promise<boolean>{
  const next=this.tail.then(operation,operation).then(result=>{
   // Dexie resolves only after the transaction is committed.
   if(result.ok&&result.changed)this.publish()
   return result.ok
  }).catch(()=>false)
  this.tail=next
  return next
 }
 async read(ref:OriginalTextRef,text:string):Promise<string|undefined>{
  const key=checkedKey(ref)
  if(!key||!validSource(text))return
  try{
   await this.tail
   const hash=await sourceHash(text)
   const row=await this.db.annotations.get(key)
   if(row?.sourceHash===hash)return language(row.locale)
  }catch{/* Optional metadata is unavailable; preserve original source. */}
  return undefined
 }
 /** Undefined is explicit "unknown" only for the exact source currently
  * annotated. A stale UI action must not delete the newer source's metadata. */
 set(ref:OriginalTextRef,text:string,locale:string|undefined):Promise<boolean>{
  const key=checkedKey(ref),selected=locale===undefined?undefined:language(locale)
  if(!key||!validSource(text)||locale!==undefined&&!selected)return Promise.resolve(false)
  return this.write(async()=>{
   const hash=await sourceHash(text)
   return this.db.transaction('rw',this.db.annotations,async()=>{
    const current=await this.db.annotations.get(key)
    if(selected===undefined){
     const changed=current?.sourceHash===hash
     if(changed)await this.db.annotations.delete(key)
     return {ok:true,changed}
    }
    if(current?.sourceHash===hash&&current.locale===selected)return {ok:true,changed:false}
    if(!current&&await this.db.annotations.count()>=this.capacity)return {ok:false,changed:false}
    await this.db.annotations.put({key,sourceHash:hash,locale:selected})
    return {ok:true,changed:true}
   })
  })
 }
 /** Only call from the user's explicit separate metadata backup action.
  * This archive is not anonymized, and contains no source or translated text. */
 async exportAnnotations():Promise<OriginalTextAnnotationsArchive|undefined>{
  try{
   await this.tail
   return await this.db.transaction('r',this.db.annotations,async()=>{
    if(await this.db.annotations.count()>maxEntries)return
    const annotations:Annotation[]=[]
    for(const value of await this.db.annotations.orderBy('key').toArray()){
     const row=parseAnnotation(value)
     if(!row)return undefined
     annotations.push(row)
    }
    return {format:'more-food.original-text-annotations',version:1,annotations} satisfies OriginalTextAnnotationsArchive
   })
  }catch{return undefined}
 }
 /** Explicit import is add-only. Existing refs are never overwritten, even if
  * the incoming archive claims a newer source hash or different language.
  * Whole-file validation precedes the transaction; capacity is checked
  * atomically before any write. A source hash is still verified on read. */
 importAnnotations(input:unknown):Promise<AnnotationImportResult|undefined>{
  let incoming:Annotation[]|undefined
  try{incoming=parseArchive(input)}catch{return Promise.resolve(undefined)}
  if(!incoming)return Promise.resolve(undefined)
  // The validator copied exact primitive fields; callers cannot mutate the
  // pending transaction by changing their original submitted object.
  const rows=incoming
  const operation=()=>this.db.transaction('rw',this.db.annotations,async()=>{
   const stored=await this.db.annotations.bulkGet(rows.map(row=>row.key))
   const additions:Annotation[]=[]
   const result:AnnotationImportResult={added:0,unchanged:0,conflicts:0}
   rows.forEach((row,index)=>{
    const previous=stored[index]
    if(!previous)additions.push(row)
    else if(previous.sourceHash===row.sourceHash&&previous.locale===row.locale)result.unchanged++
    else result.conflicts++
   })
   if(await this.db.annotations.count()+additions.length>this.capacity)return undefined
   if(additions.length)await this.db.annotations.bulkAdd(additions)
   result.added=additions.length
   return result
  })
  const next=this.tail.then(operation,operation).then(result=>{
   if(result?.added)this.publish()
   return result
  }).catch(()=>undefined)
  this.tail=next
  return next
 }
 /** Explicit entity/field deletion, independent of the current source text. */
 clear(ref:OriginalTextRef):Promise<boolean>{
  const key=checkedKey(ref)
  if(!key)return Promise.resolve(false)
  return this.write(()=>this.db.transaction('rw',this.db.annotations,async()=>{
   const changed=Boolean(await this.db.annotations.get(key))
   if(changed)await this.db.annotations.delete(key)
   return {ok:true,changed}
  }))
 }
 /** Dedicated explicit metadata deletion. Never call as cache cleanup. */
 clearAll():Promise<boolean>{
  return this.write(()=>this.db.transaction('rw',this.db.annotations,async()=>{
   const changed=await this.db.annotations.count()>0
   if(changed)await this.db.annotations.clear()
   return {ok:true,changed}
  }))
 }
 close(){this.listeners.clear();this.disconnect();this.db.close()}
}
export const originalTextStorage=new OriginalTextStorage()
