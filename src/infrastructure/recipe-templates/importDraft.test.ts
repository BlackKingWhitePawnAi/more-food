import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {parseStarterCatalog} from '../../domain/recipe-templates'
import {starterTemplateImportDraft} from './importDraft'
import type {Ingredient} from '../../domain/catalogue/types'
const data=parseStarterCatalog(JSON.parse(readFileSync(new URL('../../../public/data/unitools-recipes-v2.json',import.meta.url),'utf8')))
const carbonara=data.recipes.find(t=>t.slug==='spaghetti-carbonara')!
const ingredient=(id:string,name:string,baseUnit:Ingredient['baseUnit'],aliases:string[]=[]):Ingredient=>({id,name,nameNormalized:name.toLowerCase(),baseUnit,aliases,source:'manual'})
it('proposes only exact compatible ingredient names or aliases, no products or guessed conversions',()=>{
  const draft=starterTemplateImportDraft(carbonara,[ingredient('pasta','Макароны','g',['Спагетти']),ingredient('egg','Яичные желтки','g'),ingredient('salt','Соль для воды','g')])
  expect(draft.items[0]).toMatchObject({ingredientId:'pasta',amount:200,unit:'g',matchStatus:'exact'})
  expect(draft.items[2]).toMatchObject({candidateIds:['egg'],amount:3,unit:'pcs'})
  expect(draft.items[2]?.ingredientId).toBeUndefined()
  expect(draft.items[5]).toMatchObject({amount:1,unit:'tsp'})
  expect(draft.items[6]).toMatchObject({amount:null,unit:'unknown',rawText:expect.stringContaining('по вкусу')})
  expect(draft.items.every(row=>!row.productId&&row.productCandidateIds.length===0)).toBe(true)
  expect(draft.items.every(row=>draft.rawText.slice(row.span.start,row.span.end)===row.rawText)).toBe(true)
  expect(draft.notes).toContain('CC BY-SA 4.0')
})
it('does not choose among ambiguous exact aliases',()=>{
  const draft=starterTemplateImportDraft(carbonara,[ingredient('a','Спагетти','g'),ingredient('b','Паста','g',['спагетти'])])
  expect(draft.items[0]).toMatchObject({candidateIds:['a','b'],matchStatus:'ambiguous'})
  expect(draft.items[0]?.ingredientId).toBeUndefined()
})
