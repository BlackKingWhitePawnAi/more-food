/** Runtime-neutral contract for a future verified local translation engine.
 * Never pass user content or raw diagnostic records through this helper. */
const reserved=/⟦MF_\d+⟧/gu
// Protect placeholders, URLs, inline markup, and quantities from translation.
// Longest specific alternatives first, so digits inside URLs remain together.
const protectedTokens=/https?:\/\/[^\s<>"']+|\{[A-Za-z][A-Za-z0-9]*\}|<\/?[A-Za-z][^<>]*>|\b[A-Z][A-Z0-9_-]{1,}\b|\b\d+(?:[.,]\d+)?(?:\s?(?:kcal|kg|g|ml|L|%))?(?![\p{L}\d])/gu
export interface ProtectedMessage{
  readonly input:string
  readonly tokens:readonly string[]
}
export function protectMessage(message:string):ProtectedMessage{
  if(!message.trim()||message.length>8000||message.match(reserved))throw new Error('Invalid translation source')
  const tokens:string[]=[]
  const input=message.replace(protectedTokens,token=>{const index=tokens.push(token)-1;return '⟦MF_'+index+'⟧'})
  return {input,tokens}
}
/** Every marker must survive exactly once, no markup or unknown marker may be
 * introduced. Rendering remains plain React text, never an HTML injection. */
export function restoreMessage(protectedMessage:ProtectedMessage,result:string):string|undefined{
  if(!result.trim()||result.length>16000||/[<>]/u.test(result)||/\{[A-Za-z][A-Za-z0-9]*\}/u.test(result))return
  const freeText=result.replace(reserved,'')
  if(/https?:\/\/|\d/u.test(freeText))return
  const seen=new Set<number>()
  const markupOrder:number[]=[]
  let invalid=false
  const output=result.replace(/⟦MF_(\d+)⟧/gu,(_all,raw:string)=>{
    const index=Number(raw)
    if(String(index)!==raw||!Number.isSafeInteger(index)||index>=protectedMessage.tokens.length||seen.has(index)){invalid=true;return ''}
    seen.add(index)
    if(protectedMessage.tokens[index]!.startsWith('<'))markupOrder.push(index)
    return protectedMessage.tokens[index]!
  })
  if(invalid||seen.size!==protectedMessage.tokens.length||/⟦MF_/u.test(output)||markupOrder.some((index,position)=>position>0&&markupOrder[position-1]!>=index))return
  return output
}
