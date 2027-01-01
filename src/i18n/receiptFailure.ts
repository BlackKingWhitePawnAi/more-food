import {ReceiptInputFailure} from '../domain/receipt/failure'
import {ReceiptRepositoryFailure} from '../infrastructure/planning/receiptFailure'
import {message,type MessageDescriptor} from './message'
export function receiptFailureMessage(error:unknown):MessageDescriptor|undefined {
 if(error instanceof ReceiptRepositoryFailure)return message(`receipt.${error.reason}`)
 if(error instanceof ReceiptInputFailure){
  if(error.reason==='jsonPath')return message('receipt.jsonPath',{path:error.path??''})
  return message(`receipt.${error.reason}`)
 }
 return undefined
}
