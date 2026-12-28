import {describe,it,expect} from 'vitest'
import {defaultNotificationSettings,evaluateNotifications,localNotificationClock,notificationText,validateNotificationSettings} from './index'
import {notificationSnapshot} from './snapshot'
import type {MealPlanRecord,StockLotRecord,CookedBatchRecord} from '../../infrastructure/planning/types'
import type {Ingredient,Product} from '../catalogue/types'
import type {ForecastProduct} from '../forecast'

const date='2026-12-28',now='2026-12-28T19:00:00.000Z'
const clock=(minute:number)=>({localDate:date,minute,now,active:true})
const settings=defaultNotificationSettings()
const calories=(consumedKcal:number,complete=true)=>({targetKcal:2000,consumedKcal,complete,estimated:false,events:1})
describe('notification rules',()=>{
 it('includes exact 30%, excludes 1401, suppresses unknown/missing targets, empty diary neutral',()=>{
  expect(evaluateNotifications(clock(1140),settings,{calories:calories(1400)},false)).toMatchObject([{type:'calorie_deficit',payload:{deficitKcal:600,deficitRatio:.3}}])
  expect(evaluateNotifications(clock(1140),settings,{calories:calories(1401)},false)).toEqual([])
  expect(evaluateNotifications(clock(1140),settings,{calories:calories(0,false)},false)).toEqual([])
  expect(evaluateNotifications(clock(1140),settings,{calories:{...calories(0),events:0}},false)[0]?.body).toContain('Записано 0 ккал')
  expect(evaluateNotifications(clock(1140),settings,{calories:{...calories(0),targetKcal:0}},false)).toEqual([])
 })
 it('orders windows, late same-day history only, foreground, toggles and local civil date',()=>{
  const enabled={...settings,systemEnabled:true},input={shopping:[{kind:'ingredient' as const,id:'i',name:'Гречка',quantity:1000,unit:'g' as const}],expiring:[{kind:'stock' as const,id:'s',name:'Молоко',quantity:1000,unit:'ml' as const}],calories:calories(1000)}
  expect(evaluateNotifications(clock(539),enabled,input,true)).toEqual([])
  expect(evaluateNotifications(clock(540),enabled,input,true).map(r=>r.deliveryStatus)).toEqual(['pending'])
  expect(evaluateNotifications(clock(780),enabled,input,true).map(r=>r.deliveryStatus)).toEqual(['skipped','pending'])
  expect(evaluateNotifications(clock(1140),enabled,input,true).map(r=>r.deliveryStatus)).toEqual(['skipped','skipped','pending'])
  expect(evaluateNotifications({...clock(1140),active:false},enabled,input,true)).toEqual([])
  expect(evaluateNotifications(clock(1140),{...enabled,enabled:false},input,true)).toEqual([])
  expect(()=>validateNotificationSettings({...enabled,perType:{...enabled.perType,shopping_needed:{enabled:true,time:'23:00'}}})).toThrow()
  const local=localNotificationClock(new Date(2026,11,28,23,59),true);expect(local.localDate).toBe(date);expect(local.minute).toBe(1439)
 })
 it('deduplicates display names and truncates system copy without losing details',()=>{
  const items=Array.from({length:8},(_,i)=>({kind:'ingredient' as const,id:String(i),name:i===0||i===1?'Молоко':'Товар '+i,quantity:1000,unit:'g' as const}))
  const payload={type:'shopping_needed' as const,items};expect(notificationText(payload).body.match(/Молоко/g)).toHaveLength(1)
  expect(notificationText(payload,true).body).toContain('и ещё 2')
 })
})

