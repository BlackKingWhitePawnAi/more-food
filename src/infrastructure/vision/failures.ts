import {DiagnosticFailure} from '../diagnostics/journal'
import {VisionFailure,VisionAbort,type VisionFailureCode} from './pureFailures'
export {VisionFailure,VisionAbort,type VisionFailureCode} from './pureFailures'
export class VisionResourceFailure extends DiagnosticFailure{
 constructor(readonly reason:VisionFailureCode,error:DiagnosticFailure){super(error.code,error.message);this.cause=error}
}
export function visionFailureCode(error:unknown):VisionFailureCode|undefined{
 return error instanceof VisionFailure||error instanceof VisionResourceFailure||error instanceof VisionAbort?error.reason:undefined
}
export async function visionResource<T>(promise:Promise<T>,reason:VisionFailureCode):Promise<T>{
 try{return await promise}catch(error){if(error instanceof DiagnosticFailure)throw new VisionResourceFailure(reason,error);throw error}
}
