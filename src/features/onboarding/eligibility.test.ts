import 'fake-indexeddb/auto'
import {afterEach,describe,expect,it} from 'vitest'
import {CatalogueRepository,MoreFoodDatabase} from '../../infrastructure/catalogue/repository'
import {claimWelcome,freshTourEligible,TOUR_VERSION_KEY,claimPageTour,initializePageTour,PAGE_TOUR_VERSION_KEY,readPageTour,restartPageTour,skipAllPageTours,TOUR_PAGES} from './eligibility'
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

describe('per-page onboarding persistence',()=>{
 function memory(){
  const values=new Map<string,string>()
  return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)}}
 }
 it('enables genuine new users and claims each page once, persistent across reload',()=>{
  const storage=memory()
  expect(initializePageTour(storage,true)).toBe(true)
  for(const page of TOUR_PAGES){
   expect(claimPageTour(storage,page)).toBe(true)
   expect(claimPageTour(storage,page)).toBe(false)
  }
  expect(initializePageTour(storage,false)).toBe(true)
  expect(readPageTour(storage)).toEqual({version:2,enabled:true,seen:[...TOUR_PAGES]})
 })
 it('preserves old profiles and previous v1 choices; Settings repeat enables again',()=>{
  const old=memory()
  expect(initializePageTour(old,false)).toBe(false)
  expect(claimPageTour(old,'meal-plan')).toBe(false)
  old.setItem(TOUR_VERSION_KEY,'seen')
  expect(initializePageTour(old,true)).toBe(false)
  expect(restartPageTour(old,'map')).toBe(true)
  expect(claimPageTour(old,'map')).toBe(false)
  expect(claimPageTour(old,'products')).toBe(true)
  expect(skipAllPageTours(old)).toBe(true)
  expect(initializePageTour(old,false)).toBe(false)
  expect(claimPageTour(old,'recipes')).toBe(false)
  expect(restartPageTour(old,'shopping')).toBe(true)
  expect(readPageTour(old)).toEqual({version:2,enabled:true,seen:['shopping']})
 })
 it('fails closed for malformed markers or blocked storage',()=>{
  const storage=memory()
  for(const value of ['{}','null','bad','{"version":2,"enabled":true,"seen":["wrong"]}','{"version":2,"enabled":true,"seen":["map","map"]}']){
   storage.setItem(PAGE_TOUR_VERSION_KEY,value)
   expect(initializePageTour(storage,true)).toBe(false)
   expect(claimPageTour(storage,'meal-plan')).toBe(false)
  }
  const blocked={getItem:()=>{throw Error('blocked')},setItem:()=>{throw Error('blocked')}}
  expect(initializePageTour(blocked,true)).toBe(false)
  expect(claimPageTour(blocked,'map')).toBe(false)
  expect(restartPageTour(blocked,'map')).toBe(false)
  expect(skipAllPageTours(blocked)).toBe(false)
 })
})
