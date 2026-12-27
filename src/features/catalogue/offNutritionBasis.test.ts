import {describe,expect,it} from 'vitest'
import type {OffDraft} from '../../infrastructure/scanner/off'
import {applyUnconfirmedOffNutrition,initialProductState,mergeLabel} from './productDraftMerge'

const candidate={kcal:496,proteinG:6.9,fatG:0,carbsG:null}
const off:OffDraft={
  gtin14:'07622202209994',name:'Cookie',unconfirmedNutrition:candidate,
  provenance:{source:'off',sourceId:'7622202209994',sourceUrl:'https://world.openfoodfacts.org/product/7622202209994',retrievedAt:'2026-01-01T00:00:00.000Z',license:'ODbL 1.0 / DbCL 1.0'},
  missing:[],ambiguous:['База КБЖУ'],
}
describe('explicit confirmation of unverified OFF nutrition basis',()=>{
  it('does not prefill raw values in initial form, but explicit choice preserves zero and unknown',()=>{
    const initial=initialProductState(undefined,off)
    expect(initial.values).toMatchObject({kcal:'',proteinG:'',fatG:'',carbsG:''})
    expect(initial.sources.kcal).toBeUndefined()
    const confirmed=applyUnconfirmedOffNutrition(initial,candidate,'per100ml')!
    expect(confirmed.values).toMatchObject({basis:'per100ml',kcal:'496',proteinG:'6.9',fatG:'0',carbsG:''})
    expect(confirmed.sources).toMatchObject({basis:'manual',kcal:'off',proteinG:'off',fatG:'off'})
    expect(confirmed.sources.carbsG).toBeUndefined()
    expect(initial.values.fatG).toBe('')
  })
  it('fills only blanks on a verified matching label basis and keeps existing sources',()=>{
    const initial=initialProductState(undefined,off)
    const reviewed=mergeLabel(initial,{name:'Cookie',net:{value:100,unit:'g'},warnings:[],rawFront:'',rawBack:'',nutrition:{basis:'per100g',kcal:500,proteinG:null,fatG:null,carbsG:55}},'packaged',false,false).state
    const merged=applyUnconfirmedOffNutrition(reviewed,candidate,'per100g')!
    expect(merged.values).toMatchObject({basis:'per100g',kcal:'500',proteinG:'6.9',fatG:'0',carbsG:'55'})
    expect(merged.sources).toMatchObject({basis:'label',kcal:'label',proteinG:'off',fatG:'off',carbsG:'label'})
  })
  it('never mixes different known bases without explicit whole-set replacement',()=>{
    const state=applyUnconfirmedOffNutrition(initialProductState(undefined,off),candidate,'per100g')!
    const second={kcal:null,proteinG:3,fatG:4,carbsG:2}
    expect(applyUnconfirmedOffNutrition(state,second,'per100ml')).toBeUndefined()
    const replaced=applyUnconfirmedOffNutrition(state,second,'per100ml',true)!
    expect(replaced.values).toMatchObject({basis:'per100ml',kcal:'',proteinG:'3',fatG:'4',carbsG:'2'})
    expect(replaced.sources.kcal).toBeUndefined()
    expect(replaced.sources).toMatchObject({basis:'manual',proteinG:'off',fatG:'off',carbsG:'off'})
  })
})
