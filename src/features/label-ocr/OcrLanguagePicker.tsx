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
      <SearchSelect label="Второй язык (необязательно)" options={extraOptions} value={secondary??''} disabled={disabled} onChange={value=>{
        if(!primary)return
        if(!value)onChange([primary])
        else if(isOcrLanguage(value)&&value!==primary)onChange([primary,value])
      }}/>
    </div>
    <p>Второй язык — только для смешанного текста. При первом использовании языка может понадобиться интернет.</p>
    <p>Поля лучше заполняются на русском и английском. Для других языков проверьте текст и заполните поля вручную.</p>
  </div>
}
