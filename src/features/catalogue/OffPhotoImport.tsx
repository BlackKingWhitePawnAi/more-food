import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { useEffect, useRef, useState } from 'react'
import type { Photo } from '../../domain/catalogue/types'
import { isSafeOffImageUrl } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { Button } from '../../ui/components'
import { useOperationReport, useOperationVisibility, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import { safeOffProductLink } from './productDraftMerge'
import styles from './OffPhotoImport.module.css'

type ImportedPhoto = Omit<Photo,'id'>

/** Attribution belongs to the photo, independently of the product's data source. */
export function OffPhotoCredit({photo}:{photo:ImportedPhoto}){
  const productLink=safeOffProductLink(photo.productSourceUrl)
  const imageLink=photo.sourceId&&isSafeOffImageUrl(photo.sourceUrl,photo.sourceId)?photo.sourceUrl:undefined
  return <p className={styles.credit}>Фото: {productLink?
    <a href={productLink} target="_blank" rel="noopener noreferrer">{photo.attribution??'Open Food Facts'}</a>:
    photo.attribution??'Open Food Facts'} · {photo.license==='CC BY-SA 3.0'?<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a>:photo.license??'лицензия не указана'}{imageLink&&<> · <a href={imageLink} target="_blank" rel="noopener noreferrer">Оригинал фото</a></>}</p>
}

function LocalPhotoPreview({photo,onReady,onInvalid}:{photo:ImportedPhoto;onReady:()=>void;onInvalid:()=>void}){
  const ref=useRef<HTMLImageElement>(null)
  useEffect(()=>{
    const image=ref.current
    if(!image)return
    const url=URL.createObjectURL(photo.blob)
    image.src=url
    return ()=>{image.removeAttribute('src');URL.revokeObjectURL(url)}
  },[photo])
  return <img ref={ref} className={styles.image} alt="Предпросмотр фотографии товара Open Food Facts" onLoad={event=>{const img=event.currentTarget;if(img.naturalWidth>0&&img.naturalHeight>0&&img.naturalWidth*img.naturalHeight<=25_000_000)onReady();else onInvalid()}} onError={onInvalid} />
}

export function OffPhotoImport({draft,selected,manualPhotoChosen,disabled,active=true,onSelect,diagnosticTrace}:{
  diagnosticTrace?:DiagnosticTrace
  draft:OffDraft
  selected?:Photo
  manualPhotoChosen:boolean
  disabled?:boolean;active?:boolean
  onSelect:(photo:Photo|undefined)=>void
}){
  const [preview,setPreview]=useState<ImportedPhoto>()
  const [loading,setLoading]=useState(false)
  const [imageReady,setImageReady]=useState(false)
  const [message,setMessage]=useState('')
  const controller=useRef<AbortController|null>(null)
  const notify=useNotify()
  const visible=useOperationVisibility()
  const canNotify=useOperationVisibilityCheck()
  useOperationReport({label:'Фото Open Food Facts',status:loading?'running':'ready',dirty:true},active&&(loading||Boolean(preview)))
  useEffect(()=>{
    if((!visible||!active)&&controller.current){
      controller.current.abort();controller.current=null;setLoading(false);setMessage('Загрузка фото приостановлена.')
    }
  },[visible,active])
  const notifyVisible=(message:string)=>{if(canNotify()&&!document.hidden)notify(message,'error')}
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
        setMessage(result.reason)
        if(result.status!=='cancelled')notifyVisible(result.reason)
      }
    }catch{
      if(controller.current!==request||request.signal.aborted||!canNotify())return
      const failure='Не удалось загрузить фото Open Food Facts. Можно сохранить товар без него или выбрать своё фото.'
      setMessage(failure);notifyVisible(failure)
    }finally{
      if(controller.current===request){controller.current=null;setLoading(false)}
    }
  }
  function cancelDownload(){
    controller.current?.abort();controller.current=null
    setLoading(false);setMessage('Загрузка фото отменена.')
  }
  function clearPreview(){
    setPreview(undefined);setImageReady(false);setMessage('');onSelect(undefined)
  }
  return <section className={styles.panel} aria-label="Фото из Open Food Facts" aria-busy={loading}>
    <h4>Фото из Open Food Facts</h4>
    {!draft.imageUrl?<p>В Open Food Facts нет доступного фото. Можно выбрать своё фото ниже.</p>:<>
      <p>Фото загрузится по вашему нажатию. Оно сохранится вместе с товаром после подтверждения.</p>
      {!preview&&<div className={styles.actions}>
        <Button variant="tonal" icon="download" disabled={disabled||loading} onClick={()=>void download()}>Загрузить фото OFF</Button>
        {loading&&<Button variant="secondary" onClick={cancelDownload}>Отменить загрузку фото</Button>}
      </div>}
      {loading&&<p role="status">Загрузка фото…</p>}
      {message&&<p>{message}</p>}
      {preview&&<>
        <LocalPhotoPreview photo={preview} onReady={()=>setImageReady(true)} onInvalid={()=>{
          clearPreview()
          const failure='Фото не удалось открыть или оно слишком велико. Выберите своё фото или сохраните товар без фотографии.'
          setMessage(failure);notifyVisible(failure)
        }}/>
        <OffPhotoCredit photo={preview}/>
        {selectedPreview?<p role="status">Фото выбрано и будет сохранено вместе с товаром.</p>:
          <p>Это только предпросмотр. Выберите фото, чтобы сохранить его вместе с товаром.</p>}
        {manualPhotoChosen&&<p>У вас выбрано своё фото. Чтобы использовать фото OFF, сначала уберите выбранное фото.</p>}
        <div className={styles.actions}>
          {!selectedPreview&&<Button variant="tonal" icon="check" disabled={disabled||manualPhotoChosen||!imageReady} onClick={()=>onSelect({...preview,id:crypto.randomUUID()})}>Использовать фото OFF</Button>}
          <Button variant="secondary" disabled={disabled} onClick={clearPreview}>Не использовать фото OFF</Button>
        </div>
      </>}
    </>}
  </section>
}
