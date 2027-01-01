import {isRecipeOrigin,type ResolvedRecipe} from '../../domain/recipes'
import {STARTER_DATA_SHA256,STARTER_SOURCE} from '../../domain/recipe-templates'
import {NORMALIZED_STARTER_SHA256} from '../../domain/recipe-templates/normalized'
import type {ContentLocale} from './ingredients'

type Definition=readonly [id:string,preferredId:string|null]
type SourceRow=readonly [row:number,definition:number]
type ProjectionRow=readonly [slug:string,digest:string,title:string,nativeName:string|null,instructions:string,rows:readonly SourceRow[]]
interface ProjectionAsset {
 format:string
 license:string
 source:string
 sourceSha256:string
 normalizedSha256:string
 definitions:readonly Definition[]
 recipes:readonly ProjectionRow[]
}
export interface SavedStarterPresentation {
 title:string
 instructions:string
 searchFields:readonly string[]
}
interface VerifiedAsset {
 definitions:readonly Definition[]
 entries:ReadonlyMap<string,ProjectionRow>
}
let loading:Promise<VerifiedAsset>|undefined
async function loadAsset():Promise<VerifiedAsset>{
 // The bundle is checked against the pinned bilingual source by CI and
 // installed as a lazy app chunk (available in the app shell offline).
 const {default:raw}=await import('./saved-starter-presentation.json')
 const asset=raw as unknown as ProjectionAsset
 if(asset.format!=='more-food.saved-starter-presentation.v1'||asset.license!==STARTER_SOURCE.license||
   asset.source!==STARTER_SOURCE.homepage||asset.sourceSha256!==STARTER_DATA_SHA256||
   asset.normalizedSha256!==NORMALIZED_STARTER_SHA256||asset.recipes.length!==501)throw Error('Invalid saved starter presentation asset')
 const entries=new Map(asset.recipes.map(row=>[row[0],row]))
 if(entries.size!==asset.recipes.length)throw Error('Duplicate saved starter presentation identity')
 return {definitions:asset.definitions,entries}
}
function asset():Promise<VerifiedAsset>{
 return loading??=(loadAsset().catch(error=>{loading=undefined;throw error}))
}
function candidateSlug(recipe:ResolvedRecipe):string|undefined{
 const origin=recipe.recipeOrigin
 if(!isRecipeOrigin(origin)||recipe.ingredientIntents!==undefined||recipe.cookedYield!==undefined)return
 const slug=origin.sourceId.slice('unitools:'.length),prefix='starter-recipe:'+slug
 // Only IDs from the direct-ready repository qualify, not hand-reviewed,
 // copied, transferred or independently created recipes with an origin label.
 if(recipe.id!==prefix&&!(recipe.id.startsWith(prefix+':')&&/^[1-9]\d{0,2}$/.test(recipe.id.slice(prefix.length+1))))return
 return slug
}
async function evidenceDigest(value:unknown):Promise<string>{
 const bytes=new TextEncoder().encode(JSON.stringify(value))
 const digest=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
}
function permittedIngredient(id:string,definition:Definition){
 const [base,preferred]=definition
 return id===base||id===preferred||id.startsWith(base+':')&&/^[1-9]\d{0,2}$/.test(id.slice(base.length+1))
}
/** A projection, not another recipe. Canonical source title, instructions,
 * attribution, servings and each ordered quantitative row must exactly match
 * the pinned template evidence; changing anything fails closed. */
export async function savedStarterPresentation(recipe:ResolvedRecipe):Promise<SavedStarterPresentation|undefined>{
 const slug=candidateSlug(recipe)
 if(!slug||!recipe.recipeOrigin||!recipe.instructions)return
 try{
  const {entries,definitions}=await asset(),entry=entries.get(slug)
  if(!entry||entry[5].length!==recipe.items.length)return
  const rows:unknown[][]=[]
  for(const [index,item] of recipe.items.entries()){
   const proof=entry[5][index]!,definition=definitions[proof[1]]
   if(!definition||item.id!==recipe.id+':row:'+proof[0]||!permittedIngredient(item.ingredientId,definition)||
    item.productId!==undefined||item.packageBasis!==undefined||typeof item.inputAmount!=='number'||
    item.normalizedQty.unit!==item.inputUnit||item.normalizedQty.milli!==Math.round(item.inputAmount*1000)||
    typeof item.rawText!=='string')return
   rows.push([proof[0],item.inputAmount,item.inputUnit,item.rawText])
  }
  const n=recipe.recipeOrigin.originNutrition
  const evidence=[recipe.title,recipe.servings,recipe.instructions,recipe.category??null,[n.kcal,n.proteinG,n.fatG,n.carbsG],rows]
  if(await evidenceDigest(evidence)!==entry[1])return
  return {title:entry[2],instructions:entry[4],searchFields:[recipe.title,entry[2],...(entry[3]?[entry[3]]:[])]}
 }catch{
  // Offline missing assets or failed verification never mislabel user data.
  return undefined
 }
}
export function displayedStarterRecipe(recipe:ResolvedRecipe,presentation:SavedStarterPresentation|undefined,locale:ContentLocale){
 return locale==='en'&&presentation?{title:presentation.title,instructions:presentation.instructions}:{title:recipe.title,instructions:recipe.instructions}
}
export function mayBeSavedStarter(recipe:ResolvedRecipe):boolean{return candidateSlug(recipe)!==undefined}
