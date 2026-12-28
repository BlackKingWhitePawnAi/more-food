import type {Page} from '@playwright/test'
import type {StockLotRecord,StockOperationRecord} from '../src/infrastructure/planning/types'

/** Observe the actual committed ledger without writing or replacing app data. */
export async function stockLedger(page:Page):Promise<{lots:StockLotRecord[];operations:StockOperationRecord[]}>{
  return page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{const open=indexedDB.open('more-food');open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error)})
    try{return await new Promise<{lots:StockLotRecord[];operations:StockOperationRecord[]}>((resolve,reject)=>{
      const tx=db.transaction(['stockLots','stockOperations'],'readonly')
      const lots=tx.objectStore('stockLots').getAll(),operations=tx.objectStore('stockOperations').getAll()
      tx.oncomplete=()=>resolve({lots:lots.result,operations:operations.result});tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error)
    })}finally{db.close()}
  })
}
