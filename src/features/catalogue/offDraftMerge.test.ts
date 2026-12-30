import {describe,expect,it} from 'vitest'
import {createTranslator} from '../../i18n/translate'
import {renderMessage} from '../../i18n/message'
import type { Ingredient } from '../../domain/catalogue/types'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { initialProductState,mergeOffDraft,renderConflictValue,type OffDraftMergeOptions,type ProductDraftState } from './productDraftMerge'

const gtin='04006381333931',raw='4006381333931'
const off:OffDraft={
  gtin14:gtin,name:'Товар OFF',brand:'Марка OFF',composition:'Состав OFF',packageQty:500000,packageUnit:'g',
  nutrition:{basis:'per100g',kcal:300,proteinG:6.9,fatG:0,carbsG:null},
  provenance:{source:'off',sourceId:raw,sourceUrl:'https://world.openfoodfacts.org/product/'+raw,retrievedAt:'2026-12-27T10:00:00.000Z',license:'ODbL 1.0 / DbCL 1.0'},
  missing:[],ambiguous:[],
}
const opts:OffDraftMergeOptions={requestedGtin:gtin,mode:'packaged',unitChosen:false,basisChosen:false}
const blank=()=>initialProductState(undefined,undefined,undefined,raw)
const withValues=(values:Partial<ProductDraftState['values']>,sources:ProductDraftState['sources']={}):ProductDraftState=>({
  values:{...blank().values,...values},sources,
})
const merge=(state:ProductDraftState=blank(),draft:OffDraft=off,options:Partial<OffDraftMergeOptions>={})=>{
  const result=mergeOffDraft(state,draft,{...opts,...options})
  if(!result.ok)throw new Error(result.reason)
  return result
}
const ingredient=(baseUnit:Ingredient['baseUnit'],extras:Partial<Ingredient>={}):Ingredient=>({
  id:'i1',name:'Ингредиент',nameNormalized:'ингредиент',baseUnit,aliases:[],source:'manual',...extras,
})

