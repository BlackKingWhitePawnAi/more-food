import {test} from '@playwright/test'
import {receiptConsistency} from './stock-receipt-consistency-helper'

test.use({locale:'en-US',timezoneId:'UTC'})
for(const theme of ['light','dark'] as const)test('English purchase/home receipt shares stable compact geometry, '+theme,async({page})=>{
 test.setTimeout(90_000)
 await receiptConsistency(page,'en',theme)
})
