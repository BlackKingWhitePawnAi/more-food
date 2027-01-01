import {foodLabels} from '../../infrastructure/vision/labels'
import type {BuiltInLocale} from '../locale'
import type {UnionFoodCandidate} from '../../infrastructure/vision/union'

// Only the verified Food-101 and reviewed COCO food class IDs are projected.
// These are English source labels, not output of a translation model.
const knownClassIds:ReadonlySet<string>=new Set([...foodLabels,'banana','apple','sandwich','orange','broccoli','carrot','hot_dog','pizza','donut','cake'])
const englishOverrides:Readonly<Record<string,string>>={cup_cakes:'Cupcakes',donuts:'Donuts',donut:'Donut'}
export function visionCandidateName(candidate:Pick<UnionFoodCandidate,'id'|'label'>,locale:BuiltInLocale):string{
 if(locale==='ru'||!knownClassIds.has(candidate.id))return candidate.label
 const name=englishOverrides[candidate.id]??candidate.id.replaceAll('_',' ')
 return name.charAt(0).toLocaleUpperCase('en')+name.slice(1)
}
