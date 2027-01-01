import {describe,expect,it} from 'vitest'
import type {MealPlanRecord,PlanSnapshot} from '../../infrastructure/planning/types'
import type {NutrientTotal} from '../../domain/nutrition'
import {mealSummary,mealCardMetadata} from './mealSummary'

const n:NutrientTotal={known:20,status:'complete',knownItems:1,missingItems:0,estimated:false}
const snapshot:PlanSnapshot={title:'Тест',servings:4,items:[],perServing:{kcal:n,proteinG:n,fatG:n,carbsG:n}}
const date='2026-12-29'
const recipe={id:'r',recipeId:'recipe',date,snapshot,cookServings:4,eatServings:2,status:'planned'} satisfies MealPlanRecord
describe('ration event summaries',()=>{
  it('keeps a compact category/type and actual quantity beside the status without duplicate status labels',()=>{
    expect(mealCardMetadata({...recipe,status:'cooked',slot:'Обед',snapshot:{...snapshot,category:'lunch'}})).toBe('Обед · 4 порц. · Съедено: 2 порц.')
    expect(mealCardMetadata({...recipe,status:'cooked',eatServings:0})).toBe('4 порц.')
    expect(mealCardMetadata({...recipe,status:'planned',snapshot:{...snapshot,category:'dinner'}})).toBe('Ужин · Приготовить: 4 порц.')
    expect(mealCardMetadata({...recipe,cookServings:0,eatServings:1,status:'cooked',slot:'Перекус',snapshot:{...snapshot,category:'snack'}})).toBe('Перекус · 1 порц.')
    const drink={id:'drink',date,snapshot,cookServings:0,eatServings:1,status:'cooked',directProduct:{lotId:'lot',productId:'p',ingredientId:'i',quantity:2000,unit:'ml'}} satisfies MealPlanRecord
    expect(mealCardMetadata(drink)).toBe('2 мл · товар из запасов')
    expect(mealCardMetadata({...drink,status:'planned'})).toBe('Выпить: 2 мл · товар из запасов')
    expect(mealCardMetadata({id:'outside',date,snapshot,cookServings:0,eatServings:1,status:'cooked',fromOutsideStock:true})).toBe('количество неизвестно · вне запасов')
  })
  it('uses the immutable recorded legacy quantity and does not mark a plan or cook-only batch eaten',()=>{
    expect(mealSummary(recipe)).toBe('Приготовить: 4')
    expect(mealSummary({...recipe,status:'skipped'})).toBe('Приготовить: 4')
    expect(mealSummary({...recipe,status:'cooked',slot:'Обед'})).toBe('Обед · Приготовлено: 4 · Съедено: 2 порц.')
    expect(mealSummary({...recipe,status:'cooked',eatServings:0})).toBe('Приготовлено: 4')
  })
  it('distinguishes planned, skipped and completed portion consumption',()=>{
    const portions={...recipe,cookServings:0,eatServings:1}
    expect(mealSummary(portions)).toBe('Съесть: 1 порц.')
    expect(mealSummary({...portions,status:'skipped'})).toBe('Съесть: 1 порц.')
    expect(mealSummary({...portions,status:'cooked'})).toBe('Съедено: 1 порц.')
    expect(mealSummary({...portions,status:'cooked',immediateBatchConsumption:true})).toBe('Съедено: 1 порц.')
  })
  it('uses the frozen product unit for planned and confirmed goods',()=>{
    for(const unit of ['g','ml','pcs'] as const){
      const row={id:'stock',date,snapshot,cookServings:0,eatServings:1,status:'planned',directProduct:{lotId:'lot',productId:'p',ingredientId:'i',quantity:2000,unit}} satisfies MealPlanRecord
      const amount={g:'2 г',ml:'2 мл',pcs:'2 шт.'}[unit]
      expect(mealSummary(row)).toBe((unit==='ml'?'Выпить':'Съесть')+': '+amount+' · товар из запасов')
      expect(mealSummary({...row,status:'cooked'})).toBe((unit==='ml'?'Выпито':'Съедено')+': '+amount+' · товар из запасов')
    }
  })
  it('preserves external consumption and does not invent unknown quantities',()=>{
    const row={id:'external',date,cookServings:0,eatServings:1,status:'cooked',fromOutsideStock:true,snapshot:{...snapshot,items:[{ingredientId:'i',normalizedQty:50000,normalizedUnit:'g'}]}} satisfies MealPlanRecord
    expect(mealSummary(row)).toBe('Съедено: 50 г · вне запасов')
    expect(mealSummary({...row,snapshot:{...snapshot,items:[]}})).toBe('Съедено: количество неизвестно · вне запасов')
  })
  it('does not mislabel a voided restaurant fact as consumed',()=>{
    const row={...recipe,cookServings:0,status:'cooked',restaurant:{venueId:'venue',creation:{date,servings:2,revision:'revision'}}} satisfies MealPlanRecord
    expect(mealSummary(row)).toBe('Съедено: 2 порц.')
    expect(mealSummary({...row,restaurant:{...row.restaurant,voidedAt:'2026-12-29T12:00:00Z'}})).toBe('Отменено: 2 порц.')
  })
})

describe('locale-aware history projection',()=>{
 it('formats stored quantities and category without changing original facts',()=>{
  const row={...recipe,status:'cooked' as const,slot:'Обед',snapshot:{...snapshot,category:'lunch' as const}}
  expect(mealCardMetadata(row,'en')).toBe('Lunch · 4 servings · Consumed: 2 servings')
  expect(mealCardMetadata(row,'ru')).toBe('Обед · 4 порц. · Съедено: 2 порц.')
  expect(row.slot).toBe('Обед')
  expect(row.eatServings).toBe(2)
 })
})
