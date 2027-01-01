import {createTranslator} from '../../i18n/translate'
import {message,renderMessage,type MessageDescriptor} from '../../i18n/message'
import {VenueValidationError} from '../../domain/venues'
import type {ErrorCode} from '../diagnostics/journal'
import {DiagnosticRejection} from '../diagnostics/journal'
import {diagnoseMutation,diagnoseTransaction} from '../diagnostics/mutation'
import {catalogue,type MoreFoodDatabase} from '../catalogue/repository'
import {normalizeMenuText,validateVenueDraft,validateVenueRecord,validateRestaurantDraft,validateRestaurantRecord,validateRestaurantItemRecord,resolveRestaurantItem,menuIdentity,validateMenuImportRecord,type VenueRecord,type VenueDraft,type RestaurantRecipeDraft,type RestaurantRecipeItemRecord,type RestaurantRecipeRecord,type StoredRestaurantRecipe,type MenuImportRecord} from '../../domain/venues'
function nextTime(clock:()=>string,prev?:string){const now=clock();return prev&&now<=prev?new Date(Date.parse(prev)+1).toISOString():now}
export class VenueRepository{
 constructor(public readonly db:MoreFoodDatabase,private readonly clock=()=>new Date().toISOString()){}
 async list(includeArchived=false){return (await this.db.venues.toArray()).filter(v=>includeArchived||!v.archivedAt)}
 get(id:string){return this.db.venues.get(id)}
 async save(input:VenueDraft):Promise<VenueRecord>{return diagnoseMutation('map','saveVenue',async(_setContext,trace)=>{
  const draft=validateVenueDraft(input)
  return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.db.venues,this.db.recipes],async()=>{
   const old=await this.db.venues.get(draft.id)
   // Repeated discovery of the same OSM object must not overwrite a user's
   // edited name, favorites, menu links or archived status (including races).
   if(!old&&draft.sourceId){const existing=await this.db.venues.where('[source+sourceId]').equals([draft.source,draft.sourceId]).first();if(existing)return existing}
   const now=nextTime(this.clock,old?.updatedAt)
   if(old&&(old.source!==draft.source||old.sourceId!==draft.sourceId))throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.immutableSource'))
   if(draft.kind==='grocery'&&(await this.db.recipes.where('venueId').equals(draft.id).toArray()).some(r=>r.sourceKind==='restaurant'))throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.venueHasDishes'))
   const candidate=validateVenueRecord({...draft,nameNormalized:normalizeMenuText(draft.name),createdAt:old?.createdAt??now,updatedAt:now,...(old?.archivedAt?{archivedAt:old.archivedAt}:{})})
   await this.db.venues.put(candidate);return candidate
  }))
 })}
 async archive(id:string,archived=true){return diagnoseMutation('map','archiveVenue',async(_setContext,trace)=>{return diagnoseTransaction(trace,()=>this.db.transaction('rw',this.db.venues,async()=>{
  const old=await this.get(id);if(!old)throw new VenueRepositoryError('NOT_FOUND',message('venue.repository.venueMissing'));const {archivedAt,...base}=old;const now=nextTime(this.clock,old.updatedAt)
  await this.db.venues.put(validateVenueRecord({...base,updatedAt:now,...(archived?{archivedAt:archivedAt??now}:{})}))
 }))})}
}
export interface MenuImportSelection{draft:RestaurantRecipeDraft;action:'create'|'update'|'keep';expectedUpdatedAt?:string}
export type MenuImportOutcome={status:'existing';receipt:MenuImportRecord}|{status:'committed';receipt:MenuImportRecord;changed:StoredRestaurantRecipe[]}
export interface CommitMenuImport{id:string;venueId:string;requestKey:string;method:MenuImportRecord['method'];sourceHash:string;selections:readonly MenuImportSelection[];warnings?:string[];rawText?:string}
export async function hashMenuRawText(text:string){
 return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('')
}
async function hash(value:unknown){
 const json=JSON.stringify(value,(_k,v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)
 return hashMenuRawText(json)
}
export class RestaurantRecipeRepository{
 constructor(public readonly db:MoreFoodDatabase,private readonly clock=()=>new Date().toISOString()){}
 private async assemble(r:RestaurantRecipeRecord):Promise<StoredRestaurantRecipe>{
  const rows=await this.db.recipeItems.where('recipeId').equals(r.id).sortBy('order')
  if(!rows.every((i):i is RestaurantRecipeItemRecord=>i.sourceKind==='restaurant'))throw new VenueRepositoryError('INVALID_RECIPE',message('venue.repository.invalidRows'))
  return {...r,items:rows.map(({recipeId,order,...item})=>{void recipeId;void order;return item})}
 }
 async list(venueId?:string,includeArchived=false){return this.db.transaction('r',[this.db.venues,this.db.recipes,this.db.recipeItems],async()=>{
  const visible=new Set((await this.db.venues.toArray()).filter(v=>!v.archivedAt).map(v=>v.id))
  const recipes=(await this.db.recipes.toArray()).filter((r):r is RestaurantRecipeRecord=>r.sourceKind==='restaurant').filter(r=>(!venueId||r.venueId===venueId)&&(includeArchived||!r.archivedAt&&visible.has(r.venueId)))
  return Promise.all(recipes.map(r=>this.assemble(r)))
 })}
 async get(id:string){return this.db.transaction('r',[this.db.recipes,this.db.recipeItems],async()=>{const r=await this.db.recipes.get(id);return r?.sourceKind==='restaurant'?this.assemble(r):undefined})}
 private async saveInside(d:RestaurantRecipeDraft,revision?:string,menuImportId?:string):Promise<StoredRestaurantRecipe>{
  const venue=await this.db.venues.get(d.venueId),old=await this.db.recipes.get(d.id)
  if(!venue||venue.archivedAt||venue.kind==='grocery')throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.venueUnavailable'))
  if(old&&old.sourceKind!=='restaurant')throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.homeRecipe'))
  if(old&&(old.venueId!==d.venueId||old.archivedAt||old.updatedAt!==revision)||!old&&revision!==undefined)throw new VenueRepositoryError('CONFLICT',message('venue.repository.dishChanged'))
  if((await this.db.recipes.where('venueId').equals(d.venueId).toArray()).some(r=>r.sourceKind==='restaurant'&&r.id!==d.id&&menuIdentity(r)===menuIdentity(d)))throw new VenueRepositoryError('CONFLICT',message('venue.repository.duplicateDish'))
  const {items,...base}=d,ingredients=await this.db.ingredients.bulkGet(items.map(i=>i.ingredientId).filter((i):i is string=>i!==undefined))
  const resolved=items.map(i=>resolveRestaurantItem(i,ingredients.find(x=>x?.id===i.ingredientId)))
  const now=nextTime(this.clock,old?.updatedAt),receipt=menuImportId??old?.menuImportId
  const record=validateRestaurantRecord({...base,createdAt:old?.createdAt??now,updatedAt:now,...(receipt?{menuImportId:receipt}:{})})
  const rows=resolved.map((item,order)=>validateRestaurantItemRecord({...item,recipeId:d.id,order}))
  await this.db.recipeItems.where('recipeId').equals(d.id).delete();await this.db.recipes.put(record);await this.db.recipeItems.bulkAdd(rows);return {...record,items:resolved}
 }
 async save(draft:RestaurantRecipeDraft,revision?:string){return diagnoseMutation('map','saveRestaurantRecipe',async(_setContext,trace)=>{const d=validateRestaurantDraft(draft);return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.db.venues,this.db.recipes,this.db.recipeItems,this.db.ingredients],()=>this.saveInside(d,revision)))})}
 async archive(id:string,archived=true){return diagnoseMutation('map','archiveRestaurantRecipe',async(_setContext,trace)=>{return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.db.recipes,this.db.venues],async()=>{
  const r=await this.db.recipes.get(id);if(r?.sourceKind!=='restaurant')throw new VenueRepositoryError('NOT_FOUND',message('venue.repository.dishMissing'))
  const venue=await this.db.venues.get(r.venueId);if(!archived&&(!venue||venue.archivedAt))throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.restoreVenue'))
  const now=nextTime(this.clock,r.updatedAt),{archivedAt,...base}=r;await this.db.recipes.put(validateRestaurantRecord({...base,updatedAt:now,...(archived?{archivedAt:archivedAt??now}:{})}))
 }))})}
 async commitImport(input:CommitMenuImport):Promise<MenuImportRecord>{return (await this.commitImportWithOutcome(input)).receipt}
 /** The outcome is captured in the same transaction as idempotency checks.
  * Only newly committed recipe writes may carry sidecar annotations. */
 async commitImportWithOutcome(input:CommitMenuImport):Promise<MenuImportOutcome>{return diagnoseMutation('map','commitMenuImport',async(_setContext,trace)=>{
  if(!input.selections.length||input.selections.length>300)throw new VenueRepositoryError('invalid',message('venue.repository.chooseDishes'))
  if(input.rawText!==undefined&&await hashMenuRawText(input.rawText)!==input.sourceHash)throw new VenueRepositoryError('CONFLICT',message('venue.repository.sourceChanged'))
  const selections=input.selections.map(s=>({...s,draft:validateRestaurantDraft(s.draft)}))
  if(new Set(selections.map(s=>s.draft.id)).size!==selections.length||selections.some(s=>s.draft.venueId!==input.venueId||!['create','update','keep'].includes(s.action)||(s.action==='create')!==(s.expectedUpdatedAt===undefined)))throw new VenueRepositoryError('invalid',message('venue.repository.invalidSelection'))
  const intentHash=await hash({venueId:input.venueId,method:input.method,sourceHash:input.sourceHash,selections,warnings:input.warnings??[],rawText:input.rawText??null})
  const receipt=validateMenuImportRecord({id:input.id,venueId:input.venueId,requestKey:input.requestKey,method:input.method,sourceHash:input.sourceHash,intentHash,schemaVersion:1,importedAt:this.clock(),recipeIds:selections.map(s=>s.draft.id),warnings:input.warnings??[],...(input.rawText===undefined?{}:{rawText:input.rawText})})
  return diagnoseTransaction(trace,()=>this.db.transaction('rw',[this.db.venues,this.db.recipes,this.db.recipeItems,this.db.ingredients,this.db.menuImports],async()=>{
   const prior=await this.db.menuImports.where('[venueId+requestKey]').equals([receipt.venueId,receipt.requestKey]).first()
   if(prior){if(prior.intentHash!==intentHash)throw new VenueRepositoryError('CONFLICT',message('venue.repository.requestConflict'));return {status:'existing',receipt:prior} as const}
   const venue=await this.db.venues.get(receipt.venueId);if(!venue||venue.archivedAt||venue.kind==='grocery')throw new VenueRepositoryError('INVALID_STATE',message('venue.repository.venueUnavailable'))
   const changed:StoredRestaurantRecipe[]=[]
   for(const s of selections){const old=await this.db.recipes.get(s.draft.id);if(s.action==='create'&&old||s.action!=='create'&&(old?.sourceKind!=='restaurant'||old.venueId!==input.venueId||old.updatedAt!==s.expectedUpdatedAt))throw new VenueRepositoryError('CONFLICT',message('venue.repository.dishChanged'));if(s.action!=='keep')changed.push(await this.saveInside(s.draft,s.expectedUpdatedAt,receipt.id))}
   await this.db.menuImports.add(receipt);return {status:'committed',receipt,changed} as const
  }))
 })}
}
export const venues=new VenueRepository(catalogue.db)
export const restaurantRecipes=new RestaurantRecipeRepository(catalogue.db)

export class VenueRepositoryError extends DiagnosticRejection{
 constructor(code:ErrorCode,readonly description:MessageDescriptor){super(code,renderMessage(createTranslator('ru'),description))}
}
export function venueFailureMessage(error:unknown):MessageDescriptor|undefined{return error instanceof VenueRepositoryError||error instanceof VenueValidationError?error.description:undefined}
