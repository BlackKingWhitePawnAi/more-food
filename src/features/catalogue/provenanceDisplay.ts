import type { FieldSource, ProductField, ProductFieldSources } from '../../domain/catalogue/types'

/** Keep a stable human-readable order without deriving field origins from a
 * row-level source. Legacy records may not have any field attribution. */
export function groupFieldSources(sources?:ProductFieldSources): Record<FieldSource,ProductField[]> {
  const grouped:Record<FieldSource,ProductField[]>={off:[],label:[],manual:[]}
  const fields:readonly ProductField[]=['name','brand','package','composition','basis','kcal','proteinG','fatG','carbsG']
  for(const field of fields){
    const source=sources?.[field]
    if(source==='off'||source==='label'||source==='manual')grouped[source].push(field)
  }
  return grouped
}

export function formatSourceDate(value?:string):string|undefined {
  if(!value)return undefined
  const date=new Date(value)
  return Number.isFinite(date.getTime())?date.toLocaleDateString('ru-RU',{dateStyle:'medium'}):undefined
}
