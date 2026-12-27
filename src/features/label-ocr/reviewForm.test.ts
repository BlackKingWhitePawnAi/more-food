import { expect, it } from 'vitest'
import { parseLabel, validateReviewedLabel } from '../../domain/label/parser'
import { readReviewForm, reviewRequirements } from './reviewForm'
const values=(fields:Record<string,string>)=>{const data=new FormData();for(const [k,v] of Object.entries(fields))data.set(k,v);return data}
it('highlights all required and conditional fields, but not unknown optional nutrients',()=>{
  const draft=parseLabel('')
  const first=readReviewForm(values({netUnit:'g',servingUnit:'g',kcal:'-1'}),draft)
  expect(first.errors).toMatchObject({name:expect.any(String),'нетто':expect.any(String),basis:expect.any(String),kcal:expect.any(String),confirmed:expect.any(String)})
  expect(first.errors['размер порции']).toBeUndefined()
  expect(first.errors.proteinG).toBeUndefined()
  const data=values({name:'Тест','нетто':'100',netUnit:'g',servingUnit:'g',confirmed:'on',basis:'perServing',proteinG:'0'})
  expect(reviewRequirements(data)).toEqual({hasNutrition:true,needsServing:true})
  expect(readReviewForm(data,draft).errors['размер порции']).toBeTruthy()
  data.set('размер порции','25')
  const ready=readReviewForm(data,draft)
  expect(ready.errors).toEqual({})
  expect(validateReviewedLabel(ready.updated).nutrition).toEqual({basis:'per100g',kcal:null,proteinG:0,fatG:null,carbsG:null})
})
