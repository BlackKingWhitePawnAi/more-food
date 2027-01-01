import type {DomainError} from '../domain/quantities/result'
import {message,type MessageDescriptor} from './message'

/** Stable source reason; the original error message remains diagnostics only. */
export function quantityFailureMessage(error:DomainError):MessageDescriptor|undefined {
 return error.quantityReason?message(`quantity.failure.${error.quantityReason}`):undefined
}
