import Dexie,{type EntityTable} from 'dexie'
import type {TranslationCache} from './prepare'
type Entry={key:string;locale:string;value:string;updated:number;bytes:number}
type Stats={id:string;count:number;bytes:number}
const MAX_ENTRIES=12000
const MAX_BYTES=8_000_000
const utf8=new TextEncoder()
/** Separate database, intentionally outside domain tables and backup/restore. */
export class MachineDictionaryCache implements TranslationCache{
 private readonly db:Dexie&{entries:EntityTable<Entry,'key'>;stats:EntityTable<Stats,'id'>}
 constructor(name='more-food-machine-dictionary'){
  this.db=new Dexie(name) as MachineDictionaryCache['db']
  this.db.version(1).stores({entries:'key, locale, updated',stats:'id'})
 }
 async get(key:string){return (await this.db.entries.get(key))?.value}
 async put(key:string,value:string){
  if(utf8.encode(value).byteLength>16000||key.length>1024)return
  let locale:unknown
  try{const fields:unknown=JSON.parse(key);if(Array.isArray(fields)&&fields.length===5)locale=fields[0]}catch{return}
  if(typeof locale!=='string'||locale.length>64)return
  await this.db.transaction('rw',this.db.entries,this.db.stats,async()=>{
   const previous=await this.db.entries.get(key)
   const stats=await this.db.stats.get('total')??{id:'total',count:0,bytes:0}
   const bytes=utf8.encode(value).byteLength+utf8.encode(key).byteLength
   await this.db.entries.put({key,locale,value,updated:Date.now(),bytes})
   stats.count+=previous?0:1;stats.bytes+=bytes-(previous?.bytes??0)
   // Atomic accounting avoids scanning thousands of entries for every write.
   // The cap covers encoded content; internal IDB overhead is bounded by count.
   while(stats.count>MAX_ENTRIES||stats.bytes>MAX_BYTES){
    const oldest=await this.db.entries.orderBy('updated').first()
    if(!oldest)throw new Error('Invalid cache accounting')
    await this.db.entries.delete(oldest.key)
    stats.count--;stats.bytes-=oldest.bytes
   }
   await this.db.stats.put(stats)
  })
 }
 async clear(locale?:string){
  await this.db.transaction('rw',this.db.entries,this.db.stats,async()=>{
   if(locale===undefined){await this.db.entries.clear();await this.db.stats.clear();return}
   const stats=await this.db.stats.get('total')
   const rows=await this.db.entries.where('locale').equals(locale).toArray()
   if(stats){stats.count-=rows.length;stats.bytes-=rows.reduce((sum,row)=>sum+row.bytes,0);await this.db.stats.put(stats)}
   await this.db.entries.bulkDelete(rows.map(row=>row.key))
  })
 }
 close(){this.db.close()}
}