const i={id:'i',name:'Крупа',aliases:[],nameNormalized:'крупа',source:'manual',baseUnit:'g'} as Ingredient
const p={id:'p',ingredientId:'i',name:'Пачка',purchaseMode:'packaged',packageUnit:'g',packageQty:500000,source:'manual',updatedAt:now} as Product
const f={id:'p',ingredientId:'i',unit:'g',purchaseMode:'packaged',packageQty:500000} as ForecastProduct
const total=(known:number)=>({known,knownItems:1,missingItems:0,status:'complete' as const,estimated:false})
const snapshot={title:'Каша',servings:1,items:[{ingredientId:'i',productId:'p',normalizedQty:300000,normalizedUnit:'g' as const}],perServing:{kcal:total(700),proteinG:total(0),fatG:total(0),carbsG:total(0)}}
function meal(id:string,status:MealPlanRecord['status']='planned',generic=false):MealPlanRecord{return {id,date,recipeId:'r',batchId:id,status,cookServings:1,eatServings:1,snapshot:generic?{...snapshot,items:[{ingredientId:'i',normalizedQty:300000,normalizedUnit:'g'}]}:snapshot}}
function lot(id:string,remainingQty:number,expiresOn?:string):StockLotRecord{return {id,productId:'p',remainingQty,initialQty:remainingQty,unit:'g',purchasedOn:date,state:'active',expiresOn}}
it('reuses one-day actual-only forecast for concrete plus generic cooking; excludes cooked/direct plans and virtual purchases',()=>{
 const direct:MealPlanRecord={id:'direct',date,status:'planned',cookServings:0,eatServings:1,directProduct:{lotId:'s',productId:'p',ingredientId:'i',quantity:50000,unit:'g'},snapshot}
 const data=notificationSnapshot({date,meals:[meal('a'),meal('b','planned',true),meal('done','cooked'),direct],stock:[lot('s',400000,date)],batches:[],products:[p],ingredients:[i],forecastProducts:[f],targetKcal:2000})
 // 400g - 50g reservation - 300g concrete leaves 50g generic covered.
 expect(data.shopping).toEqual([{kind:'ingredient',id:'i',name:'Крупа',quantity:250000,unit:'g'}])
 expect(data.calories).toMatchObject({consumedKcal:700,events:1,complete:true})
 expect(data.expiring).toMatchObject([{id:'s',quantity:400000}])
 const enough=notificationSnapshot({date,meals:[meal('a'),meal('b','planned',true)],stock:[lot('s',600000,date)],batches:[],products:[p],ingredients:[i],forecastProducts:[f]})
 expect(enough.shopping).toEqual([])
})
it('filters actual positive expiry including cooked batches; excludes past/zero/discarded/no date',()=>{
 const batches:CookedBatchRecord[]=[{id:'b',recipeId:'r',snapshot,producedServings:2,remainingServings:.5,cookedDate:date,expiresOn:date}]
 const data=notificationSnapshot({date,meals:[],stock:[lot('yes',1,date),lot('zero',0,date),lot('past',1,'2026-12-27'),lot('none',1),{...lot('discarded',1,date),state:'discarded'}],batches,products:[p],ingredients:[i],forecastProducts:[f]})
 expect(data.expiring?.map(r=>r.id).sort()).toEqual(['b','yes'])
 expect(data.expiring?.find(r=>r.id==='b')).toMatchObject({quantity:500,unit:'portion'})
})
it('actual calorie deficit uses validated effective correction and actual date; unknown before correction suppresses',()=>{
 const unknown={known:0,knownItems:0,missingItems:1,status:'unknown' as const,estimated:false}
 const base:MealPlanRecord={id:'outside',date:'2026-12-27',actualDate:date,status:'cooked',cookServings:0,eatServings:1,fromOutsideStock:true,snapshot:{...snapshot,perServing:{...snapshot.perServing,kcal:unknown}}}
 const corrected:MealPlanRecord={...base,actualNutritionCorrection:{context:{productId:'p',ingredientId:'i',quantity:300000,unit:'g',actualDate:date},entries:[{nutrient:'kcal',source:'product',sourceKind:'label',basis:'per100g',valuePer100:100,at:now}]}}
 const input={date,stock:[],batches:[],products:[p],ingredients:[i],forecastProducts:[f],targetKcal:2000}
 expect(notificationSnapshot({...input,meals:[base]}).calories).toMatchObject({complete:false})
 expect(notificationSnapshot({...input,meals:[corrected]}).calories).toMatchObject({complete:true,consumedKcal:300,events:1})
})
it('compares decimal threshold exactly and suppresses unsupported extreme finite targets',()=>{
 const settings=defaultNotificationSettings()
 const input={targetKcal:1463.4,consumedKcal:1024.38,complete:true,estimated:false,events:1}
 expect(evaluateNotifications(clock(1140),settings,{calories:input},false)).toHaveLength(1)
 expect(evaluateNotifications(clock(1140),settings,{calories:{...input,consumedKcal:1024.3800000000003}},false)).toHaveLength(0)
 expect(evaluateNotifications(clock(1140),settings,{calories:{...input,targetKcal:1e20}},false)).toHaveLength(0)
 expect(evaluateNotifications(clock(1140),settings,{calories:{...input,consumedKcal:1e20}},false)).toHaveLength(0)
})
