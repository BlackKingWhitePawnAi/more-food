import Dexie from 'dexie'
import {diagnose,errorCode,journal,DiagnosticRejection,type DiagnosticContext as Context,type DiagnosticAction,type DiagnosticCategory,type DiagnosticTrace,type DiagnosticContext} from './journal'

/** One record per outer mutation. Nested repository calls inside its Dexie
 * transaction are effects of that operation, not independent successes. */
export function diagnoseMutation<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:(setContext:(context:DiagnosticContext)=>void,trace?:DiagnosticTrace)=>PromiseLike<T>|T,parent?:DiagnosticTrace):Promise<T>{
  if(Dexie.currentTransaction)return Promise.resolve(run(()=>{}))
  const promise=diagnose(category,action,run,parent,true)
  if(!parent)return promise
  const intents:Readonly<Record<string,Context['intent']>>={'planning.recordScannedEating':'eat','planning.recordProductEating':'eat','stock.recordIngredientEating':'eat','stock.purchase':'buy','stock.purchaseIngredient':'buy','stock.addExistingStock':'addToStock','stock.importReceipt':'receipt'}
  const intent=intents[category+'.'+action]
  if(!intent)return promise
  return promise.catch(error=>{try{journal.record('scanner','actionCompleted',error instanceof DiagnosticRejection?'rejected':'error',undefined,errorCode(error),{trace:parent,context:{intent,outcome:'failed'}})}catch{/* preserve business rejection */}throw error})

}

/** Only wrap an actual transaction call, never a mere validation/read. A
 * rejected transaction promise proves it did not commit; without observing
 * its callback we do not claim it actually opened or rolled back. */
export async function diagnoseTransaction<T>(trace:DiagnosticTrace|undefined,run:()=>PromiseLike<T>|T):Promise<T>{
  if(!trace)return run()
  return diagnose('database','transaction',async setContext=>{
    try{const result=await run();setContext({transaction:'committed'});return result}
    catch(error){setContext({transaction:'notCommitted'});throw error}
  },trace,true)
}
