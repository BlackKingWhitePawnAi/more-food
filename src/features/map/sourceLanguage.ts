import type {RestaurantRecipeDraft,VenueRecord} from '../../domain/venues'
import type {MenuImportOutcome} from '../../infrastructure/venues/repository'

/** A duplicate OSM discovery can return an already existing record. Never
 * apply a draft's explicit language selection to a different record or text. */
export async function annotateSavedVenue(submitted:{id:string;name:string},saved:Pick<VenueRecord,'id'|'name'>,save:(id:string,texts:{name:string})=>Promise<boolean>){
 if(saved.id!==submitted.id||saved.name!==submitted.name)return true
 return save(saved.id,{name:saved.name})
}

export type MenuTextWriter=(draft:RestaurantRecipeDraft)=>Promise<boolean>
/** Newly committed writes only. An idempotent replay, including cross-tab
 * races, never changes an existing language choice or annotates kept dishes. */
export async function annotateCommittedMenu(outcome:MenuImportOutcome,writers:ReadonlyMap<string,MenuTextWriter>,rawSave:(id:string,texts:{text:string})=>Promise<boolean>){
 if(outcome.status!=='committed')return true
 const results=await Promise.all([
  ...outcome.changed.map(draft=>writers.get(draft.id)?.(draft)??true),
  ...(outcome.receipt.rawText!==undefined?[rawSave(outcome.receipt.id,{text:outcome.receipt.rawText})]:[]),
 ])
 return results.every(Boolean)
}
