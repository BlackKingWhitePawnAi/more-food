import 'fake-indexeddb/auto'
import {describe,it,expect} from 'vitest'
import {MoreFoodDatabase} from '../catalogue/repository'
import {PlanningRepository} from './repository'
import {exportPlanningBackup,restorePlanningBackup} from '../backup/planningBackup'
import type {NutritionProfile} from '../../domain/nutrition/targets'
const profile:NutritionProfile={sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true}
describe('single source nutrition settings',()=>{
 it('no default goals; explicit apply, manual override, shopping updates, reload and backup',async()=>{
  const db=new MoreFoodDatabase('targets-'+crypto.randomUUID()),target=new MoreFoodDatabase('targets-'+crypto.randomUUID())
  try{
   const repo=new PlanningRepository(db)
   expect((await repo.settings()).nutritionGoals).toBeUndefined()
   await repo.saveSettings([1,3],14)
   await repo.applyNutritionProfile(profile)
   expect((await repo.settings()).nutritionGoals).toMatchObject({mode:'auto',profile,algorithm:'mifflin-st-jeor-v1',targets:{kcal:2447.5}})
   const manual={kcal:2000,proteinG:100,fatG:50,carbsG:250}
   await Promise.all([repo.saveSettings([2],7),repo.saveManualNutritionTargets(manual)])
   expect(await repo.settings()).toMatchObject({shoppingWeekdays:[2],horizonDays:7,nutritionGoals:{mode:'manual',profile,targets:manual}})
   const before=await repo.settings()
   await expect(repo.applyNutritionProfile({...profile,applicable:false})).rejects.toThrow()
   expect(await repo.settings()).toEqual(before)
   const fail=()=>{throw new Error('synthetic write fault')}
   db.settings.hook('updating',fail)
   try{await expect(repo.applyNutritionProfile(profile)).rejects.toThrow('synthetic write fault')}finally{db.settings.hook('updating').unsubscribe(fail)}
   expect(await repo.settings()).toEqual(before)
   const backup=await exportPlanningBackup(db,'2026-12-28T10:00:00.000Z')
   await restorePlanningBackup(target,backup)
   expect(await new PlanningRepository(target).settings()).toEqual(before)
   const corrupt=JSON.parse(backup);corrupt.tables.settings[0].nutritionGoals.mode='auto'
   await expect(restorePlanningBackup(target,JSON.stringify(corrupt))).rejects.toThrow()
   expect(await new PlanningRepository(target).settings()).toEqual(before)
   await repo.clearNutritionTargets()
   expect(await repo.settings()).toEqual({id:'planning',shoppingWeekdays:[2],horizonDays:7})
  }finally{await db.delete();await target.delete()}
 })
})
