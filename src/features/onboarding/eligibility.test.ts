import 'fake-indexeddb/auto'
import {afterEach,describe,expect,it} from 'vitest'
import {CatalogueRepository,MoreFoodDatabase} from '../../infrastructure/catalogue/repository'
import {claimWelcome,freshTourEligible,TOUR_VERSION_KEY} from './eligibility'
let db:MoreFoodDatabase|undefined
afterEach(async()=>{if(db){await db.delete();db=undefined}})
describe('onboarding eligibility',()=>{
 it('requires a genuine fresh populate event and completed unmodified seed',async()=>{
  const name='tour-'+crypto.randomUUID()
  db=new MoreFoodDatabase(name);await new CatalogueRepository(db).initialize()
  expect(await freshTourEligible(db)).toBe(true)
  const existing=new MoreFoodDatabase(name);await new CatalogueRepository(existing).initialize()
  expect(await freshTourEligible(existing)).toBe(false)
  existing.close()
  const row=await db.ingredients.toCollection().first()
  await db.ingredients.update(row!.id,{name:'Изменено'})
  expect(await freshTourEligible(db)).toBe(false)
 })
 it('does not show a first-run cue with meaningful user data in newly populated DB',async()=>{
  db=new MoreFoodDatabase('tour-'+crypto.randomUUID());await new CatalogueRepository(db).initialize()
  await db.catalogueMeta.add({key:'custom',value:'user'})
  expect(await freshTourEligible(db)).toBe(false)
 })
 it('fails closed if no seed or storage blocked, and claims once',async()=>{
  db=new MoreFoodDatabase('tour-'+crypto.randomUUID());await db.open()
  expect(await freshTourEligible(db)).toBe(false)
  const values=new Map<string,string>()
  const storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)}}
  expect(claimWelcome(storage)).toBe(true)
  expect(values.get(TOUR_VERSION_KEY)).toBe('seen')
  expect(claimWelcome(storage)).toBe(false)
  expect(claimWelcome({getItem:()=>{throw Error('blocked')},setItem:()=>{}})).toBe(false)
 })
})
