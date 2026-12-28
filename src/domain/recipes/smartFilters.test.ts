import {describe,it,expect} from 'vitest'
import {matchesSmartRecipe} from './smartFilters'
describe('smart recipe filters',()=>{
 it('categories OR, nutrients AND; estimates allowed, unknown excluded',()=>{
  const facts={category:'lunch' as const,kcal:{known:500,status:'complete' as const,estimated:true},proteinG:{known:25,status:'complete' as const,estimated:false}}
  expect(matchesSmartRecipe(facts,['breakfast','lunch'],['light','protein'])).toBe(true)
  expect(matchesSmartRecipe(facts,['breakfast'],['light'])).toBe(false)
  expect(matchesSmartRecipe({...facts,kcal:{...facts.kcal,status:'partial'}},[],['light'])).toBe(false)
  expect(matchesSmartRecipe({...facts,proteinG:{...facts.proteinG,status:'partial'}},[],['protein'])).toBe(false)
  expect(matchesSmartRecipe(facts,[],['meatless'])).toBe(false)
  expect(matchesSmartRecipe(facts,[],['quick'])).toBe(false)
  expect(matchesSmartRecipe({...facts,meatless:true,minutes:30},[],['meatless','quick'])).toBe(true)
 })
})
