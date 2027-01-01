/** Pure validation/abort identities: safe to import in model-free Node tests. */
export type VisionFailureCode='recognizing'|'frameUnavailable'|'imageProcessingUnavailable'|'modelSizeMismatch'|'modelChecksum'|'modelInvalidSize'|'modelInternet'|'runtimeUnavailable'|'workerInvalid'|'workerChecksum'|'unavailableOrBusy'|'alreadyRecognizing'|'unexpectedModelData'|'unexpectedDetectorData'|'modelNotLoaded'|'timeout'|'cancelled'|'openModelFailed'|'verifyingRuntime'|'downloadingModel'|'verifyingModel'
export class VisionFailure extends Error{
 constructor(readonly reason:VisionFailureCode,message:string){super(message);this.name='VisionFailure'}
}
export class VisionAbort extends DOMException{
 constructor(readonly reason:VisionFailureCode,message:string,name:'AbortError'|'TimeoutError'){super(message,name)}
}
