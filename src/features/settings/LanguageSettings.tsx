import {useState} from 'react'
import {Card} from '../../ui/components'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {builtInLocales,i18nPreviewEnabled,I18N_RELEASE_READY,languageNames, type LocalePreference} from '../../i18n/locale'
import {useLocale} from '../../i18n/react'
import styles from './ThemeSettings.module.css'

export function LanguageSettings(){
 const {locale,preference,t,changePreference}=useLocale()
 const [storageFailed,setStorageFailed]=useState(false)
 if(!i18nPreviewEnabled)return null
 const choice=preference.mode==='system'?'system':preference.locale
 function choose(value:string){
  const next:LocalePreference=value==='system'?{version:1,mode:'system'}:{version:1,mode:'manual',locale:value}
  setStorageFailed(!changePreference(next))
 }
 return <Card variant="outlined" className={styles.card} aria-label={t('language.title')}>
  <h3>{t('language.title')}</h3>
  <SegmentedControl testId="settings.language.choose" label={t('language.choose')} value={choice} options={[{value:'system',label:t('language.system')},...builtInLocales.map(id=>({value:id,label:languageNames[id]}))]} onChange={choose}/>
  <small aria-live="polite">{t('language.resolved',{language:languageNames[locale]})}</small>
  {preference.mode==='manual'&&!builtInLocales.some(value=>value===preference.locale)&&<small role="status">{t('language.unavailable')}</small>}
  {!I18N_RELEASE_READY&&<small>{t('language.preview')}</small>}
  {storageFailed&&<small role="status">{t('language.storageError')}</small>}
 </Card>
}
