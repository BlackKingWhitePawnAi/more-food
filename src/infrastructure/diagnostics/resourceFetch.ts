import {diagnose,DiagnosticFailure,type DiagnosticContext,type DiagnosticCategory,type DiagnosticAction,type DiagnosticTrace} from './journal'

/** Only call for necessary app resources. The fetch URL/options stay inside
 * the caller's closure; no request/response content crosses into Logger v2. */
export function verifiedResourceResponse<C extends DiagnosticCategory>(category:C,action:DiagnosticAction<C>,endpoint:NonNullable<DiagnosticContext['endpoint']>,request:()=>Promise<Response>,unavailableMessage:string,context:DiagnosticContext={},parent?:DiagnosticTrace){
 return diagnose(category,action,async setContext=>{
  const safe={...context,method:'GET' as const,endpoint}
  setContext(safe)
  let response:Response
  try{response=await request()}catch(error){
   if(error instanceof Error&&error.name==='AbortError')throw error
   if(error instanceof Error&&error.name==='TimeoutError'){setContext({...safe,network:'timeout'});throw error}
   setContext({...safe,network:'error'});throw new DiagnosticFailure('network',unavailableMessage)
  }
  setContext({...safe,httpStatus:response.status,network:'online'})
  if(!response.ok||response.status!==200||response.redirected||!response.body)throw new DiagnosticFailure('unavailable',unavailableMessage)
  return response
 },parent)
}
