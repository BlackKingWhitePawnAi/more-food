import {productPresentation} from '../../i18n/content/products'
import {quantityFailureMessage} from '../../i18n/quantityFailure'
import {stockReceiptLegacyFailureMessage,stockReceiptPlanningFailureMessage,stockReceiptQuantityFailureMessage} from '../../i18n/stockReceiptFailure'
import {planningFailureMessage} from '../../i18n/planningFailure'
import {planningFailureField,PlanningDetailError} from '../../infrastructure/planning/failures'
import {useLocale} from '../../i18n/react'
import {createTranslator} from '../../i18n/translate'
import {message,type MessageInput} from '../../i18n/message'
import {SegmentedControl} from '../../ui/SegmentedControl'
import {InfoBadgePopover} from '../../ui/InfoBadgePopover'
import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useCallback,useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {planning} from '../../infrastructure/planning/repository'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {RequiredText} from '../../ui/RequiredText'
import {ChoiceGroup} from '../../ui/ChoiceGroup'
import {normalizeQuantity} from '../../domain/quantities'
import {Button} from '../../ui/components'
import {useNotify} from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import {clearFieldError,markFieldError,refreshFieldError,validateRequiredFieldsMessage,type NativeValidationMessage} from '../../ui/formValidation'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import {amountInput,useAction,useCurrentLocalDate} from './common'
import {onePurchaseUnit} from './receiptQuantity'
import {estimatedPurchaseExpiry,purchaseQuantityAfterSelection,convertPurchaseAmountMode} from '../../domain/catalogue/productDefaults'
import styles from './Planning.module.css'

