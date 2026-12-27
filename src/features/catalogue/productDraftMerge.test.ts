import {describe,expect,it} from 'vitest'
import {initialProductState,mergeLabel,safeOffProductLink} from './productDraftMerge'
import type { LabelReviewDraft } from '../label-ocr/LabelOcrDialog'
import type {OffDraft} from '../../infrastructure/scanner/off'

const off:OffDraft={
  gtin14:'04006381333931',name:'OFF',packageQty:500000,packageUnit:'g',
  nutrition:{basis:'per100g',kcal:300,proteinG:null,fatG:0,carbsG:null},
  provenance:{source:'off',sourceId:'4006381333931',sourceUrl:'https://world.openfoodfacts.org/product/4006381333931',retrievedAt:'2026-01-01T00:00:00.000Z',license:'ODbL 1.0 / DbCL 1.0'},
  missing:[],ambiguous:[],
}
const label:LabelReviewDraft={name:'Этикетка',brand:'Марка',net:{value:750,unit:'g'},warnings:[],rawFront:'',rawBack:'',composition:'Состав',nutrition:{basis:'per100g',kcal:350,proteinG:12,fatG:4,carbsG:null}}
describe('reviewed label merge',()=>{
  it('prefills a readable equivalent GTIN without changing OFF provenance or stored input',()=>{
    const state=initialProductState(undefined,off)
    expect(state.values.gtin).toBe('4006381333931')
    expect(off.gtin14).toBe('04006381333931')
    expect(off.provenance.sourceId).toBe('4006381333931')
    expect(initialProductState(undefined,undefined,undefined,'00036000291452').values.gtin).toBe('036000291452')
    expect(initialProductState().values.gtin).toBe('')
  })
  it('fills only missing values, preserves zero and records source of explicit choices',()=>{
    const initial=initialProductState(undefined,off)
    const result=mergeLabel(initial,label,'packaged',true,true)
    expect(result.state.values).toMatchObject({name:'OFF',qty:'500',unit:'g',brand:'Марка',composition:'Состав',kcal:'300',proteinG:'12',fatG:'0',carbsG:''})
    expect(result.state.sources).toMatchObject({name:'off',package:'off',brand:'label',composition:'label',kcal:'off',proteinG:'label',fatG:'off'})
    expect(result.state.sources.carbsG).toBeUndefined()
    const replace=result.conflicts.find(conflict=>conflict.field==='package')!
    expect(replace.apply(result.state).values).toMatchObject({qty:'750',unit:'g'})
    expect(replace.apply(result.state).sources.package).toBe('label')
    expect(initial.values.qty).toBe('500')
  })
  it('never combines different nutrient bases; explicit replacement clears unknown old values',()=>{
    const initial=initialProductState(undefined,off)
    const result=mergeLabel(initial,{...label,nutrition:{basis:'per100ml',kcal:null,proteinG:2,fatG:null,carbsG:null}},'packaged',true,true)
    expect(result.state.values).toMatchObject({basis:'per100g',kcal:'300',proteinG:'',fatG:'0'})
    const replaced=result.conflicts.find(conflict=>conflict.field==='basis')!.apply(result.state)
    expect(replaced.values).toMatchObject({basis:'per100ml',kcal:'',proteinG:'2',fatG:'',carbsG:''})
    expect(replaced.sources).toMatchObject({basis:'label',proteinG:'label'})
    expect(replaced.sources.kcal).toBeUndefined();expect(replaced.sources.fatG).toBeUndefined()
  })
  it('keeps explicitly selected unit when size is empty, or accepts source pair when not chosen',()=>{
    const initial=initialProductState(undefined,undefined,undefined,'', 'ml')
    const blocked=mergeLabel(initial,label,'packaged',true,false)
    expect(blocked.state.values).toMatchObject({unit:'ml',qty:''})
    expect(blocked.conflicts.some(conflict=>conflict.field==='package')).toBe(true)
    expect(mergeLabel(initial,label,'packaged',false,false).state.values).toMatchObject({unit:'g',qty:'750'})
    expect(mergeLabel(initial,label,'loose',true,false).state.values).toMatchObject({unit:'ml',qty:''})
  })
})

it('only links to verified numeric OFF product URLs from untrusted backup metadata',()=>{
  expect(safeOffProductLink('https://world.openfoodfacts.org/product/4006381333931')).toBe('https://world.openfoodfacts.org/product/4006381333931')
  for(const url of ['https://world.openfoodfacts.org/product/4006381333932','https://world.openfoodfacts.org/product/4006381333931?x=1','https://world.openfoodfacts.org/product/4006381333931#x','https://a@world.openfoodfacts.org/product/4006381333931','https://world.openfoodfacts.org:444/product/4006381333931','https://world.openfoodfacts.org/product/4006381333931/extra','https://example.com/product/4006381333931','javascript:alert(1)'])expect(safeOffProductLink(url)).toBeUndefined()
})
