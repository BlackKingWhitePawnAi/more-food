import {SegmentedControl} from '../../ui/SegmentedControl'
import {useNotify} from '../../ui/notify'
import {useRef,useState} from 'react'
import {Card,Badge} from '../../ui/components'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {clockMinutes,type ThemePreference,type ThemeMode} from './theme'
import {useTheme} from './ThemeProvider'
import styles from './ThemeSettings.module.css'
export function ThemeSettings(){
 const {preference,resolved,change}=useTheme()
 const notify=useNotify()
 const [notice,setNotice]=useState(''),latest=useRef(0)
 const save=async(p:ThemePreference)=>{
  const id=++latest.current
  if(p.start===p.end){setNotice('Начало и конец ночной темы должны отличаться.');return}
  setNotice('')
  if(await change(p)||id!==latest.current)return
  const message='Не удалось сохранить тему. Предыдущая тема сохранена.';setNotice(message);notify(message,'error')
 }
 const setTime=(field:'start'|'end',value:string)=>{if(clockMinutes(value)!==null)void save({...preference,[field]:value})}
 return <Card variant="outlined" className={styles.card} aria-label="Тема приложения">
  <div className={styles.heading}><h3>Тема приложения</h3><Badge tone="neutral">{resolved==='dark'?'Тёмная':'Светлая'}</Badge></div>
  <SegmentedControl label="Режим темы" value={preference.mode} options={[{value:'light',label:'Светлая'},{value:'dark',label:'Тёмная'},{value:'schedule',label:'По расписанию'}]} onChange={mode=>void save({...preference,mode:mode as ThemeMode})}/>
  {preference.mode==='schedule'&&<div className={styles.times}>
    <FloatingLabel caption={<>Начало ночной темы</>}><input type="time" value={preference.start} onChange={e=>setTime('start',e.currentTarget.value)}/></FloatingLabel>
    <FloatingLabel caption={<>Конец ночной темы</>}><input type="time" value={preference.end} onChange={e=>setTime('end',e.currentTarget.value)}/></FloatingLabel>
  </div>}
  {notice&&<small role="status">{notice}</small>}
 </Card>
}
