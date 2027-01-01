import {DiagnosticRejection} from '../diagnostics/journal'
export type RecognitionFailureCode='busy'|'imageCount'|'languageCount'|'cancelled'|'timeout'|'processResult'|'unavailable'|'getText'|'prepareFrame'|'start'|'read'|'paddleFailed'|'paddleTimeout'
export class RecognitionFailure extends Error {
 constructor(readonly reason:RecognitionFailureCode,message:string){super(message);this.name='RecognitionFailure'}
}
export class RecognitionRejection extends DiagnosticRejection {
 constructor(readonly reason:RecognitionFailureCode,code:'invalid'|'CONFLICT',message:string){super(code,message)}
}
export class RecognitionAbort extends DOMException {
 constructor(readonly reason:RecognitionFailureCode,message:string,name:'AbortError'|'TimeoutError'){super(message,name)}
}
