import { useEffect, useRef, useState } from 'react'
import type { Product } from '../../domain/catalogue/types'
import { displayGTIN, normalizeGTIN } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { Badge, Button } from '../../ui/components'
import { useOperationReport, useOperationVisibility, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import { safeOffProductLink } from './productDraftMerge'
import styles from './ProductOffLookup.module.css'

type Result = {kind:'found';draft:OffDraft;requestedGtin:string} | {kind:'message';message:string}

/** The parent keys this preview by the current barcode. Editing the barcode,
 * closing the draft or switching source unmounts and cancels the request. */
export function ProductOffLookup({barcode,lookupLocal,disabled,active=true,onApply,onInvalidBarcode}:{
  barcode:string
  lookupLocal:(gtin:string)=>Promise<Product|undefined>
  disabled?:boolean;active?:boolean
  onApply:(draft:OffDraft,requestedGtin:string)=>string|undefined
  onInvalidBarcode:()=>void
}){
  const [result,setResult]=useState<Result>()
  const [loading,setLoading]=useState(false)
  const controller=useRef<AbortController|null>(null)
  const notify=useNotify()
  const visible=useOperationVisibility()
  const canNotify=useOperationVisibilityCheck()
  useOperationReport({label:'Поиск Open Food Facts',status:loading?'running':result?.kind==='found'?'ready':'draft',dirty:true},active&&(loading||result?.kind==='found'))
  // A minimized product draft never starts an external request again on its
  // own. Cancel the in-flight lookup, keeping any completed preview intact.
  useEffect(()=>{
    if((!visible||!active)&&controller.current){
      controller.current.abort();controller.current=null;setLoading(false)
      setResult({kind:'message',message:'Поиск приостановлен. При необходимости повторите его.'})
    }
  },[visible,active])
  const notifyVisible=(message:string,tone:'success'|'info'|'error'='success')=>{if(canNotify()&&!document.hidden)notify(message,tone)}
  useEffect(()=>()=>{controller.current?.abort();controller.current=null},[])
  async function search(){
    if(controller.current||disabled)return
    let gtin:string
    try{gtin=normalizeGTIN(barcode)}
    catch{
      const message='Проверьте штрихкод: нужен правильный код из 8, 12, 13 или 14 цифр.'
      setResult({kind:'message',message});notifyVisible(message,'error');onInvalidBarcode();return
    }
    const request=new AbortController()
    controller.current=request;setLoading(true);setResult(undefined)
    const isCurrent=()=>controller.current===request&&!request.signal.aborted&&canNotify()
    try{
      const existing=await lookupLocal(gtin)
      if(!isCurrent())return
      if(existing){
        const message='Товар уже есть в каталоге: '+[existing.brand,existing.name].filter(Boolean).join(' · ')+'. Откройте сохранённую карточку, чтобы изменить её.'
        setResult({kind:'message',message});notifyVisible(message,'info');return
      }
      const {lookupOffProduct}=await import('../../infrastructure/scanner/off')
      if(!isCurrent())return
      const found=await lookupOffProduct(gtin,{signal:request.signal})
      if(!isCurrent())return
      if(found.status==='found'&&found.draft.gtin14===gtin){
        setResult({kind:'found',draft:found.draft,requestedGtin:gtin})
        return
      }
      const message=found.status==='found'?'Получены сведения о другом товаре. Проверьте штрихкод.':found.reason+(found.retryAfterSeconds!==undefined?' Повторите не раньше чем через '+found.retryAfterSeconds+' сек.':'')
      setResult({kind:'message',message})
      if(found.status!=='cancelled')notifyVisible(message,found.status==='not_found'?'info':'error')
    }catch{
      if(!isCurrent())return
      const message='Не удалось проверить товар. Повторите попытку или заполните карточку вручную.'
      setResult({kind:'message',message});notifyVisible(message,'error')
    }finally{if(controller.current===request){controller.current=null;setLoading(false)}}
  }
  function cancel(){
    controller.current?.abort();controller.current=null;setLoading(false)
    setResult({kind:'message',message:'Поиск отменён. Можно заполнить карточку вручную.'})
  }
  const draft=result?.kind==='found'?result.draft:undefined
  const nutrition=draft?.nutrition??draft?.unconfirmedNutrition
  const link=safeOffProductLink(draft?.provenance.sourceUrl)
  return <section className={styles.lookup} aria-label="Поиск товара по штрихкоду" aria-busy={loading}>
    <p>По нажатию отправим в Open Food Facts только штрихкод{barcode.trim()?' '+barcode.trim():''}. Фото и данные каталога не отправляются.</p>
    <div className={styles.actions}>
      <Button icon="search" variant="tonal" disabled={disabled||loading||!barcode.trim()||Boolean(draft)} onClick={()=>void search()}>Найти в Open Food Facts</Button>
      {loading&&<Button variant="secondary" onClick={cancel}>Отменить поиск</Button>}
    </div>
    {loading&&<p role="status">Поиск товара…</p>}
    {result?.kind==='message'&&<p>{result.message}</p>}
    {draft&&result?.kind==='found'&&<section className={styles.preview} aria-label="Найденные данные Open Food Facts">
      <Badge tone="info">Проверьте данные по упаковке</Badge>
      <strong>{draft.name??'Название не указано'}</strong>
      <p>Штрихкод: {displayGTIN(draft.gtin14)}</p>
      <p>Бренд: {draft.brand??'не указан'}</p>
      <p>Фасовка: {draft.packageQty!==undefined&&draft.packageUnit?draft.packageQty/1000+' '+(draft.packageUnit==='g'?'г':'мл'):'не указана'}</p>
      {nutrition&&<>
        <p>{draft.nutrition?'КБЖУ на '+(draft.nutrition.basis==='per100g'?'100 г':'100 мл'):'КБЖУ · база не подтверждена'}</p>
        <dl className={styles.metrics}>{([
          ['ккал',nutrition.kcal],['Белки, г',nutrition.proteinG],['Жиры, г',nutrition.fatG],['Углеводы, г',nutrition.carbsG],
        ] as const).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===null?'Неизвестно':value.toLocaleString('ru-RU')}</dd></div>)}</dl>
      </>}
      <p>Состав: {draft.composition??'не указан'}</p>
      <p>Источник: {link?<a href={link} target="_blank" rel="noopener noreferrer">Open Food Facts</a>:'Open Food Facts'} · {draft.provenance.license}</p>
      {draft.imageUrl&&<p>Фото доступно: его можно будет загрузить отдельно.</p>}
      {draft.missing.length>0&&<p>Не найдено: {draft.missing.join(', ')}.</p>}
      {draft.ambiguous.length>0&&<p>Требует уточнения: {draft.ambiguous.join(', ')}.</p>}
      <p>Заполненные поля не заменятся без вашего решения. Товар сохранится только после отдельного нажатия «Сохранить».</p>
      <div className={styles.actions}><Button icon="check" disabled={disabled} onClick={()=>{
        const error=onApply(draft,result.requestedGtin)
        if(error){setResult({kind:'message',message:error});notifyVisible(error,'error')}
      }}>Перенести найденные данные</Button><Button variant="secondary" onClick={()=>setResult(undefined)}>Не переносить</Button></div>
    </section>}
  </section>
}
