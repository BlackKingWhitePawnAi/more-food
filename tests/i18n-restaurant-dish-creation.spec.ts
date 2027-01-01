import {test} from '@playwright/test'
import {emptyRestaurantFlow} from './restaurant-dish-creation-helper'

test.use({locale:'en-US'})
test('English production restaurant consumption creates a venue and dish from empty catalogue, retaining parent draft',async({page,isMobile})=>{
 test.setTimeout(90000)
 await emptyRestaurantFlow(page,isMobile,'en')
})
