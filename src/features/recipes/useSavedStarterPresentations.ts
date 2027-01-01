import {useEffect,useState} from 'react'
import {mayBeSavedStarter,savedStarterPresentation,type SavedStarterPresentation} from '../../i18n/content/savedStarter'
import type {StoredRecipe} from '../../infrastructure/recipes/types'

const empty:ReadonlyMap<StoredRecipe,SavedStarterPresentation>=new Map()
/** Bind a verified projection to the exact immutable query result and object.
 * An edited/restored record cannot reuse a late result for older evidence. */
export function useSavedStarterPresentations(recipes:readonly StoredRecipe[]|undefined){
 const [state,setState]=useState<{recipes:readonly StoredRecipe[];presentations:ReadonlyMap<StoredRecipe,SavedStarterPresentation>}>()
 useEffect(()=>{
  if(!recipes?.some(mayBeSavedStarter))return
  let active=true
  void Promise.all(recipes.filter(mayBeSavedStarter).map(async recipe=>[recipe,await savedStarterPresentation(recipe)] as const)).then(results=>{
   if(active)setState({recipes,presentations:new Map(results.flatMap(([recipe,presentation])=>presentation?[[recipe,presentation] as const]:[]))})
  })
  return ()=>{active=false}
 },[recipes])
 return state?.recipes===recipes?state?.presentations??empty:empty
}