describe('explicit OFF merge into existing product form',()=>{
  it('fills blank fields and valid zero, preserves raw GTIN and unrelated values',()=>{
    const state=withValues({gtin:gtin,step:'25',shelfLife:'9'})
    const result=merge(state)
    expect(result.state.values).toMatchObject({gtin,name:off.name,brand:off.brand,composition:off.composition,qty:'500',unit:'g',step:'25',shelfLife:'9',
      basis:'per100g',kcal:'300',proteinG:'6.9',fatG:'0',carbsG:''})
    expect(result.state.sources).toEqual({name:'off',brand:'off',composition:'off',package:'off',basis:'off',kcal:'off',proteinG:'off',fatG:'off'})
    expect(result.provenance).toEqual(off.provenance)
    expect(result.conflicts).toEqual([]);expect(result.unconfirmedNutrition).toBeUndefined()
    expect(state.values.name).toBe('');expect(state.sources).toEqual({})
  })
  it('keeps manual values and source, exposes differences explicitly without overwriting; equal numerical spelling is not conflict',()=>{
    const state=withValues({name:'Своё название',brand:'Марка OFF',qty:'500.0',unit:'g',kcal:'0',proteinG:'6.90',fatG:'',carbsG:'38',step:'12',shelfLife:'0'},
      {name:'manual',brand:'label',package:'manual',basis:'label',kcal:'manual',proteinG:'label',carbsG:'manual'})
    const result=merge(state,off,{unitChosen:true,basisChosen:true})
    expect(result.state.values).toMatchObject({name:'Своё название',brand:'Марка OFF',qty:'500.0',kcal:'0',proteinG:'6.90',fatG:'0',carbsG:'38',composition:'Состав OFF',step:'12',shelfLife:'0'})
    expect(result.state.sources).toEqual({...state.sources,composition:'off',fatG:'off'})
    expect(result.conflicts.map(c=>c.field)).toEqual(['name','kcal'])
    expect(result.conflicts.every(c=>c.source==='off'&&c.expectedGtin14===gtin)).toBe(true)
    const chosen=result.conflicts.find(c=>c.field==='kcal')!.apply(result.state)
    expect(chosen.values.kcal).toBe('300');expect(chosen.sources.kcal).toBe('off')
    expect(chosen.values.name).toBe('Своё название');expect(chosen.sources.name).toBe('manual')
    expect(result.state.values.kcal).toBe('0')
  })
  it('only explicitly replaces a different package quantity/unit as a pair',()=>{
    const state=withValues({qty:'700',unit:'ml'},{package:'label'})
    const r=merge(state,off,{unitChosen:true})
    expect(r.state.values).toMatchObject({qty:'700',unit:'ml'})
    const conflict=r.conflicts.find(c=>c.field==='package')!
    const changed=conflict.apply(r.state)
    expect(changed.values).toMatchObject({qty:'500',unit:'g'})
    expect(changed.sources.package).toBe('off')
    const explicitUnit=merge(withValues({unit:'ml'}),off,{unitChosen:true})
    expect(explicitUnit.state.values).toMatchObject({unit:'ml',qty:''})
    expect(explicitUnit.conflicts.some(c=>c.field==='package')).toBe(true)
  })
  it('does not impose incompatible package or a package on loose items; accepts explicit conversion factor',()=>{
    const liquid:OffDraft={...off,packageUnit:'ml',packageQty:1000000}
    const incompatible=merge(blank(),liquid,{ingredient:ingredient('g')})
    expect(incompatible.state.values.qty).toBe('');expect(incompatible.state.values.unit).toBe('g')
    expect(incompatible.conflicts.some(c=>c.field==='package')).toBe(false)
    expect(incompatible.warnings.join(' ')).toContain('ингредиенту')
    expect(merge(blank(),liquid,{ingredient:ingredient('g',{densityGPerMl:1.03})}).state.values).toMatchObject({qty:'1000',unit:'ml'})
    const loose=merge(withValues({qty:'123',unit:'pcs',step:'2'}),liquid,{mode:'loose',unitChosen:true,ingredient:ingredient('pcs')})
    expect(loose.state.values).toMatchObject({qty:'123',unit:'pcs',step:'2'})
    expect(loose.state.sources.package).toBeUndefined()
    expect(loose.warnings.join(' ')).toContain('развес')
  })
  it('basis conflict is one whole-set explicit replacement, clearing incompatible unknown fields',()=>{
    const state=withValues({basis:'per100ml',kcal:'50',proteinG:'1',fatG:'2',carbsG:'4'},{basis:'manual',kcal:'manual',proteinG:'label',fatG:'manual',carbsG:'label'})
    const r=merge(state,off,{basisChosen:true})
    expect(r.state.values).toMatchObject({basis:'per100ml',kcal:'50',proteinG:'1',fatG:'2',carbsG:'4'})
    expect(r.conflicts.map(c=>c.field)).toEqual(['basis'])
    const chosen=r.conflicts[0]!.apply(r.state)
    expect(chosen.values).toMatchObject({basis:'per100g',kcal:'300',proteinG:'6.9',fatG:'0',carbsG:''})
    expect(chosen.sources).toMatchObject({basis:'off',kcal:'off',proteinG:'off',fatG:'off'})
    expect(chosen.sources.carbsG).toBeUndefined()
    const emptyChosen=merge(withValues({basis:'per100ml'}),off,{basisChosen:true})
    expect(emptyChosen.state.values.kcal).toBe('');expect(emptyChosen.conflicts.some(c=>c.field==='basis')).toBe(true)
  })
  it('does not claim OFF as basis origin if that basis was already chosen',()=>{
    const explicit=withValues({basis:'per100g',kcal:'300'},{basis:'manual',kcal:'manual'})
    const r=merge(explicit,off,{basisChosen:true})
    expect(r.state.sources).toMatchObject({basis:'manual',kcal:'manual',proteinG:'off',fatG:'off'})
    expect(merge(withValues({basis:'per100g'}),off,{basisChosen:true}).state.sources.basis).toBeUndefined()
  })
  it('unconfirmed raw legacy values are returned separately; basis/nutrients untouched',()=>{
    const candidate={kcal:0,proteinG:6.9,fatG:null,carbsG:63}
    const state=withValues({kcal:'18',basis:'per100ml'},{kcal:'manual',basis:'manual'})
    const r=merge(state,{...off,nutrition:undefined,unconfirmedNutrition:candidate},{basisChosen:true})
    expect(r.state.values).toMatchObject({basis:'per100ml',kcal:'18',proteinG:'',fatG:'',carbsG:''})
    expect(r.state.sources).toMatchObject({basis:'manual',kcal:'manual'})
    expect(r.state.sources.proteinG).toBeUndefined()
    expect(r.unconfirmedNutrition).toEqual(candidate);expect(r.unconfirmedNutrition).not.toBe(candidate)
    expect(r.conflicts.some(c=>c.field==='basis')).toBe(false)
  })
  it('rejects wrong/stale/invalid GTIN and unverifiable OFF provenance without modifying draft',()=>{
    const state=blank()
    const attempts=[
      mergeOffDraft(state,off,{...opts,requestedGtin:'96385074'}),
      mergeOffDraft(withValues({gtin:'96385074'}),off,opts),
      mergeOffDraft(withValues({gtin:''}),off,opts),
      mergeOffDraft(state,{...off,gtin14:'00000096385074'},opts),
      mergeOffDraft(state,{...off,provenance:{...off.provenance,sourceUrl:'https://example.test/product/'+raw}},opts),
      mergeOffDraft(state,{...off,provenance:{...off.provenance,sourceId:'96385074',sourceUrl:'https://world.openfoodfacts.org/product/96385074'}},opts),
    ]
    expect(attempts.every(result=>!result.ok)).toBe(true)
    expect(state.values.name).toBe('');expect(state.sources).toEqual({})
  })
  it('preserves association of retained OFF fields; cannot relabel values from another GTIN',()=>{
    const previous={...off.provenance,sourceId:'96385074',sourceUrl:'https://world.openfoodfacts.org/product/96385074'}
    const state=withValues({name:'Ранее получено'},{name:'off'})
    expect(mergeOffDraft(state,off,{...opts,priorOffProvenance:previous}).ok).toBe(false)
    expect(mergeOffDraft(state,off,opts).ok).toBe(false)
    expect(merge(state,off,{priorOffProvenance:off.provenance}).state.values.name).toBe('Ранее получено')
    expect(merge(withValues({name:'Ручное'},{name:'manual'}),off,{priorOffProvenance:previous}).provenance.sourceId).toBe(raw)
  })
  it('deferred conflict choices cannot change edited GTIN or mix a changed basis',()=>{
    const r=merge(withValues({name:'Своё',kcal:'42'},{name:'manual',kcal:'manual',basis:'manual'}),off,{basisChosen:true})
    const name=r.conflicts.find(c=>c.field==='name')!
    const kcal=r.conflicts.find(c=>c.field==='kcal')!
    const changedGtin={...r.state,values:{...r.state.values,gtin:'96385074'}}
    expect(name.apply(changedGtin)).toBe(changedGtin)
    const changedBasis:ProductDraftState={...r.state,values:{...r.state.values,basis:'per100ml'}}
    expect(kcal.apply(changedBasis)).toBe(changedBasis)
    expect(name.apply(r.state).values.name).toBe('Товар OFF')
  })
})

