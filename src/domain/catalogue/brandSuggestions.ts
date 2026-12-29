import {normalizeSearch} from './validation'

/** Use only saved catalogue values, preserving their spelling on selection.
 * Deduplicate normalized spelling (not arbitrary punctuation equivalence).
 * An empty/unsearchable draft isn't a request to show the entire catalogue. */
export function brandSuggestions(brands:readonly (string|undefined)[],query:string,limit=8):string[]{
  const search=normalizeSearch(query)
  if(!search||limit<=0)return []
  const seen=new Set<string>(),matches:{brand:string;rank:number}[]=[]
  for(const source of brands){
    const brand=source?.trim()
    if(!brand)continue
    const key=brand.normalize('NFKC').toLocaleLowerCase('ru').replace(/\s+/g,' ')
    if(seen.has(key))continue
    seen.add(key)
    const normalized=normalizeSearch(brand)
    if(normalized.includes(search))matches.push({brand,rank:normalized.startsWith(search)?0:1})
  }
  return matches.sort((a,b)=>a.rank-b.rank||a.brand.localeCompare(b.brand,'ru')).slice(0,limit).map(item=>item.brand)
}
