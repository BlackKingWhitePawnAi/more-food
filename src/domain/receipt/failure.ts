export type ReceiptInputFailureReason='jsonTooLarge'|'jsonMalformed'|'jsonWrongFiscal'|'jsonNeedFiscal'|'jsonSummaryMismatch'|'textTooLong'|'textWrongFiscal'|'textInvalidFiscal'|'jsonInvalidStructure'|'jsonPath'
/** Pure parser refusal; path is an internally constructed schema field, never receipt contents. */
export class ReceiptInputFailure extends Error {
 constructor(public readonly reason:ReceiptInputFailureReason,legacyMessage:string,public readonly path?:string){super(legacyMessage)}
}
