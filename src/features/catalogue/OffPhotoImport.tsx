import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { useEffect, useRef, useState } from 'react'
import {useLocale} from '../../i18n/react'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import type { Photo } from '../../domain/catalogue/types'
import { isSafeOffImageUrl } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import type { OffImageFailureCode } from '../../infrastructure/scanner/offImage'
import { Button } from '../../ui/components'
import { useOperationReport, useOperationVisibility, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import { safeOffProductLink } from './productDraftMerge'
import styles from './OffPhotoImport.module.css'

type ImportedPhoto = Omit<Photo,'id'>

function photoFailureMessage(reason:OffImageFailureCode):MessageInput{
 switch(reason){
  case 'cancelled':return message('off.photoCancelled')
  case 'invalidResponse':return message('off.reason.photoInvalidResponse')
  case 'unavailable':return message('off.reason.photoUnavailable')
  case 'invalidUrl':return message('off.reason.photoInvalidUrl')
  case 'active':return message('off.reason.photoActive')
 }
}

/** Attribution belongs to the photo, independently of the product's data source. */
export function OffPhotoCredit({photo}:{photo:ImportedPhoto}){
  const {t}=useLocale()
  const productLink=safeOffProductLink(photo.productSourceUrl)
  const imageLink=photo.sourceId&&isSafeOffImageUrl(photo.sourceUrl,photo.sourceId)?photo.sourceUrl:undefined
  return <p className={styles.credit}>{t('off.photoCredit')} {productLink?
    <a data-testid="catalogue.offPhoto.product" href={productLink} target="_blank" rel="noopener noreferrer">{photo.attribution??'Open Food Facts'}</a>:
    photo.attribution??'Open Food Facts'} · {photo.license==='CC BY-SA 3.0'?<a data-testid="catalogue.offPhoto.license" href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a>:photo.license??t('off.licenseMissing')}{imageLink&&<> · <a data-testid="catalogue.offPhotoImport.photoOriginal" href={imageLink} target="_blank" rel="noopener noreferrer">{t('off.photoOriginal')}</a></>}</p>
}

function LocalPhotoPreview({photo,onReady,onInvalid}:{photo:ImportedPhoto;onReady:()=>void;onInvalid:()=>void}){
  const {t}=useLocale()
  const ref=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    const image=ref.current
    if(!image)return
    const url=URL.createObjectURL(photo.blob)
    image.src=url
    return ()=>{image.removeAttribute('src');URL.revokeObjectURL(url)}
  },[photo])
  return <img ref={ref} className={styles.image} alt={t('off.photoAlt')} onLoad={event=>{const img=event.currentTarget;if(img.naturalWidth>0&&img.naturalHeight>0&&img.naturalWidth*img.naturalHeight<=25_000_000)onReady();else onInvalid()}} onError={onInvalid} />
}

export function OffPhotoImport({draft,selected,manualPhotoChosen,disabled,active=true,onSelect,diagnosticTrace}:{
  diagnosticTrace?:DiagnosticTrace
  draft:OffDraft
  selected?:Photo
  manualPhotoChosen:boolean
  disabled?:boolean;active?:boolean
  onSelect:(photo:Photo|undefined)=>void
}){
  const {t}=useLocale()
  const [preview,setPreview]=useState<ImportedPhoto>()
  const [loading,setLoading]=useState(false)
  const [imageReady,setImageReady]=useState(false)
  const [notice,setMessage]=useState<MessageInput>('')
  const controller=useRef<AbortController|null>(null)
  const notify=useNotify()
  const visible=useOperationVisibility()
  const canNotify=useOperationVisibilityCheck()
  useOperationReport({label:t('off.photoLabel'),status:loading?'running':'ready',dirty:true},active&&(loading||Boolean(preview)))
  useEffect(()=>{
    if((!visible||!active)&&controller.current){
      controller.current.abort();controller.current=null;setLoading(false);setMessage(message('off.photoPaused'))
    }
  },[visible,active])
  const notifyVisible=(message:MessageInput)=>{if(canNotify()&&!document.hidden)notify(message,'error')}
  useEffect(()=>()=>{controller.current?.abort();controller.current=null},[])
  const selectedPreview=Boolean(preview&&selected?.blob===preview.blob)
  async function download(){
    if(controller.current||!draft.imageUrl)return
    const request=new AbortController()
    controller.current=request
    setLoading(true);setMessage('')
    try{
      // No third-party image URL is ever attached to an img element. Fetch
      // only after this explicit click, then display a local Blob URL.
      const {downloadOffImage}=await import('../../infrastructure/scanner/offImage')
      if(request.signal.aborted||!canNotify())return
      const result=await downloadOffImage(draft,{signal:request.signal,diagnosticTrace})
      if(controller.current!==request||request.signal.aborted||!canNotify())return
      if(result.status==='downloaded'){setImageReady(false);setPreview(result.photo)}
      else {
        const failure=photoFailureMessage(result.reasonCode)
        setMessage(failure)
        if(result.status!=='cancelled')notifyVisible(failure)
      }
    }catch{
      if(controller.current!==request||request.signal.aborted||!canNotify())return
      const failure=message('off.photoFailed')
      setMessage(failure);notifyVisible(failure)
    }finally{
      if(controller.current===request){controller.current=null;setLoading(false)}
    }
  }
  function cancelDownload(){
    controller.current?.abort();controller.current=null
    setLoading(false);setMessage(message('off.photoCancelled'))
  }
  function clearPreview(){
    setPreview(undefined);setImageReady(false);setMessage('');onSelect(undefined)
  }
  return <section className={styles.panel} aria-label={t('off.photoTitle')} aria-busy={loading}>
    <h4>{t('off.photoTitle')}</h4>
    {!draft.imageUrl?<p>{t('off.photoUnavailable')}</p>:<>
      <p>{t('off.photoConsent')}</p>
      {!preview&&<div className={styles.actions}>
        <Button data-testid="catalogue.offPhotoImport.photoDownload" variant="tonal" icon="download" disabled={disabled||loading} onClick={()=>void download()}>{t('off.photoDownload')}</Button>
        {loading&&<Button data-testid="catalogue.offPhotoImport.photoCancelDownload" variant="secondary" onClick={cancelDownload}>{t('off.photoCancelDownload')}</Button>}
      </div>}
      {loading&&<p role="status">{t('off.photoLoading')}</p>}
      {notice&&<p>{renderMessage(t,notice)}</p>}
      {preview&&<>
        <LocalPhotoPreview photo={preview} onReady={()=>setImageReady(true)} onInvalid={()=>{
          clearPreview()
          const failure=message('off.photoInvalid')
          setMessage(failure);notifyVisible(failure)
        }}/>
        <OffPhotoCredit photo={preview}/>
        {selectedPreview?<p role="status">{t('off.photoSelected')}</p>:
          <p>{t('off.photoPreviewHelp')}</p>}
        {manualPhotoChosen&&<p>{t('off.photoManualChosen')}</p>}
        <div className={styles.actions}>
          {!selectedPreview&&<Button data-testid="catalogue.offPhotoImport.photoUse" variant="tonal" icon="check" disabled={disabled||manualPhotoChosen||!imageReady} onClick={()=>onSelect({...preview,id:crypto.randomUUID()})}>{t('off.photoUse')}</Button>}
          <Button data-testid="catalogue.offPhotoImport.photoSkip" variant="secondary" disabled={disabled} onClick={clearPreview}>{t('off.photoSkip')}</Button>
        </div>
      </>}
    </>}
  </section>
}
