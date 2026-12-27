import type { Page } from '@playwright/test'

/** Hold an actual overlapping IndexedDB transaction, not a mocked UI promise. */
export async function holdIngredientWrite(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('more-food')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction('ingredients','readwrite')
      let released=false,started=false
      const handle=window as Window & { releaseTestWrite?:()=>void }
      handle.releaseTestWrite=()=>{released=true}
      tx.oncomplete=()=>db.close()
      tx.onerror=()=>{db.close();reject(tx.error)}
      function keepAlive(){
        const request=tx.objectStore('ingredients').count()
        request.onsuccess=()=>{
          if(!started){started=true;resolve()}
          if(!released)keepAlive()
        }
        request.onerror=()=>reject(request.error)
      }
      keepAlive()
    }
  }))
  return async()=>page.evaluate(()=>{
    const handle=window as Window & { releaseTestWrite?:()=>void }
    handle.releaseTestWrite?.()
    delete handle.releaseTestWrite
  })
}
