import {offFailureMessage,offDraftIssueMessage} from '../../i18n/offFailure'
import { useEffect, useRef, useState } from 'react'
import {useLocale} from '../../i18n/react'
import {createTranslator} from '../../i18n/translate'
import {message,renderMessage,type MessageInput} from '../../i18n/message'
import type {Translate} from '../../i18n/types'
import type { Product } from '../../domain/catalogue/types'
import { displayGTIN, normalizeGTIN } from '../../domain/catalogue/validation'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { Badge, Button } from '../../ui/components'
import { useOperationReport, useOperationVisibility, useOperationVisibilityCheck } from '../../app/operations'
import { useNotify } from '../../ui/notify'
import { safeOffProductLink } from './productDraftMerge'
import styles from './ProductOffLookup.module.css'

type Result = {kind:'found';draft:OffDraft;requestedGtin:string} | {kind:'message';message:MessageInput}

// The OFF mapper and merge helper still expose legacy Russian strings. Translate
// only exact app-generated values; leave unrecognized payloads intact.
const legacyT=createTranslator('ru')

function legacyField(t:Translate,value:string):string{
  switch(value){
    case legacyT('common.name'):return t('common.name')
    case legacyT('common.brand'):return t('common.brand')
    case legacyT('off.field.composition'):return t('off.field.composition')
    case legacyT('off.field.packaging'):return t('off.field.packaging')
    case legacyT('off.field.nutrition'):return t('off.field.nutrition')
    case legacyT('off.field.kcal'):return t('off.field.kcal')
    case legacyT('common.nutrient.proteinG'):return t('common.nutrient.proteinG')
    case legacyT('common.nutrient.fatG'):return t('common.nutrient.fatG')
    case legacyT('off.field.carbs'):return t('off.field.carbs')
    case legacyT('off.ambiguous.packaging'):return t('off.ambiguous.packaging')
    case legacyT('off.ambiguous.nutritionMissing'):return t('off.ambiguous.nutritionMissing')
    case legacyT('off.ambiguous.nutritionBases'):return t('off.ambiguous.nutritionBases')
    case legacyT('off.ambiguous.energy'):return t('off.ambiguous.energy')
    case legacyT('off.ambiguous.basisUnknown'):return t('off.ambiguous.basisUnknown')
    case legacyT('off.ambiguous.conflict',{field:legacyT('off.field.kcal')}):return t('off.ambiguous.conflict',{field:t('off.field.kcal')})
    case legacyT('off.ambiguous.conflict',{field:legacyT('common.nutrient.proteinG')}):return t('off.ambiguous.conflict',{field:t('common.nutrient.proteinG')})
    case legacyT('off.ambiguous.conflict',{field:legacyT('common.nutrient.fatG')}):return t('off.ambiguous.conflict',{field:t('common.nutrient.fatG')})
    case legacyT('off.ambiguous.conflict',{field:legacyT('off.field.carbs')}):return t('off.ambiguous.conflict',{field:t('off.field.carbs')})
    default:return t('catalogue.unknown')
  }
}

/** The parent keys this preview by the current barcode. Editing the barcode,
 * closing the draft or switching source unmounts and cancels the request. */
