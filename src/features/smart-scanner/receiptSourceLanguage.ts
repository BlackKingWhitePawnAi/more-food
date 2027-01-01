import type {ReceiptItem} from '../../domain/receipt/types'
import type {OriginalTextLanguages} from '../../i18n/free-text/react'

// The receipt import primary key is JSON; its constituent validated keys are
// delimiter-safe (item IDs never contain a colon). Keep language metadata on
// the durable imported line, not on the transient OCR/JSON/full receipt.
export const receiptTextId=(receiptId:string,itemId:string)=>`${receiptId}:${itemId}`
export type LineLanguageDraft={text:string;save:OriginalTextLanguages['save']}

/** Annotation writes happen only after receiptRepository.import has committed.
 * Capture drafts before the transaction: live queries may unmount the editor
 * as soon as an imported line appears. Never overwrite already-imported rows. */
export async function saveAddedReceiptLanguages(receiptId:string,added:readonly string[],reviewed:ReadonlyMap<string,ReceiptItem>,drafts:ReadonlyMap<string,LineLanguageDraft>):Promise<boolean>{
  try{
    const writes=added.flatMap(itemId=>{
      const source=reviewed.get(itemId),draft=drafts.get(itemId)
      return source&&draft?.text===source.rawText?[draft.save(receiptTextId(receiptId,itemId),{text:source.rawText})]:[]
    })
    return (await Promise.all(writes)).every(Boolean)
  }catch{return false}
}
