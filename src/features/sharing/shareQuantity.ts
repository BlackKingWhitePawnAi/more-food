/** Keep measured quantities as exact integer thousandths, including the
 * last tick of a part-open package. Whole-unit mode accepts integers only. */
export function parseShareAmount(raw:string,measured:boolean):number{
 const text=raw.trim()
 if(!measured)return /^\d+$/.test(text)&&Number.isSafeInteger(Number(text))?Number(text):NaN
 if(!/^(?:\d+(?:[.,]\d{0,3})?|[.,]\d{1,3})$/.test(text))return NaN
 const [whole='',fraction='']=text.split(/[.,]/)
 const value=Number((whole||'0')+fraction.padEnd(3,'0'))
 return Number.isSafeInteger(value)?value:NaN
}
export function formatShareAmount(value:number,measured:boolean):string{
 if(!measured)return String(value)
 const digits=String(value).padStart(4,'0'),fraction=digits.slice(-3).replace(/0+$/,'')
 return digits.slice(0,-3)+(fraction?'.'+fraction:'')
}
export function initialShareAmount(max:number,measured:boolean):string{
 return formatShareAmount(Math.max(0,Math.min(max,measured?1000:1)),measured)
}
