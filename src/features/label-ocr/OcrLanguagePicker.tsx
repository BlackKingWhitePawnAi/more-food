import {useLocale} from '../../i18n/react'
import { OCR_LANGUAGES, isOcrLanguage, type OcrLanguage } from '../../infrastructure/ocr/languages'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import styles from './LabelOcrDialog.module.css'

export function OcrLanguagePicker({languages,onChange,disabled=false}:{languages:readonly OcrLanguage[];onChange:(values:OcrLanguage[])=>void;disabled?:boolean}) {
  const {locale,t}=useLocale()
  const options:SearchOption[]=OCR_LANGUAGES.map(language=>{
    const label=t(`ocr.language.${language.id}` as const)
    return {value:language.id,label:label.toLocaleLowerCase(locale)===language.native.toLocaleLowerCase(locale)?label:label+' · '+language.native,
      keywords:[language.id,label,language.label,language.native,...language.aliases]}
  }).sort((a,b)=>a.label.localeCompare(b.label,locale))
  const [primary,secondary]=languages
  const extraOptions:SearchOption[]=[{value:'',label:t('ocr.language.none')},...options.filter(option=>option.value!==primary)]
  return <div className={styles.languageSettings} role="group" aria-label={t('ocr.language.group')}>
    <div className={styles.languageChoices}>
      <SearchSelect testId="labelOcr.ocrLanguagePicker.primary" label={t('ocr.language.primary')} required options={options} value={primary??''} disabled={disabled} onChange={value=>{
        if(isOcrLanguage(value))onChange(secondary&&secondary!==value?[value,secondary]:[value])
      }}/>
      <SearchSelect testId="labelOcr.ocrLanguagePicker.secondary" label={t('ocr.language.secondary')} options={extraOptions} value={secondary??''} disabled={disabled} onChange={value=>{
        if(!primary)return
        if(!value)onChange([primary])
        else if(isOcrLanguage(value)&&value!==primary)onChange([primary,value])
      }}/>
    </div>
    <p>{t('ocr.language.secondaryHelp')}</p>
    <p>{t('ocr.language.languageHelp')}</p>
  </div>
}
