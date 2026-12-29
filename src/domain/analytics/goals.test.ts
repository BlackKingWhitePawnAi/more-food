import {describe,it,expect} from 'vitest'
import {buildNutritionAnalytics} from './index'
import {nutritionGoalAnalytics} from './goals'
import {calculateNutritionTargets,NUTRITION_ALGORITHM,type NutritionGoals,type NutritionProfile} from '../nutrition/targets'
describe('analytics personal norms',()=>{
 const start='2026-12-28',end='2027-01-03',empty=buildNutritionAnalytics([],start,end)
 it('shows no target without saved norms, not zero',()=>{
  const goal=nutritionGoalAnalytics(empty,undefined)
  expect(goal.hasTargets).toBe(false)
  expect(goal.totals.kcal).toBeNull()
  expect(goal.days[start]?.rolling7.kcal).toBeNull()
 })
 it('sums every civil date and preserves manual zero macros',()=>{
  const goal=nutritionGoalAnalytics(empty,{mode:'manual',targets:{kcal:2000,proteinG:100,fatG:0,carbsG:200}})
  expect(goal.totals).toEqual({kcal:14000,proteinG:700,fatG:0,carbsG:1400})
  expect(goal.days[start]?.target.kcal).toBe(2000)
  expect(goal.variance.kcal.comparableDays).toBe(0)
 })
 it('uses workout schedule and rolling calendar days across year',()=>{
  const profile:NutritionProfile={sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true,training:{weekdays:[1,4],activity:'high'}}
  const calculation=calculateNutritionTargets(profile)
  if(!calculation.ok)throw Error('fixture')
  const saved:NutritionGoals={mode:'auto',profile,algorithm:NUTRITION_ALGORITHM,targets:calculation.targets}
  const goal=nutritionGoalAnalytics(empty,saved)
  expect(goal.days[start]?.target.kcal).toBe(3070.5)
  expect(goal.days['2026-12-29']?.target.kcal).toBe(2447.5)
  expect(goal.totals.kcal).toBe(2*3070.5+5*2447.5)
  expect(goal.days['2027-01-03']?.rolling7.kcal).toBe(goal.totals.kcal!/7)
  expect(nutritionGoalAnalytics(empty,{...saved,mode:'manual'}).totals.kcal).toBe(7*2447.5)
 })
})
