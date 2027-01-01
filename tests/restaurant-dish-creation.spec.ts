import {test} from '@playwright/test'
import {selectedVenuePlanFlow} from './restaurant-dish-creation-helper'

test('restaurant consumption and plan create dishes in the shared editor, preserve drafts, reject duplicates and never debit stock',async({page,isMobile})=>{
 test.setTimeout(120000)
 await selectedVenuePlanFlow(page,isMobile)
})
