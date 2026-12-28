import type {MoreFoodDatabase} from '../../infrastructure/catalogue/repository'
import {expandedStarterIngredients} from '../../infrastructure/catalogue/seed-v2'

export const TOUR_VERSION_KEY='more-food:onboarding:v1'

/** Never infer a new user from emptiness alone. Population must have happened
 * in this DB instance and the completed seed must be the only stored data. */
export async function freshTourEligible(db:MoreFoodDatabase):Promise<boolean>{
 if(!db.freshlyPopulated)return false
 try{
  return await db.transaction('r',db.tables,async()=>{
   const meta=await db.catalogueMeta.toArray()
   if(meta.length!==2||!['seed:v1','seed:v2'].every(key=>meta.some(row=>row.key===key&&row.value==='complete')))return false
   const seed=expandedStarterIngredients(),rows=await db.ingredients.toArray()
   if(rows.length!==seed.length)return false
   const expected=new Map(seed.map(row=>[row.id,JSON.stringify(row)]))
   if(rows.some(row=>expected.get(row.id)!==JSON.stringify(row)))return false
   for(const table of db.tables)if(!['ingredients','catalogueMeta'].includes(table.name)&&await table.count())return false
   return true
  })
 }catch{return false}
}

/** Claim the one-time cue before displaying. Storage unavailable means no
 * automatic welcome, but explicit Settings restart remains available. */
export function claimWelcome(storage:Pick<Storage,'getItem'|'setItem'>):boolean{
 try{
  if(storage.getItem(TOUR_VERSION_KEY)!==null)return false
  storage.setItem(TOUR_VERSION_KEY,'seen')
  return true
 }catch{return false}
}

/** A coach mark is claimed on first display, rather than completion. Leaving
 * a page or opening an operation must not cause unsolicited repeated tours. */
export const PAGE_TOUR_VERSION_KEY='more-food:onboarding:v2'
export const TOUR_PAGES=['meal-plan','shopping','recipes','products','analytics','map'] as const
export type TourPage=typeof TOUR_PAGES[number]
export type PageTourState={version:2;enabled:boolean;seen:TourPage[]}
type TourStorage=Pick<Storage,'getItem'|'setItem'>

export function readPageTour(storage:TourStorage):PageTourState|undefined{
 try{
  const raw=storage.getItem(PAGE_TOUR_VERSION_KEY)
  if(raw===null)return
  const value:unknown=JSON.parse(raw)
  if(!value||typeof value!=='object')return
  const state=value as Partial<PageTourState>
  if(state.version!==2||typeof state.enabled!=='boolean'||!Array.isArray(state.seen)||
    !state.seen.every(page=>TOUR_PAGES.includes(page))||new Set(state.seen).size!==state.seen.length)return
  return {version:2,enabled:state.enabled,seen:[...state.seen]}
 }catch{return undefined}
}

function writePageTour(storage:TourStorage,state:PageTourState):boolean{
 try{storage.setItem(PAGE_TOUR_VERSION_KEY,JSON.stringify(state));return true}catch{return false}
}

/** Existing profiles and old v1 users remain opted out until an explicit
 * repeat. A malformed marker/storage failure also fails closed. */
export function initializePageTour(storage:TourStorage,fresh:boolean):boolean{
 try{
  const raw=storage.getItem(PAGE_TOUR_VERSION_KEY)
  if(raw!==null)return readPageTour(storage)?.enabled===true
  if(!fresh||storage.getItem(TOUR_VERSION_KEY)!==null)return false
  return writePageTour(storage,{version:2,enabled:true,seen:[]})
 }catch{return false}
}

export function claimPageTour(storage:TourStorage,page:TourPage):boolean{
 const state=readPageTour(storage)
 if(!state?.enabled||state.seen.includes(page))return false
 return writePageTour(storage,{...state,seen:[...state.seen,page]})
}

/** Settings repeat opts in again and claims the current section. Manual
 * playback can still work in memory when storage is unavailable. */
export function restartPageTour(storage:TourStorage,page:TourPage):boolean{
 return writePageTour(storage,{version:2,enabled:true,seen:[page]})
}

export function skipAllPageTours(storage:TourStorage):boolean{
 const state=readPageTour(storage)
 return writePageTour(storage,{version:2,enabled:false,seen:state?.seen??[]})
}