// Translate exact known legacy quantity and stock-repository diagnostics at the UI boundary.
// Unknown diagnostics remain the original payload until their domain producers expose typed messages.
const legacyT=createTranslator('ru')
const legacyKeys=[
  'stockReceipt.errorFutureHome',
  'stockReceipt.errorFuturePurchase',
  'stockReceipt.errorExpiryHome',
  'stockReceipt.errorExpiryPurchase',
  'stockReceipt.errorDate',
  'stockReceipt.errorKeyHome',
  'stockReceipt.errorKeyPurchase',
  'stockReceipt.errorProductUnit',
  'stockReceipt.errorAmountType',
  'stockReceipt.errorAmountFinite',
  'stockReceipt.errorAmountInvalid',
  'stockReceipt.errorDenominator',
  'stockReceipt.errorUnknownUnit',
  'stockReceipt.errorUnknownBaseUnit',
  'stockReceipt.errorUnknownQuantityUnit',
  'stockReceipt.errorMissingPackage',
  'stockReceipt.errorInvalidPackage',
  'stockReceipt.errorMissingDensity',
  'stockReceipt.errorMissingPieceWeight',
  'stockReceipt.errorInvalidDensity',
  'stockReceipt.errorInvalidPieceWeight',
  'stockReceipt.errorOverflow',
  'stockReceipt.errorTooSmall',
  'stockReceipt.nonnegativeQuantity',
  'scanEat.positiveQuantity'
] as const
const legacyMessages=new Map<string,typeof legacyKeys[number]>(legacyKeys.map(key=>[legacyT(key),key] as const))
function describeStockError(error:unknown):MessageInput{
  if(!(error instanceof Error))return message('notice.saveFailed')
  const key=legacyMessages.get(error.message)
  return stockReceiptLegacyFailureMessage(error.message)??(key?message(key):message('stockReceipt.checkQuantity'))
}
export type ReceiptKind='purchase'|'home'
type FocusRef={readonly current:HTMLElement|null}
interface Props {
  diagnosticTrace?:DiagnosticTrace;
  initialKind?:ReceiptKind;initialProductId?:string;initialQuantity?:number;
  initialSavedProduct?:Product;initialSavedIngredient?:Ingredient;
  title?:string;fixedProduct?:boolean;allowKindChange?:boolean;allowPackageAmount?:boolean;hintQuantity?:number;
  returnFocusRef?:FocusRef;onCancel:()=>void;onSaved:(lotId:string)=>void
}
export function StockReceiptDialog({initialKind='purchase',initialProductId='',initialQuantity,initialSavedProduct,initialSavedIngredient,title,fixedProduct=false,allowKindChange=false,allowPackageAmount=false,hintQuantity,returnFocusRef,onCancel,onSaved,diagnosticTrace}:Props){
  const {t,locale}=useLocale()
  const unitLabel=(unit:'g'|'ml'|'pcs')=>unit==='g'?t('common.unit.g'):unit==='ml'?t('common.unit.ml'):t('common.unit.pcs')
  const today=useCurrentLocalDate(),a=useAction(describeStockError,stockReceiptPlanningFailureMessage),notify=useNotify(),ask=useQuestion()
  const liveProducts=useLiveQuery(()=>catalogue.products(),[],[]),liveIngredients=useLiveQuery(()=>catalogue.ingredients(),[],[])
  const [created,setCreated]=useState<{product:Product;ingredient?:Ingredient}|undefined>(()=>initialSavedProduct?.id===initialProductId?{product:initialSavedProduct,ingredient:initialSavedIngredient}:undefined)
  const products=created&&!liveProducts.some(p=>p.id===created.product.id)?[...liveProducts,created.product]:liveProducts
  const ingredients=created?.ingredient&&!liveIngredients.some(i=>i.id===created.ingredient!.id)?[...liveIngredients,created.ingredient]:liveIngredients
  const [kind,setKind]=useState<ReceiptKind>(initialKind),[productId,setProductId]=useState(initialProductId)
  const [quantityMode,setQuantityMode]=useState<'base'|'package'>('base')
  const [quantityReset,setQuantityReset]=useState(false),[expiryProductChanged,setExpiryProductChanged]=useState(false)
  const [qty,setQty]=useState<string|undefined>(initialQuantity===undefined?undefined:String(initialQuantity/1000))
  const [date,setDate]=useState(today),[expiry,setExpiry]=useState<string|undefined>(undefined),[create,setCreate]=useState(false)
  const [key]=useState(()=>crypto.randomUUID())
  const formRef=useRef<HTMLFormElement>(null),createTrigger=useRef<HTMLButtonElement|null>(null)
  const previousDateContext=useRef({kind,date})
  const controlId=useId()
  const product=products.find(p=>p.id===productId),ingredient=ingredients.find(i=>i.id===product?.ingredientId)
  // Initial forecast quantity is authoritative prefill; an explicit selection
  // computes one unit. Never populate a home-stock amount.
  const packageAmount=allowPackageAmount&&fixedProduct&&kind==='purchase'?onePurchaseUnit(product,ingredient):''
  const quantityValue=qty??(kind==='purchase'?(quantityMode==='package'?'1':onePurchaseUnit(product,ingredient)):'')
  const expiryValue=expiry??(kind==='purchase'?estimatedPurchaseExpiry(date,product):'')
  const automaticQuantity=kind==='purchase'&&qty===undefined&&Boolean(quantityValue)
  const automaticExpiry=kind==='purchase'&&expiry===undefined&&Boolean(expiryValue)
  const options=products.filter(p=>!fixedProduct||p.id===initialProductId).map(p=>({value:p.id,label:[productPresentation(p,ingredients.find(i=>i.id===p.ingredientId),locale).name,p.brand].filter(Boolean).join(' · '),keywords:[p.gtin14??'',ingredients.find(i=>i.id===p.ingredientId)?.name??'']}))
  function select(id:string,fromSaved?:{product:typeof product;ingredient:typeof ingredient}){
    if(id===productId)return
    const next=fromSaved?.product??products.find(p=>p.id===id),linked=fromSaved?.ingredient??ingredients.find(i=>i.id===next?.ingredientId)
    setQuantityReset(qty!==undefined&&Boolean(qty.trim())&&Boolean(ingredient&&linked&&ingredient.baseUnit!==linked.baseUnit))
    if(expiry?.trim())setExpiryProductChanged(true)
    setProductId(id);setQuantityMode('base')
    setQty(old=>purchaseQuantityAfterSelection(old,ingredient?.baseUnit,linked?.baseUnit))
    const target=document.getElementById(controlId);if(target&&formRef.current)clearFieldError(formRef.current,target)
  }
  async function changeAmountMode(next:'base'|'package'){
    if(next===quantityMode)return
    if(qty===undefined){setQuantityMode(next);setQuantityReset(false);return}
    const converted=convertPurchaseAmountMode(qty,quantityMode,next,product,ingredient)
    if(converted===null){
      if(!await ask({title:message('stockReceipt.changeAmountTitle'),message:message('stockReceipt.changeAmountMessage'),confirmLabel:message('stockReceipt.changeAndClear'),cancelLabel:message('stockReceipt.keepQuantity')}))return
      setQty('')
    }else setQty(converted)
    setQuantityMode(next);setQuantityReset(false)
  }
  // Home and purchase both use the same base unit here. Explicit values,
  // including an empty field, survive switching the source of stock.
  function changeKind(next:ReceiptKind){
    if(kind===next)return
    setKind(next);setQuantityMode('base');setQuantityReset(false)
  }
  const dateLabel=kind==='home'?t('stockReceipt.addedDate'):t('receipt.purchasedOn')
  const submitLabel=kind==='purchase'?t('stockReceipt.confirmPurchase'):t('stockReceipt.confirmHome')
  const quantityLabel=quantityMode==='package'?t('stockReceipt.packageCount'):kind==='home'&&!allowKindChange?(ingredient?t('stockReceipt.stockQuantityUnit',{unit:unitLabel(ingredient.baseUnit)}):t('stockReceipt.stockQuantity')):(ingredient?t('stockReceipt.quantityUnit',{unit:unitLabel(ingredient.baseUnit)}):t('common.quantity'))
  const names=useMemo(()=>({quantity:legacyT('stockReceipt.quantityField'),purchased:legacyT(kind==='home'?'stockReceipt.addedDateField':'stockReceipt.purchaseDateField'),expires:legacyT('stockReceipt.expiryField')}),[kind])
  const nativeMessageFor=useCallback<NativeValidationMessage>((control,issue)=>{
    if(issue!=='validation.range')return undefined
    if(control.name==='expires'&&control.validity.rangeUnderflow)return message(kind==='home'?'stockReceipt.errorExpiryHome':'stockReceipt.errorExpiryPurchase')
    if(control.name==='purchased'&&control.validity.rangeOverflow)return message(kind==='home'?'stockReceipt.errorFutureHome':'stockReceipt.errorFuturePurchase')
    return undefined
  },[kind])
  // After the new mode and date constraints reach the DOM, update only
  // validation markers we already own. No re-submit, notification or focus move.
  useLayoutEffect(()=>{
    const previous=previousDateContext.current
    previousDateContext.current={kind,date}
    const form=formRef.current
    if(!form||previous.kind===kind&&previous.date===date)return
    const fields=previous.kind!==kind?['purchased','expires']:['expires']
    for(const name of fields){
      const control=form.elements.namedItem(name)
      if(control instanceof HTMLElement&&control.hasAttribute('data-mf-invalid'))refreshFieldError(form,control,names,nativeMessageFor)
    }
  },[kind,date,names,nativeMessageFor])
  return <EntityDialogShell testId="shopping.receipt.dialog" title={title??(allowKindChange?t('stockReceipt.addStock'):kind==='purchase'?t('stockReceipt.addPurchase'):t('stockReceipt.home'))} closeLabel={t('stockReceipt.close')} returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
    {close=><><form ref={formRef} className={allowKindChange?`${styles.screen} ${styles.receiptForm}`:styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names,nativeMessageFor)} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget
      const invalid=validateRequiredFieldsMessage(form,{names,focus:Boolean(product&&ingredient),messageFor:nativeMessageFor})
      if(!product||!ingredient){a.fail(message('stockReceipt.chooseProduct'),form,document.getElementById(controlId)??undefined);return}
      if(invalid){a.fail(invalid);return}
      let quantity:number
      try{
        if(quantityMode==='package'){
          if(!packageAmount||!/^\d+$/.test(quantityValue.trim())||Number(quantityValue)<=0)throw new PlanningDetailError(t('stockReceipt.wholePackages'),message('stockReceipt.wholePackages'))
          const result=normalizeQuantity({amount:quantityValue,unit:'package'},{baseUnit:ingredient.baseUnit,densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG,packageBasis:{productId:product.id,quantity:{milli:product.packageQty??0,unit:product.packageUnit}}})
          if(!result.ok){a.fail(stockReceiptQuantityFailureMessage(result.error)??quantityFailureMessage(result.error)??describeStockError(new Error(result.error.message)),form,form.elements.namedItem('quantity') as HTMLElement);return}
          quantity=result.value.milli
        }else quantity=amountInput(quantityValue)
        if(quantity<=0)throw new PlanningDetailError(t('scanEat.positiveQuantity'),message('scanEat.positiveQuantity'))
      }
      catch(error){a.fail(stockReceiptPlanningFailureMessage(error)??planningFailureMessage(error)??(error instanceof Error?describeStockError(error):message('stockReceipt.checkQuantity')),form,form.elements.namedItem('quantity') as HTMLElement);return}
      void a.run(async()=>{
        const receipt={key,productId:product.id,quantity,unit:ingredient.baseUnit,purchasedOn:date,expiresOn:expiryValue||undefined}
        // The receipt transaction returns the actual committed lot ID.
        // Never report a failed save merely because a subsequent read fails.
        const lotId=kind==='purchase'?await planning.purchase(receipt,diagnosticTrace):await planning.addExistingStock(receipt,diagnosticTrace)
        onSaved(lotId)
      },kind==='purchase'?message('scanEat.purchaseAdded'):message('stockReceipt.homeAdded'),(message,error,legacyText,description)=>{
        const reason=planningFailureField(error),source=legacyText??message
        const field=reason==='expiry'||[t('stockReceipt.errorExpiryHome'),t('stockReceipt.errorExpiryPurchase')].includes(message)||/срок/i.test(source)?'expires':
          reason==='date'||[t('stockReceipt.errorFutureHome'),t('stockReceipt.errorFuturePurchase'),t('stockReceipt.errorDate')].includes(message)||/дат|будущ/i.test(source)?'purchased':
          reason==='quantity'||message===t('scanEat.positiveQuantity')||/количество/i.test(source)?'quantity':undefined
        const target=field?form.elements.namedItem(field):undefined
        if(target instanceof HTMLElement){markFieldError(form,target,description??message);return true}
      })
    }}>
      {allowKindChange?<div className={styles.receiptSource}><SegmentedControl testId="stock-receipt-source" label={t('stockReceipt.source')} disabled={a.busy} value={kind} onChange={changeKind} options={[{value:'purchase',label:t('stockReceipt.purchase'),testId:'stock-receipt-purchase'},{value:'home',label:t('stockReceipt.home'),testId:'stock-receipt-home'}]}/>
        <InfoBadgePopover variant="question" label={t('stockReceipt.source')}><p>{t('stockReceipt.sourceHelp')}</p></InfoBadgePopover>
      </div>:<p className={styles.muted}>{kind==='home'?t('stockReceipt.homeInstruction'):t('stockReceipt.purchaseInstruction')}</p>}
      {fixedProduct?<strong>{product?.name??t('stockReceipt.unavailable')}</strong>:<SearchSelect testId="stock-receipt-product" createTestId="stock-receipt-create-product" id={controlId} label={t('stockReceipt.product')} required value={productId} options={options} disabled={a.busy} placeholder={t('stockReceipt.productPlaceholder')} onChange={select} onCreate={trigger=>{createTrigger.current=trigger;setCreate(true)}} createLabel={t('common.createProduct')}/>}
      {packageAmount&&<ChoiceGroup testId="shopping.receipt.amountMode" label={t('stockReceipt.amountMode')} name="amountMode" value={quantityMode} disabled={a.busy} options={[{value:'base',label:unitLabel(ingredient!.baseUnit)},{value:'package',label:t('stockReceipt.packagesOf',{amount:Number(packageAmount),unit:unitLabel(ingredient!.baseUnit)})}]} onChange={value=>void changeAmountMode(value==='package'?'package':'base')}/>}
      <div className={allowKindChange?styles.receiptGrid:styles.grid}>
        <FloatingLabel caption={<RequiredText>{quantityLabel}</RequiredText>}>
          <input data-testid="stock-receipt-quantity" name="quantity" required inputMode={quantityMode==='package'?'numeric':'decimal'} value={quantityValue} aria-describedby={automaticQuantity||quantityReset?controlId+'-quantity-hint':undefined} onChange={e=>{setQty(e.target.value);setQuantityReset(false)}} placeholder={hintQuantity===undefined?undefined:String(hintQuantity/1000)}/>
          {(automaticQuantity||quantityReset)&&<small id={controlId+'-quantity-hint'} className={allowKindChange&&!quantityReset?'mf-required-sr':undefined}>{quantityReset?t('stockReceipt.unitChanged'):''}{automaticQuantity?t('stockReceipt.automaticQuantity'):t('stockReceipt.enterAgain')}</small>}
        </FloatingLabel>
        <FloatingLabel caption={<RequiredText>{allowKindChange?t('common.date'):dateLabel}</RequiredText>}><input data-testid="stock-receipt-date" aria-label={allowKindChange?dateLabel:undefined} name="purchased" required type="date" max={today} value={date} onChange={e=>setDate(e.target.value)}/></FloatingLabel>
        <FloatingLabel caption={t('expiry.goodUntil')}>
          <input data-testid="stock-receipt-expiry" name="expires" type="date" min={date} value={expiryValue} aria-describedby={automaticExpiry||expiryProductChanged?controlId+'-expiry-hint':allowKindChange&&product?controlId+'-expiry-check':undefined} onChange={e=>{setExpiry(e.target.value);setExpiryProductChanged(false)}}/>
          {(automaticExpiry||expiryProductChanged)&&<small id={controlId+'-expiry-hint'} className={allowKindChange&&!expiryProductChanged?'mf-required-sr':undefined}>{automaticExpiry?t('stockReceipt.automaticExpiry'):t('stockReceipt.expiryProductChanged')}</small>}
          {allowKindChange&&product&&!expiryProductChanged&&<small id={controlId+'-expiry-check'}>{t('stockReceipt.expiryCheck')}</small>}
        </FloatingLabel>
      </div>
      {a.error&&<p className={styles.error}>{a.error}</p>}
      <div className={allowKindChange?styles.receiptActions:styles.actions}><Button data-testid="stock-receipt-submit" aria-label={allowKindChange?submitLabel:undefined} icon="check" type="submit" disabled={a.busy}>{allowKindChange?t('stockReceipt.confirm'):submitLabel}</Button><Button data-testid="stock-receipt-cancel" variant="text" disabled={a.busy} onClick={close}>{t('common.cancel')}</Button></div>
    </form>
  {create&&<ProductFormDialog diagnosticTrace={diagnosticTrace} portal title={t('catalogue.newProduct')} returnFocusRef={createTrigger} ingredients={ingredients} repository={catalogue} lookupLocal={code=>catalogue.findByBarcode(code)} cancel={()=>setCreate(false)} save={async(draft,photo)=>{
    const saved=await catalogue.saveProduct(draft,photo,diagnosticTrace)
    let linked=ingredients.find(i=>i.id===saved.ingredientId)
    if(!linked)try{linked=(await catalogue.ingredients()).find(i=>i.id===saved.ingredientId)}catch{/* product already saved; live query can refresh the linked ingredient */}
    setCreated({product:saved,ingredient:linked});select(saved.id,{product:saved,ingredient:linked});setCreate(false)
    notify(message('common.productSaved'))
  }}/>}</>}
  </EntityDialogShell>
}
