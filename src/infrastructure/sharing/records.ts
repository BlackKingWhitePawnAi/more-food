import type { ShareEnvelopeV1 } from '../../domain/sharing/schema'

export type OutgoingSelection =
  | { kind: 'recipe'; recipeId: string; compatibleWithoutEvidence?:true }
  | { kind: 'product_stock'; productId: string; lots: ({ lotId: string; units: number; quantity?: never } | { lotId: string; quantity: number; units?: never })[] }
  | { kind: 'cooked_batch'; lots: { batchId: string; portions: number }[] }
export interface OutgoingTransferRecord {
  id: string; direction: 'outgoing'; envelope: ShareEnvelopeV1; selection: OutgoingSelection
  /** Prepared codes stay registered even if never committed. This blocks
   * self-import but cannot revoke a code on an independent device. */
  status: 'prepared' | 'committed'; committedAt?: string
}
export interface IncomingTransferRecord {
  id: string; direction: 'incoming'; envelope: ShareEnvelopeV1
  committedAt: string
  /** Fresh recipient-side IDs in wire lot order or one recipe ID. */
  resultIds: string[]
  ingredientRefs: [string, string][]; productRefs: [string, string][]
}
export type ShareTransferRecord = OutgoingTransferRecord | IncomingTransferRecord
export const SHARING_SCHEMA = { shareTransfers: 'id,direction' } as const
