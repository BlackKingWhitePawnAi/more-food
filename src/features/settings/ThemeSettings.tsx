import {useLocale} from '../../i18n/react'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {useNotify} from '../../ui/notify'
import {message} from '../../i18n/message'
import {useRef,useState} from 'react'
import {Card,Badge} from '../../ui/components'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {clockMinutes,type ThemePreference,type ThemeMode} from './theme'
import {useTheme} from './ThemeProvider'
import styles from './ThemeSettings.module.css'
export function ThemeSettings(){
 const {preference,resolved,change}=useTheme()
 const {t}=useLocale()
 const notify=useNotify()
 const [notice,setNotice]=useState<'theme.sameTime'|'theme.storageRollback'|undefined>(),latest=useRef(0)
 const save=async(p:ThemePreference)=>{
  const id=++latest.current
  if(p.start===p.end){setNotice('theme.sameTime');return}
  setNotice(undefined)
  if(await change(p)||id!==latest.current)return
  setNotice('theme.storageRollback');notify(message('theme.storageRollback'),'error')
 }
 const setTime=(field:'start'|'end',value:string)=>{if(clockMinutes(value)!==null)void save({...preference,[field]:value})}
 return <Card variant="outlined" className={styles.card} aria-label={t('theme.title')}>
  <div className={styles.heading}><h3>{t('theme.title')}</h3><Badge tone="neutral">{t(resolved==='dark'?'theme.dark':'theme.light')}</Badge></div>
  <SegmentedControl testId="settings.theme.choose" label={t('theme.mode')} value={preference.mode} options={[{value:'light',label:t('theme.light')},{value:'dark',label:t('theme.dark')},{value:'schedule',label:t('theme.schedule')}]} onChange={mode=>void save({...preference,mode:mode as ThemeMode})}/>
  {preference.mode==='schedule'&&<div className={styles.times}>
    <FloatingLabel caption={t('theme.start')}><input data-testid="settings.themeSettings.start" type="time" value={preference.start} onChange={e=>setTime('start',e.currentTarget.value)}/></FloatingLabel>
    <FloatingLabel caption={t('theme.end')}><input data-testid="settings.themeSettings.end" type="time" value={preference.end} onChange={e=>setTime('end',e.currentTarget.value)}/></FloatingLabel>
  </div>}
  {notice&&<small role="status">{t(notice)}</small>}
 </Card>
}
