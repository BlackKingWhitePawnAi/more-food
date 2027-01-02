import {useState,type FormEvent,type RefObject} from 'react'
import {OriginalLanguageEditor,useOriginalTextLanguages} from '../../i18n/free-text/react'
import {useLocale} from '../../i18n/react'
import {message as describeMessage} from '../../i18n/message'
import {VENUE_KINDS,type VenueDraft,type VenueKind,type VenueRecord} from '../../domain/venues'
import {venues,venueFailureMessage} from '../../infrastructure/venues/repository'
import {validPoint} from '../../infrastructure/geo/overpass'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {RequiredText} from '../../ui/RequiredText'
import {Button} from '../../ui/components'
import {useAction} from '../planning/common'
import {useNotify} from '../../ui/notify'
import {annotateSavedVenue} from './sourceLanguage'
import {tileProvenance} from './visiblePois'
import styles from './Map.module.css'

const coordinate=(s:string)=>s.trim()&&/^[-+]?\d+(?:[.,]\d+)?$/.test(s.trim())?Number(s.replace(',','.')):NaN
export type FormDraft=Pick<VenueDraft,'id'|'source'|'favorite'>&Partial<VenueDraft>
export function VenueEditor({draft,editing,onSaved,onCancel,restaurantOnly=false,returnFocusRef}:{draft:FormDraft;editing:boolean;onSaved:(v:VenueRecord)=>void;onCancel:()=>void;restaurantOnly?:boolean;returnFocusRef?:RefObject<HTMLElement|null>}){
 const {t}=useLocale()
 const a=useAction(error=>venueFailureMessage(error)??describeMessage('notice.saveFailed')),notify=useNotify()
 const [nameText,setNameText]=useState(draft.name??'')
 const source=useOriginalTextLanguages({kind:'venue',initialId:editing?draft.id:undefined,initialText:{name:draft.name}})
 function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const data=new FormData(e.currentTarget)
  const name=String(data.get('name')??'').trim(),kind=String(data.get('kind')) as VenueKind,lat=coordinate(String(data.get('lat'))),lng=coordinate(String(data.get('lng'))),address=String(data.get('address')??'').trim()
  if(!name||!VENUE_KINDS.includes(kind)||restaurantOnly&&kind==='grocery'||!validPoint({lat,lng})){a.fail(describeMessage('map.invalidVenue'),e.currentTarget);return}
  const {address:old,...base}=draft;void old
  void a.run(async()=>{const saved=await venues.save({...base,name,kind,lat,lng,...(address?{address}:{})});if(!await annotateSavedVenue({id:base.id,name},saved,source.save))notify(describeMessage('sourceLanguage.saveFailed'),'error');onSaved(saved)},describeMessage('map.saved'))
 }
 return <EntityDialogShell testId="map.venue.editor" title={editing?t('map.editVenue'):t('map.addVenue')} onCancel={onCancel} returnFocusRef={returnFocusRef} dirtyOnClose={source.dirty?true:undefined} operation={{status:a.busy?'running':'draft'}}>{close=><form className={styles.form} onSubmit={submit} noValidate>
  <FloatingLabel caption={<><RequiredText>{t('common.name')}</RequiredText></>}><input data-testid="map.venue.name" required name="name" value={nameText} onChange={e=>setNameText(e.target.value)} lang={source.language('name',nameText.trim())} dir="auto"/></FloatingLabel>
  <OriginalLanguageEditor controller={source} fields={[{field:'name',label:t('common.name'),text:nameText.trim()}]} disabled={a.busy}/>
  <FloatingLabel caption={<><RequiredText>{t('map.kind')}</RequiredText></>}><select data-testid="map.venue.kind" name="kind" required defaultValue={draft.kind??''}><option value="">{t('map.chooseKind')}</option>{VENUE_KINDS.filter(k=>!restaurantOnly||k!=='grocery').map(k=><option key={k} value={k}>{t(`map.kind.${k}`)}</option>)}</select></FloatingLabel>
  <FloatingLabel caption={<>{t('map.address')}</>}><input data-testid="map.venueEditor.address" name="address" defaultValue={draft.address??''}/></FloatingLabel>
  <div className={styles.coords}><FloatingLabel caption={<><RequiredText>{t('map.latitude')}</RequiredText></>}><input data-testid="map.venue.latitude" required inputMode="decimal" name="lat" defaultValue={draft.lat??''}/></FloatingLabel><FloatingLabel caption={<><RequiredText>{t('map.longitude')}</RequiredText></>}><input data-testid="map.venue.longitude" required inputMode="decimal" name="lng" defaultValue={draft.lng??''}/></FloatingLabel></div>
  {(draft.source==='osm'||tileProvenance(draft))&&<small>{tileProvenance(draft)?t('map.osmTileSource'):t('map.osmSource')}</small>}
  {a.error&&<p className={styles.error}>{a.error}</p>}
  <div className={styles.actions}><Button data-testid="map.venue.save" disabled={a.busy} type="submit">{t('map.saveVenue')}</Button><Button data-testid="map.venueEditor.cancel" variant="text" onClick={close}>{t('common.cancel')}</Button></div></form>}</EntityDialogShell>
}