export function ProductOffLookup({barcode,lookupLocal,disabled,active=true,onApply,onInvalidBarcode}:{
  barcode:string
  lookupLocal:(gtin:string)=>Promise<Product|undefined>
  disabled?:boolean;active?:boolean
  onApply:(draft:OffDraft,requestedGtin:string)=>MessageInput|undefined
  onInvalidBarcode:()=>void
}){
  const {t,locale}=useLocale()
  const [result,setResult]=useState<Result>()
  const [loading,setLoading]=useState(false)
  const controller=useRef<AbortController|null>(null)
  const notify=useNotify()
  const visible=useOperationVisibility()
  const canNotify=useOperationVisibilityCheck()
  useOperationReport({label:t('off.lookupLabel'),status:loading?'running':result?.kind==='found'?'ready':'draft',dirty:true},active&&(loading||result?.kind==='found'))
  // A minimized product draft never starts an external request again on its
  // own. Cancel the in-flight lookup, keeping any completed preview intact.
  useEffect(()=>{
    if((!visible||!active)&&controller.current){
      controller.current.abort();controller.current=null;setLoading(false)
      setResult({kind:'message',message:message('scanner.offPaused')})
    }
  },[visible,active])
  const notifyVisible=(message:MessageInput,tone:'success'|'info'|'error'='success')=>{if(canNotify()&&!document.hidden)notify(message,tone)}
  useEffect(()=>()=>{controller.current?.abort();controller.current=null},[])
  async function search(){
    if(controller.current||disabled)return
    let gtin:string
    try{gtin=normalizeGTIN(barcode)}
    catch{
      const failure=message('off.invalidBarcode')
      setResult({kind:'message',message:failure});notifyVisible(failure,'error');onInvalidBarcode();return
    }
    const request=new AbortController()
    controller.current=request;setLoading(true);setResult(undefined)
    const isCurrent=()=>controller.current===request&&!request.signal.aborted&&canNotify()
    try{
      const existing=await lookupLocal(gtin)
      if(!isCurrent())return
      if(existing){
        const failure=message('off.existing',{name:[existing.brand,existing.name].filter(Boolean).join(' · ')})
        setResult({kind:'message',message:failure});notifyVisible(failure,'info');return
      }
      const {lookupOffProduct}=await import('../../infrastructure/scanner/off')
      if(!isCurrent())return
      const found=await lookupOffProduct(gtin,{signal:request.signal})
      if(!isCurrent())return
      if(found.status==='found'&&found.draft.gtin14===gtin){
        setResult({kind:'found',draft:found.draft,requestedGtin:gtin})
        return
      }
      let failure:MessageInput=found.status==='found'?message('off.mismatch'):offFailureMessage(found)
      if(found.status!=='found'&&found.retryAfterSeconds!==undefined){
        const count=found.retryAfterSeconds
        if(found.reasonCode==='retry')failure=message('off.reason.rateRetry',{count})
        else if(found.reasonCode==='rateLimit')failure=message('off.reason.limitedRetry',{count})
        else failure=message('off.reason.rateRetry',{count})
      }
      setResult({kind:'message',message:failure})
      if(found.status!=='cancelled')notifyVisible(failure,found.status==='not_found'?'info':'error')
    }catch{
      if(!isCurrent())return
      const failure=message('off.checkFailed')
      setResult({kind:'message',message:failure});notifyVisible(failure,'error')
    }finally{if(controller.current===request){controller.current=null;setLoading(false)}}
  }
  function cancel(){
    controller.current?.abort();controller.current=null;setLoading(false)
    setResult({kind:'message',message:message('off.cancelledManual')})
  }
  const draft=result?.kind==='found'?result.draft:undefined
  const nutrition=draft?.nutrition??draft?.unconfirmedNutrition
  const link=safeOffProductLink(draft?.provenance.sourceUrl)
  return <section className={styles.lookup} aria-label={t('off.ariaLookup')} aria-busy={loading}>
    <p>{barcode.trim()?t('off.privacyCode',{code:barcode.trim()}):t('off.privacy')}</p>
    <div className={styles.actions}>
      <Button data-testid="catalogue.productOffLookup.offSearch" icon="search" variant="tonal" disabled={disabled||loading||!barcode.trim()||Boolean(draft)} onClick={()=>void search()}>{t('scanner.offSearch')}</Button>
      {loading&&<Button data-testid="catalogue.productOffLookup.cancelLookup" variant="secondary" onClick={cancel}>{t('off.cancelLookup')}</Button>}
    </div>
    {loading&&<p role="status">{t('off.searching')}</p>}
    {result?.kind==='message'&&<p>{renderMessage(t,result.message)}</p>}
    {draft&&result?.kind==='found'&&<section className={styles.preview} aria-label={t('off.previewAria')}>
      <Badge tone="info">{t('catalogue.checkPackage')}</Badge>
      <strong>{draft.name??t('scanner.nameMissing')}</strong>
      <p>{t('off.barcode',{code:displayGTIN(draft.gtin14)})}</p>
      <p>{t('scanner.brand',{value:draft.brand??t('scanner.notSpecified')})}</p>
      <p>{t('off.packaging',{value:draft.packageQty!==undefined&&draft.packageUnit?t('off.quantity',{quantity:draft.packageQty/1000,unit:t(`common.unit.${draft.packageUnit}`)}):t('off.packageMissing')})}</p>
      {nutrition&&<>
        <p>{draft.nutrition?t(draft.nutrition.basis==='per100g'?'catalogue.nutrition100g':'catalogue.nutrition100ml'):t('catalogue.unconfirmedBasis')}</p>
        <dl className={styles.metrics}>{([
          ['kcal',nutrition.kcal],['proteinG',nutrition.proteinG],['fatG',nutrition.fatG],['carbsG',nutrition.carbsG],
        ] as const).map(([key,value])=><div key={key}><dt>{key==='kcal'?t('catalogue.metric.kcal'):t(`recipe.nutrition.${key}`)}</dt><dd>{value===null?t('catalogue.unknown'):value.toLocaleString(locale)}</dd></div>)}</dl>
      </>}
      <p>{t('scanner.composition',{value:draft.composition??t('scanner.notSpecified')})}</p>
      <p>{t('catalogue.sourcePrefix')} {link?<a data-testid="catalogue.lookup.source" href={link} target="_blank" rel="noopener noreferrer">Open Food Facts</a>:'Open Food Facts'} · {draft.provenance.license}</p>
      {draft.imageUrl&&<p>{t('off.photoAvailable')}</p>}
      {draft.missing.length>0&&<p>{t('catalogue.offMissing',{fields:draft.missing.map((value,index)=>draft.issues?renderMessage(t,offDraftIssueMessage(draft,'missing',index)):legacyField(t,value)).join(', ')})}</p>}
      {draft.ambiguous.length>0&&<p>{t('catalogue.offAmbiguous',{fields:draft.ambiguous.map((value,index)=>draft.issues?renderMessage(t,offDraftIssueMessage(draft,'ambiguous',index)):legacyField(t,value)).join(', ')})}</p>}
      <p>{t('off.saveHelp')}</p>
      <div className={styles.actions}><Button data-testid="catalogue.productOffLookup.transfer" icon="check" disabled={disabled} onClick={()=>{
        const error=onApply(draft,result.requestedGtin)
        if(error){const failure=error;setResult({kind:'message',message:failure});notifyVisible(failure,'error')}
      }}>{t('off.transfer')}</Button><Button data-testid="catalogue.productOffLookup.skipTransfer" variant="secondary" onClick={()=>setResult(undefined)}>{t('off.skipTransfer')}</Button></div>
    </section>}
  </section>
}
