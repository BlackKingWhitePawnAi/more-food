import {DiagnosticRejection} from '../diagnostics/journal'
export type ReceiptRepositoryFailureReason='repositoryOnlySale'|'repositoryConfirmSale'|'repositoryFiscalMismatch'|'repositoryInvalidDetails'|'repositoryUniqueItems'|'repositoryInvalidItems'|'repositoryLineOrder'|'repositoryMissingName'|'repositoryRecordedFiscal'|'repositoryRecordedLine'|'repositoryManualOverlap'|'repositoryStaleMatch'
/** Receipt validation identity is presentation metadata; preserve diagnostic code and legacy text. */
export class ReceiptRepositoryFailure extends DiagnosticRejection {
 constructor(public readonly reason:ReceiptRepositoryFailureReason,legacyMessage:string){super('invalid',legacyMessage)}
}
