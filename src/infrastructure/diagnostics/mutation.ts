import Dexie from 'dexie'
import {diagnose,type DiagnosticAction,type DiagnosticCategory,type DiagnosticTrace,type DiagnosticContext} from './journal'

/** One record per outer mutation. Nested repository calls inside its Dexie
 * transaction are effects of that operation, not independent successes. */
export function diagnoseMutation<C extends DiagnosticCategory,T>(category:C,action:DiagnosticAction<C>,run:(setContext:(context:DiagnosticContext)=>void)=>PromiseLike<T>|T,parent?:DiagnosticTrace):Promise<T>{
  if(Dexie.currentTransaction)return Promise.resolve(run(()=>{}))
  return diagnose(category,action,run,parent)
}
