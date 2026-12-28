import {describe,it,expect} from 'vitest'
import {calculateNutritionTargets,parseProfileNumber,ACTIVITY_FACTORS,GOAL_FACTORS,type NutritionProfile} from './targets'
const profile:NutritionProfile={sex:'male',ageYears:30,weightKg:80,heightCm:180,activity:'low',goal:'maintain',applicable:true}
describe('Mifflin adult estimate',()=>{
 it('matches exact male and female reference',()=>{
  const male=calculateNutritionTargets(profile),female=calculateNutritionTargets({...profile,sex:'female'})
  expect(male.ok&&male.ree).toBe(1780);expect(male.ok&&male.tdee).toBe(2447.5)
  expect(male.ok&&Object.values(male.targets).map(Math.round)).toEqual([2448,122,82,306])
  expect(female.ok&&female.ree).toBe(1614)
 })
 it('all activity and goal combinations without intermediate rounding',()=>{
  for(const [activity,a] of Object.entries(ACTIVITY_FACTORS))for(const [goal,g] of Object.entries(GOAL_FACTORS)){
   const result=calculateNutritionTargets({...profile,activity:activity as NutritionProfile['activity'],goal:goal as NutritionProfile['goal']})
   expect(result.ok).toBe(true)
   if(result.ok){expect(result.tdee).toBe(1780*a);expect(result.targets.kcal).toBe(1780*a*g);expect(result.targets.proteinG*4+result.targets.fatG*9+result.targets.carbsG*4).toBeCloseTo(result.targets.kcal,10)}
  }
 })
 it.each(['',' ','NaN','Infinity','-1','1e3','1,2,3','0x11'])('rejects malformed number %s',raw=>expect(parseProfileNumber(raw)).toBeNull())
 it('partially filled drafts return all missing field errors without a fabricated result',()=>{
  const result=calculateNutritionTargets({weightKg:80})
  expect(result).toMatchObject({ok:false,errors:{sex:expect.any(String),ageYears:expect.any(String),heightCm:expect.any(String),activity:expect.any(String),goal:expect.any(String),applicable:expect.any(String)}})
 })
 it('decimal comma, weight/height/age validation and no fabricated sex/activity',()=>{
  expect(parseProfileNumber('80,5')).toBe(80.5)
  for(const changes of [{weightKg:NaN},{weightKg:Infinity},{weightKg:0},{weightKg:-1},{weightKg:350.01},{heightCm:99},{heightCm:251},{ageYears:18},{ageYears:79},{ageYears:30.1},{sex:undefined},{activity:undefined},{goal:undefined},{applicable:false}])expect(calculateNutritionTargets({...profile,...changes} as NutritionProfile).ok).toBe(false)
  for(const ageYears of [19,78])expect(calculateNutritionTargets({...profile,ageYears}).ok).toBe(true)
 })
 it('blocks low BMI loss, technical energy floor and protein below 0.8 g/kg',()=>{
  const bmi=calculateNutritionTargets({...profile,weightKg:55,goal:'lose',activity:'high'})
  expect(!bmi.ok&&bmi.errors.result).toContain('ИМТ')
  const energy=calculateNutritionTargets({...profile,sex:'female',ageYears:78,heightCm:100,weightKg:30,activity:'minimal'})
  expect(!energy.ok&&energy.errors.result).toContain('1200')
  const protein=calculateNutritionTargets({...profile,weightKg:350,heightCm:100,ageYears:78,sex:'female',goal:'lose',activity:'minimal'})
  expect(!protein.ok&&protein.errors.result).toContain('0,8')
 })
})
