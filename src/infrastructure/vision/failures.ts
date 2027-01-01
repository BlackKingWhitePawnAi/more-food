import {DiagnosticFailure} from '../diagnostics/journal'
export type VisionFailureCode='recognizing'|'frameUnavailable'|'imageProcessingUnavailable'|'modelSizeMismatch'|'modelChecksum'|'modelInvalidSize'|'modelInternet'|'runtimeUnavailable'|'workerInvalid'|'workerChecksum'|'unavailableOrBusy'|'alreadyRecognizing'|'unexpectedModelData'|'unexpectedDetectorData'|'modelNotLoaded'|'timeout'|'cancelled'|'openModelFailed'|'verifyingRuntime'|'downloadingModel'|'verifyingModel'
export class VisionFailure extends Error{
 constructor(readonly reason:VisionFailureCode,message:string){super(message);this.name='VisionFailure'}
}
export class VisionResourceFailure extends DiagnosticFailure{
 constructor(readonly reason:VisionFailureCode,error:DiagnosticFailure){super(error.code,error.message);this.cause=error}
}
export class VisionAbort extends DOMException{
 constructor(readonly reason:VisionFailureCode,message:string,name:'AbortError'|'TimeoutError'){super(message,name)}
}
export function visionFailureCode(error:unknown):VisionFailureCode|undefined{
 return error instanceof VisionFailure||error instanceof VisionResourceFailure||error instanceof VisionAbort?error.reason:undefined
}
export async function visionResource<T>(promise:Promise<T>,reason:VisionFailureCode):Promise<T>{
 try{return await promise}catch(error){if(error instanceof DiagnosticFailure)throw new VisionResourceFailure(reason,error);throw error}
}
