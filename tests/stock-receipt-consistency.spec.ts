import {test} from '@playwright/test'
import {receiptConsistency} from './stock-receipt-consistency-helper'

test.use({locale:'ru-RU',timezoneId:'UTC'})
for(const theme of ['light','dark'] as const)test('purchase and home receipt share stable compact geometry, '+theme,async({page})=>{
 test.setTimeout(90_000)
 await receiptConsistency(page,'ru',theme)
})
