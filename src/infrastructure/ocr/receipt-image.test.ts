import {expect,it} from 'vitest'
import {receiptNeedsInversion} from './receipt-image'
const fixture=(background:number,ink:number,count=10)=>new Uint8ClampedArray(Array.from({length:100},(_,i)=>{const v=i<count?ink:background;return [v,v,v,255]}).flat())
it('normalizes high-contrast light-on-dark receipt polarity without inverting light paper or low contrast',()=>{
 expect(receiptNeedsInversion(fixture(25,190))).toBe(true)
 expect(receiptNeedsInversion(fixture(240,25))).toBe(false)
 expect(receiptNeedsInversion(fixture(35,55))).toBe(false)
 expect(receiptNeedsInversion(fixture(25,255,1))).toBe(false)
})
