import {describe,expect,it} from 'vitest'
import {actualNutritionForDay,dayNutrientProgress,progressForDay} from './dayProgress'
import type {CorrectableMeal} from './actualCorrection'
import type {NutrientTotal,NutritionTotals} from './index'

const complete=(known:number,estimated=false):NutrientTotal=>({known,status:'complete',knownItems:1,missingItems:0,estimated})
const unknown:NutrientTotal={known:0,status:'unknown',knownItems:0,missingItems:1,estimated:false}
const nutrition=(kcal:number):NutritionTotals=>({kcal:complete(kcal),proteinG:complete(80),fatG:complete(50),carbsG:complete(200)})
const day='2026-12-28'
describe('day ration progress',()=>{
  it('uses exact quantities, clamps the ring and handles remaining, excess and explicit zero',()=>{
    expect(dayNutrientProgress(complete(1350),2000)).toMatchObject({actual:1350,target:2000,ratio:.675,difference:650,over:false})
    expect(dayNutrientProgress(complete(2300),2000)).toMatchObject({actual:2300,target:2000,ratio:1,difference:-300,over:true})
    expect(dayNutrientProgress(complete(0),2000)).toMatchObject({actual:0,ratio:0,difference:2000})
    const result=progressForDay(nutrition(1350),{kcal:2000,proteinG:120,fatG:40,carbsG:250})
    expect(result.proteinG.ratio).toBe(80/120)
    expect(result.fatG).toMatchObject({ratio:1,over:true,difference:-10})
    expect(result.carbsG.ratio).toBe(.8)
  })
  it('never fills missing nutrients as zero or shows an exact remaining balance for an incomplete day',()=>{
    expect(dayNutrientProgress(unknown,2000)).toMatchObject({actual:null,ratio:null,difference:null,knownDifference:2000,incomplete:true})
    const partial={...complete(600,true),status:'partial' as const,missingItems:1}
    expect(dayNutrientProgress(partial,2000)).toMatchObject({actual:600,ratio:.3,difference:null,knownDifference:1400,estimated:true,incomplete:true})
    for(const target of [undefined,0,-2,NaN,Infinity])expect(dayNutrientProgress(complete(123),target)).toMatchObject({actual:123,ratio:null,difference:null})
    expect(dayNutrientProgress(undefined,2000)).toMatchObject({actual:null,ratio:null,difference:null,knownDifference:2000})
    expect(dayNutrientProgress({...partial,known:2400},2000)).toMatchObject({difference:null,knownDifference:-400,over:true})
  })
  it('empty recorded day is zero, but a wholly unknown fact remains unknown',()=>{
    expect(actualNutritionForDay([],day)?.kcal).toMatchObject({known:0,status:'complete'})
    const meal:CorrectableMeal={id:'unknown',date:day,status:'cooked',cookServings:0,eatServings:1,recipeId:'r',snapshot:{items:[],servings:1,perServing:{...nutrition(0),kcal:unknown}}}
    expect(actualNutritionForDay([meal],day)?.kcal.status).toBe('unknown')
  })
  it('counts factual date once, excludes future plan, cooking only, skips and voided restaurant facts',()=>{
    const meal:CorrectableMeal={id:'late',date:'2026-12-27',actualDate:day,status:'cooked',cookServings:2,eatServings:1,recipeId:'r',snapshot:{items:[],servings:2,perServing:nutrition(1350)}}
    const meals:CorrectableMeal[]=[meal,{...meal,id:'plan',date:day,status:'planned'},{...meal,id:'skipped',status:'skipped'},
      {...meal,id:'cook-only',eatServings:0},{id:'void',date:day,actualDate:day,status:'cooked',recipeId:'r',snapshot:meal.snapshot,cookServings:0,eatServings:1,restaurant:{venueId:'v',creation:{date:day,servings:1,revision:'r'},voidedAt:'2026-12-28T12:00:00.000Z'}}]
    expect(actualNutritionForDay(meals,day)?.kcal.known).toBe(1350)
    expect(actualNutritionForDay(meals,'2026-12-27')?.kcal.known).toBe(0)
  })
  it('uses audited effective nutrition, not mutable catalogue or planned snapshot',()=>{
    const meal:CorrectableMeal={id:'corrected',date:day,actualDate:day,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,
      snapshot:{items:[{productId:'p',ingredientId:'i',normalizedQty:450000,normalizedUnit:'ml'}],servings:1,perServing:{...nutrition(0),kcal:unknown}},
      actualNutritionCorrection:{context:{productId:'p',ingredientId:'i',quantity:450000,unit:'ml',actualDate:day},
        entries:[{nutrient:'kcal',source:'product',sourceKind:'manual',basis:'per100ml',valuePer100:30,at:'2026-12-28T12:00:00.000Z'}]}}
    expect(actualNutritionForDay([meal],day)?.kcal.known).toBe(135)
    expect(meal.snapshot.perServing.kcal.status).toBe('unknown')
  })
})
