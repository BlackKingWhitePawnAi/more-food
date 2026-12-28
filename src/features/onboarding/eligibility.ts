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
