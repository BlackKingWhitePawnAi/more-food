import type { Page } from '@playwright/test'

/** Hold an actual overlapping IndexedDB transaction, not a mocked UI promise. */
export const holdIngredientWrite=(page:Page)=>holdStoreWrite(page,'ingredients')
export const holdCookedBatchWrite=(page:Page)=>holdStoreWrite(page,'cookedBatches')
async function holdStoreWrite(page:Page,store:'ingredients'|'cookedBatches'):Promise<()=>Promise<void>>{
  await page.evaluate(store => new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction(store,'readwrite')
      let released=false,started=false
      const handle=window as Window & { releaseTestWrite?:()=>void }
      handle.releaseTestWrite=()=>{released=true}
      tx.oncomplete=()=>db.close()
      tx.onerror=()=>{db.close();reject(tx.error)}
      function keepAlive(){
        const request=tx.objectStore(store).count()
        request.onsuccess=()=>{
          if(!started){started=true;resolve()}
          if(!released)keepAlive()
        }
        request.onerror=()=>reject(request.error)
      }
      keepAlive()
    }
  }),store)
  return async()=>page.evaluate(()=>{
    const handle=window as Window & { releaseTestWrite?:()=>void }
    handle.releaseTestWrite?.()
    delete handle.releaseTestWrite
  })
}
