import {describe,expect,it,vi} from 'vitest'
import {mapOffNutrition} from './offNutrition'
import {createOffClient,mapOffProduct} from './off'

const declared=(value:unknown,unit='g',extra:Record<string,unknown>={})=>({value,unit,...extra})
const set=(nutrients:Record<string,unknown>,extra:Record<string,unknown>={})=>({
  source:'packaging',preparation:'as_sold',per:'100g',per_quantity:100,per_unit:'g',nutrients,...extra,
})
const modern=(...sets:unknown[])=>({nutrition:{input_sets:sets}})
const evaluate=(product:Record<string,unknown>,packageUnit?:'g'|'ml')=>{
  const missing:string[]=[],ambiguous:string[]=[]
  return {...mapOffNutrition(product,packageUnit,missing,ambiguous),missing,ambiguous}
}
describe('explicit v3.6 nutrition input sets',()=>{
  it('maps observed Milka Choco cookie 7622202209994 independently of missing package, no invented values',async()=>{
    const actual={
      code:'7622202209994',status:'success',result:{id:'product_found'},product:{
        code:'7622202209994',product_name_ru:'Choco cookie',product_name:'Choco cookie',brands:'Milka',
        nutrition:{
          aggregated_set:{per:'100g',preparation:'as_sold',nutrients:{'energy-kcal':declared(496,'kcal',{source:'packaging',source_per:'100g',value_computed:495.6})}},
          input_sets:[set({
            'energy-kcal':declared(496,'kcal',{value_computed:495.6,value_string:'496'}),
            'energy-kj':{unit:'kJ',value_computed:2076.3},
            carbohydrates:declared(63),fat:declared(24),proteins:declared(6.9),
          })],
        },
      },
    }
    const result=mapOffProduct(actual,'07622202209994','2026-12-27T10:00:00.000Z')
    expect(result).toMatchObject({status:'found',draft:{gtin14:'07622202209994',name:'Choco cookie',brand:'Milka',
      nutrition:{basis:'per100g',kcal:496,proteinG:6.9,fatG:24,carbsG:63},
      missing:['Состав','Размер и единица упаковки'],ambiguous:[],provenance:{sourceId:'7622202209994'}}})
    if(result.status!=='found')throw new Error(result.reason)
    expect(result.draft.packageQty).toBeUndefined();expect(result.draft.packageUnit).toBeUndefined()
    expect(result.draft.unconfirmedNutrition).toBeUndefined()
    const fetcher=vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(actual),{headers:{'Content-Type':'application/json'}}))
    const lookup=createOffClient({fetcher,now:()=>Date.parse('2026-12-27T10:00:00.000Z')})
    expect(await lookup('07622202209994')).toEqual(result)
    expect(fetcher).toHaveBeenCalledTimes(1)
    const url=new URL(String(fetcher.mock.calls[0]?.[0]))
    expect(url.origin+url.pathname).toBe('https://world.openfoodfacts.org/api/v3.6/product/7622202209994.json')
    expect(url.searchParams.get('fields')?.split(',')).toContain('nutrition')

  })
  it('respects explicit 100ml basis and package-independent units including real zero',()=>{
    const d=evaluate(modern(set({'energy-kj':declared(418.4,'kJ'),proteins:declared(700,'mg'),fat:declared(0),carbohydrates:declared(2)},
      {per:'100ml',per_quantity:100,per_unit:'ml'})),'g')
    expect(d.nutrition).toMatchObject({basis:'per100ml',fatG:0,carbsG:2});expect(d.nutrition?.proteinG).toBeCloseTo(.7)
    expect(d.nutrition?.kcal).toBeCloseTo(100);expect(d.ambiguous).toEqual([])
  })
  it('accepts explicit per tag even if computed redundant per metadata absent',()=>{
    const d=evaluate(modern(set({proteins:declared(5)},{per_quantity:undefined,per_unit:undefined})))
    expect(d.nutrition).toEqual({basis:'per100g',kcal:null,proteinG:5,fatG:null,carbsG:null})
  })
  it('merges only consistent explicit same-basis packaging/manufacturer values',()=>{
    const d=evaluate(modern(set({proteins:declared(6),fat:declared(3)}),set({proteins:declared(6000,'mg'),carbohydrates:declared(12)},{source:'manufacturer'})))
    expect(d.nutrition).toEqual({basis:'per100g',kcal:null,proteinG:6,fatG:3,carbsG:12})
    expect(d.ambiguous).toEqual([]);expect(d.missing).toEqual(['Калорийность'])
  })
  it('rejects contradictory fields without silently picking first set; retains safe partial fields',()=>{
    const d=evaluate(modern(set({proteins:declared(6),fat:declared(3)}),set({proteins:declared(8),fat:declared(3)},{source:'manufacturer'})))
    expect(d.nutrition).toEqual({basis:'per100g',kcal:null,proteinG:null,fatG:3,carbsG:null})
    expect(d.missing).toContain('Белки');expect(d.ambiguous.join(' ')).toContain('Белки')
  })
  it('does not merge explicit conflicting bases or downgrade to legacy guess',()=>{
    const d=evaluate({...modern(set({proteins:declared(6)}),set({fat:declared(3)},{per:'100ml',per_unit:'ml'})),nutrition_data_per:'100g',nutriments:{proteins_100g:8}},'g')
    expect(d.nutrition).toBeUndefined();expect(d.unconfirmedNutrition).toBeUndefined();expect(d.ambiguous.join(' ')).toContain('разные базы')
  })
  it('prefers direct kcal, allows label rounding, and rejects material kcal/kJ contradictions',()=>{
    const ok=evaluate(modern(set({'energy-kcal':declared(496,'kcal'),'energy-kj':declared(2076,'kJ')})))
    expect(ok.nutrition?.kcal).toBe(496);expect(ok.ambiguous).toEqual([])
    const bad=evaluate(modern(set({'energy-kcal':declared(496,'kcal'),'energy-kj':declared(1500,'kJ'),fat:declared(0)})))
    expect(bad.nutrition?.kcal).toBeNull();expect(bad.nutrition?.fatG).toBe(0)
    expect(bad.ambiguous.join(' ')).toContain('Калорийность')
  })
  it.each([
    {source:'estimate'}, {source:'unknown'}, {preparation:'prepared'}, {per:'serving',per_quantity:30}, {per_unit:'ml'}, {per_quantity:50}, {per:'1kg'},
  ])('never imports unsuitable set, even with plausible legacy fields %j',extra=>{
    const d=evaluate({
      ...modern(set({proteins:declared(10),fat:declared(0)},extra)),
      nutrition_data_per:'100g',nutriments:{proteins_100g:10},
    },'g')
    expect(d.nutrition).toBeUndefined();expect(d.unconfirmedNutrition).toBeUndefined();expect(d.ambiguous.length).toBeGreaterThan(0)
  })
  it('does not treat untrusted aggregate, modifiers, wrong units or computed-only values as label facts',()=>{
    const aggregate=evaluate({nutrition:{aggregated_set:{per:'100g',preparation:'as_sold',nutrients:{proteins:declared(12,'g',{source:'estimate'})}}}})
    expect(aggregate.nutrition).toBeUndefined()
    const mixed=evaluate(modern(set({
      proteins:declared(5,'g',{source:'estimate'}),fat:declared(-1),
      carbohydrates:declared(3,'g',{modifier:'<'}),'energy-kcal':{unit:'kcal',value_computed:496},'energy-kj':declared(0,'kJ'),
    })))
    expect(mixed.nutrition).toEqual({basis:'per100g',kcal:0,proteinG:null,fatG:null,carbsG:null})
    expect(evaluate(modern(set({proteins:declared(10,'ml')}))).nutrition).toBeUndefined()
    expect(evaluate(modern(set({'energy-kcal':declared(4,'kJ')}))).nutrition).toBeUndefined()
    expect(evaluate(modern(set({proteins:declared(8,'g',{source_per:'serving'})}))).nutrition).toBeUndefined()
  })
  it('honors explicit no-nutrition flag',()=>{
    const d=evaluate({...modern(set({fat:declared(0)})),no_nutrition_data:'on'})
    expect(d.nutrition).toBeUndefined();expect(d.unconfirmedNutrition).toBeUndefined();expect(d.missing).toEqual(['КБЖУ'])
  })
})
describe('legacy basis not silently inferred',()=>{
  const legacy={nutriments:{'energy-kcal_100g':0,proteins_100g:6.9,fat_100g:24,carbohydrates_100g:63}}
  it.each([[undefined,undefined],['100g',undefined],['100g','ml'],[null,'g']] as const)('preserves only unconfirmed values (%s, %s)',(per,unit)=>{
    const d=evaluate({...legacy,nutrition_data_per:per},unit)
    expect(d.nutrition).toBeUndefined()
    expect(d.unconfirmedNutrition).toEqual({kcal:0,proteinG:6.9,fatG:24,carbsG:63})
    expect(d.ambiguous.join(' ')).toContain('не подтверждена база')
  })
  it('does not surface serving/prepared-only numbers as per-100 candidate',()=>{
    expect(evaluate({...legacy,nutrition_data_per:'serving'}).unconfirmedNutrition).toBeUndefined()
    expect(evaluate({nutriments:{proteins_serving:6,'energy-kcal_prepared_100g':400}}).unconfirmedNutrition).toBeUndefined()
  })
  it('keeps legacy explicit compatible nutrition backwards-compatible, no duplicate candidate',()=>{
    expect(evaluate({...legacy,nutrition_data_per:'100g'},'g')).toMatchObject({nutrition:{basis:'per100g',kcal:0,proteinG:6.9,fatG:24,carbsG:63}})
    expect(evaluate({...legacy,nutrition_data_per:'100ml'},'ml').unconfirmedNutrition).toBeUndefined()
  })
})
