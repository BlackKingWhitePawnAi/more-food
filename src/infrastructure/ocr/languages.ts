import manifest from './model-manifest.json'

// Actual model IDs in the pinned manifest. The test checks exact agreement.
const modelIds = ["afr","amh","ara","asm","aze","aze_cyrl","bel","ben","bod","bos","bre","bul","cat","ceb","ces","chi_sim","chi_sim_vert","chi_tra","chi_tra_vert","chr","cos","cym","dan","deu","deu_latf","div","dzo","ell","eng","enm","epo","est","eus","fao","fas","fil","fin","fra","frm","fry","gla","gle","glg","grc","guj","hat","heb","hin","hrv","hun","hye","iku","ind","isl","ita","ita_old","jav","jpn","jpn_vert","kan","kat","kat_old","kaz","khm","kir","kmr","kor","kor_vert","lao","lat","lav","lit","ltz","mal","mar","mkd","mlt","mon","mri","msa","mya","nep","nld","nor","oci","ori","pan","pol","por","pus","que","ron","rus","san","sin","slk","slv","snd","spa","spa_old","sqi","srp","srp_latn","sun","swa","swe","syr","tam","tat","tel","tgk","tha","tir","ton","tur","uig","ukr","urd","uzb","uzb_cyrl","vie","yid","yor"] as const
export type OcrLanguage = typeof modelIds[number]
export interface OcrLanguageOption {
  id:OcrLanguage
  label:string
  native:string
  aliases:readonly string[]
  bytes:number
}

const allowed=new Set<string>(modelIds)
export const OCR_LANGUAGES:readonly OcrLanguageOption[]=Object.freeze(manifest.models.map(model=>({
  id:model.id as OcrLanguage,label:model.label,native:model.native,aliases:model.aliases,bytes:model.compressedBytes,
})).sort((a,b)=>a.label.localeCompare(b.label,'ru')))

const localeMap=new Map<string,OcrLanguage>()
for(const model of manifest.models)for(const locale of model.locales)localeMap.set(locale.toLowerCase(),model.id as OcrLanguage)

export function isOcrLanguage(value:unknown):value is OcrLanguage {
  return typeof value==='string'&&allowed.has(value)
}

/** Browser locale affects only the initial suggestion. No location lookup or
 * automatic extra English model; the selected language is the only model used. */
export function defaultOcrLanguage(locales?:readonly string[]):OcrLanguage {
  const candidates=locales??(typeof navigator==='undefined'?[]:
    navigator.languages?.length?navigator.languages:navigator.language?[navigator.language]:[])
  for(const candidate of candidates){
    try{
      const locale=new Intl.Locale(candidate)
      const lang=locale.language.toLowerCase()
      const script=locale.script?.toLowerCase()??locale.maximize().script?.toLowerCase()
      const exact=localeMap.get(locale.baseName.toLowerCase())
      if(exact&&locale.script)return exact
      const model=script?localeMap.get(lang+'-'+script):undefined
      if(model)return model
      // For these languages different scripts really are different models.
      // An explicitly unsupported script should not silently become another.
      if(locale.script&&['az','uz','sr','zh','ku','pa'].includes(lang))continue
      const fallback=exact??localeMap.get(lang)
      if(fallback)return fallback
    }catch{/* Invalid language tag: try the next browser preference. */}
  }
  return 'rus'
}

/** Return a new validated list; reject malformed, duplicate or >2 explicit
 * choices, never silently substitute languages. */
export function validateOcrLanguages(value:unknown):OcrLanguage[]|undefined {
  if(!Array.isArray(value)||value.length<1||value.length>2||!value.every(isOcrLanguage)||new Set(value).size!==value.length)return undefined
  return [...value]
}
