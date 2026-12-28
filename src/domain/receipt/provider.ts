import type {FiscalIdentity} from './fiscal'
import type {NormalizedReceipt} from './types'
export type ReceiptProviderResult={status:'found';receipt:NormalizedReceipt}|{status:'notFound'|'pending'|'unavailable'|'unauthorized'|'rateLimited'|'invalid'|'offline'}
export interface ReceiptProvider {resolve(fiscal:FiscalIdentity,signal:AbortSignal):Promise<ReceiptProviderResult>}
/** Gate intentionally closed: no approved token/receipt/CORS/economics.
 * Do not expose a key input, endpoint fetch or automatic retry until verified. */
export const receiptProviderConfig={available:false,reason:'Электронный запрос пока недоступен: доступ и условия провайдера не подтверждены. Используйте текст, фото или JSON.'} as const
