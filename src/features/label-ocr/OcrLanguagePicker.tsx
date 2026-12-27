import { OCR_LANGUAGES, isOcrLanguage, type OcrLanguage } from '../../infrastructure/ocr/languages'
import { SearchSelect, type SearchOption } from '../../ui/SearchSelect'
import styles from './LabelOcrDialog.module.css'

const options:readonly SearchOption[]=OCR_LANGUAGES.map(language=>({
  value:language.id,
  label:language.label.toLocaleLowerCase('ru')===language.native.toLocaleLowerCase('ru')
    ?language.label:language.label+' · '+language.native,
  keywords:[language.id,language.label,language.native,...language.aliases],
}))

export function OcrLanguagePicker({languages,onChange,disabled=false}:{languages:readonly OcrLanguage[];onChange:(values:OcrLanguage[])=>void;disabled?:boolean}) {
  const [primary,secondary]=languages
  const extraOptions:SearchOption[]=[{value:'',label:'Не добавлять'},...options.filter(option=>option.value!==primary)]
  return <div className={styles.languageSettings} role="group" aria-label="Языки распознавания">
    <div className={styles.languageChoices}>
      <SearchSelect label="Язык текста" required options={options} value={primary??''} disabled={disabled} onChange={value=>{
        if(isOcrLanguage(value))onChange(secondary&&secondary!==value?[value,secondary]:[value])
      }}/>
      <SearchSelect label="Ещё один язык (необязательно)" options={extraOptions} value={secondary??''} disabled={disabled} onChange={value=>{
        if(!primary)return
        if(!value)onChange([primary])
        else if(isOcrLanguage(value)&&value!==primary)onChange([primary,value])
      }}/>
    </div>
    <p>Выберите язык на упаковке; второй добавляйте только для смешанного текста. При первом использовании выбранного языка может понадобиться интернет.</p>
    <p>Автоматическое заполнение полей рассчитано прежде всего на русский и английский текст. На других языках проверьте текст и заполните данные вручную.</p>
  </div>
}
