import Dexie from 'dexie'
import {diagnose,type DiagnosticAction,type DiagnosticCategory} from './journal'

/** One record per outer mutation. Nested repository calls inside its Dexie
 * transaction are effects of that operation, not independent successes. */
export function diagnoseMutation<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:()=>PromiseLike<T>|T):Promise<T>{
  if(Dexie.currentTransaction)return Promise.resolve(run())
  return diagnose(category,action,run)
}
