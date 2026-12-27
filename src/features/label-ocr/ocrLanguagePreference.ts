import { defaultOcrLanguage, validateOcrLanguages, type OcrLanguage } from '../../infrastructure/ocr/languages'

/** Only explicit language IDs, never text, photos or product data. */
export const OCR_LANGUAGE_PREFERENCE_KEY = 'more-food:ocr-languages:v1'
type PreferenceStorage = Pick<Storage,'getItem'|'setItem'>

function browserStorage():PreferenceStorage|undefined {
  try{return typeof window==='undefined'?undefined:window.localStorage}catch{return undefined}
}

export function readOcrLanguagePreference(storage:PreferenceStorage|undefined=browserStorage(),locales?:readonly string[]):OcrLanguage[] {
  try{
    const raw=storage?.getItem(OCR_LANGUAGE_PREFERENCE_KEY)
    if(raw){
      const saved:unknown=JSON.parse(raw)
      if(saved&&typeof saved==='object'&&'version' in saved&&saved.version===1&&'languages' in saved){
        const languages=validateOcrLanguages(saved.languages)
        if(languages)return languages
      }
    }
  }catch{/* Storage is optional; a fresh browser suggestion still works. */}
  return [defaultOcrLanguage(locales)]
}

export function saveOcrLanguagePreference(languages:readonly OcrLanguage[],storage:PreferenceStorage|undefined=browserStorage()):void {
  const valid=validateOcrLanguages(languages)
  if(!valid)return
  try{storage?.setItem(OCR_LANGUAGE_PREFERENCE_KEY,JSON.stringify({version:1,languages:valid}))}
  catch{/* Selected language remains usable in this dialog. */}
}