it('projects OFF warnings and rejections from the same stable messages as exact legacy text',()=>{
  const ru=createTranslator('ru'),en=createTranslator('en')
  const invalid=mergeOffDraft(blank(),off,{...opts,requestedGtin:'96385074'})
  const prior=mergeOffDraft(withValues({name:'original'},{name:'off'}),off,opts)
  expect(invalid.ok).toBe(false);expect(prior.ok).toBe(false)
  if(invalid.ok||prior.ok)throw new Error('Expected both merges to be rejected')
  expect(invalid.reason).toBe('Штрихкод изменился или не совпадает с результатом Open Food Facts. Выполните поиск для текущего штрихкода.')
  expect(prior.reason).toBe('В карточке остались данные Open Food Facts для другого штрихкода. Проверьте их перед новым поиском.')
  expect(renderMessage(ru,invalid.reasonMessage)).toBe(invalid.reason)
  expect(renderMessage(ru,prior.reasonMessage)).toBe(prior.reason)
  expect(renderMessage(en,invalid.reasonMessage)).toBe('The barcode changed or does not match the Open Food Facts result. Search for the current barcode.')
  expect(renderMessage(en,prior.reasonMessage)).toBe('The card still contains Open Food Facts data for another barcode. Check the data before searching again.')
  const scenarios=[
    [merge(blank(),off,{mode:'loose'}),'Размер упаковки Open Food Facts не перенесён: выбран товар на развес.','Open Food Facts package size was not imported: the product is sold loose.'],
    [merge(blank(),{...off,packageQty:0}),'Размер упаковки Open Food Facts требует проверки по этикетке.','Check the Open Food Facts package size against the label.'],
    [merge(blank(),{...off,packageUnit:'ml'},{ingredient:ingredient('g')}),'Единица упаковки Open Food Facts не соответствует выбранному ингредиенту. Укажите подходящую фасовку.','The Open Food Facts packaging unit does not match the selected ingredient. Specify compatible packaging.'],
  ] as const
  for(const [result,legacy,english] of scenarios){
    expect(result.warnings).toEqual([legacy])
    expect(result.warningMessages.map(w=>renderMessage(ru,w))).toEqual(result.warnings)
    expect(result.warningMessages.map(w=>renderMessage(en,w))).toEqual([english])
  }
  const state=withValues({name:'Своё название',qty:'500,5',unit:'ml',basis:'per100ml',kcal:'1.0'},{name:'manual',package:'manual',basis:'manual',kcal:'manual'})
  const result=merge(state,off,{unitChosen:true,basisChosen:true})
  const name=result.conflicts.find(c=>c.field==='name')!
  const pack=result.conflicts.find(c=>c.field==='package')!
  const basis=result.conflicts.find(c=>c.field==='basis')!
  expect(renderConflictValue(en,name,'proposed')).toBe(off.name)
  expect(renderConflictValue(en,pack,'current')).toBe('500,5 ml')
  expect(renderConflictValue(en,basis,'current')).toBe('per 100 ml; kcal: 1.0; Protein, g: unknown; Fat, g: unknown; Carbs, g: unknown')
  expect(renderConflictValue(ru,basis,'proposed')).toBe(basis.proposed)
  expect(basis.proposed).toBe('на 100 г; ккал: 300; Белки, г: 6.9; Жиры, г: 0; Углеводы, г: неизвестно')
  expect(result.state.values).toMatchObject({name:state.values.name,qty:state.values.qty,unit:state.values.unit,basis:state.values.basis,kcal:state.values.kcal})
  expect(result.provenance).toEqual(off.provenance)
})
