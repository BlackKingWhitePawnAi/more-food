import type {DiagnosticTrace} from '../../infrastructure/diagnostics/journal'
import { FloatingLabel } from '../../ui/FloatingLabel'
import {useId,useRef,useState} from 'react'
import {useLiveQuery} from 'dexie-react-hooks'
import {catalogue} from '../../infrastructure/catalogue/repository'
import {planning} from '../../infrastructure/planning/repository'
import type {Ingredient,Product} from '../../domain/catalogue/types'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {SearchSelect} from '../../ui/SearchSelect'
import {RequiredText} from '../../ui/RequiredText'
import {ChoiceGroup} from '../../ui/ChoiceGroup'
import {normalizeQuantity} from '../../domain/quantities'
import {Button,Chip} from '../../ui/components'
import {useNotify} from '../../ui/notify'
import {useQuestion} from '../../ui/QuestionDialog'
import {clearFieldError,markFieldError,validateRequiredFields} from '../../ui/formValidation'
import {ProductFormDialog} from '../catalogue/CatalogueScreen'
import {amountInput,unitLabel,useAction,useCurrentLocalDate} from './common'
import {onePurchaseUnit} from './receiptQuantity'
import {estimatedPurchaseExpiry,purchaseQuantityAfterSelection,convertPurchaseAmountMode} from '../../domain/catalogue/productDefaults'
import styles from './Planning.module.css'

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
  const today=useCurrentLocalDate(),a=useAction(),notify=useNotify(),ask=useQuestion()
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
  const controlId=useId()
  const product=products.find(p=>p.id===productId),ingredient=ingredients.find(i=>i.id===product?.ingredientId)
  // Initial forecast quantity is authoritative prefill; an explicit selection
  // computes one unit. Never populate a home-stock amount.
  const packageAmount=allowPackageAmount&&fixedProduct&&kind==='purchase'?onePurchaseUnit(product,ingredient):''
  const quantityValue=qty??(kind==='purchase'?(quantityMode==='package'?'1':onePurchaseUnit(product,ingredient)):'')
  const expiryValue=expiry??(kind==='purchase'?estimatedPurchaseExpiry(date,product):'')
  const automaticQuantity=kind==='purchase'&&qty===undefined&&Boolean(quantityValue)
  const automaticExpiry=kind==='purchase'&&expiry===undefined&&Boolean(expiryValue)
  const options=products.filter(p=>!fixedProduct||p.id===initialProductId).map(p=>({value:p.id,label:[p.name,p.brand].filter(Boolean).join(' · '),keywords:[p.gtin14??'',ingredients.find(i=>i.id===p.ingredientId)?.name??'']}))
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
      if(!await ask({title:'Изменить способ указания количества?',message:'Введённое количество нельзя точно перенести. Поле будет очищено.',confirmLabel:'Изменить и очистить',cancelLabel:'Оставить количество'}))return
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
  const names={quantity:kind==='home'?'количество':'количество',purchased:kind==='home'?'дату добавления':'дату покупки',expires:'срок годности'}
  return <EntityDialogShell title={title??(allowKindChange?'Добавить в запасы':kind==='purchase'?'Добавить покупку':'Запас дома')} closeLabel="Закрыть форму покупки" returnFocusRef={returnFocusRef} onCancel={onCancel} operation={{status:a.busy?'running':'draft'}}>
    {close=><><form ref={formRef} className={styles.screen} noValidate aria-busy={a.busy} onChange={e=>a.refresh(e.currentTarget,e.target,names)} onSubmit={e=>{
      e.preventDefault();const form=e.currentTarget
      const invalid=validateRequiredFields(form,{names,focus:Boolean(product&&ingredient)})
      if(!product||!ingredient){a.fail('Выберите товар.',form,document.getElementById(controlId)??undefined);return}
      if(invalid){a.fail(invalid);return}
      let quantity:number
      try{
        if(quantityMode==='package'){
          if(!packageAmount||!/^\d+$/.test(quantityValue.trim())||Number(quantityValue)<=0)throw new Error('Укажите целое положительное число упаковок.')
          const result=normalizeQuantity({amount:quantityValue,unit:'package'},{baseUnit:ingredient.baseUnit,densityGPerMl:ingredient.densityGPerMl,pieceWeightG:ingredient.pieceWeightG,packageBasis:{productId:product.id,quantity:{milli:product.packageQty??0,unit:product.packageUnit}}})
          if(!result.ok)throw new Error(result.error.message)
          quantity=result.value.milli
        }else quantity=amountInput(quantityValue)
        if(quantity<=0)throw new Error('Укажите положительное количество.')
      }
      catch(error){a.fail(error instanceof Error?error.message:'Проверьте количество.',form,form.elements.namedItem('quantity') as HTMLElement);return}
      void a.run(async()=>{
        const receipt={key,productId:product.id,quantity,unit:ingredient.baseUnit,purchasedOn:date,expiresOn:expiryValue||undefined}
        // The receipt transaction returns the actual committed lot ID.
        // Never report a failed save merely because a subsequent read fails.
        const lotId=kind==='purchase'?await planning.purchase(receipt,diagnosticTrace):await planning.addExistingStock(receipt,diagnosticTrace)
        onSaved(lotId)
      },kind==='purchase'?'Покупка добавлена в запасы.':'Запас дома добавлен.',message=>{
        const field=/срок/i.test(message)?'expires':/дат|будущ/i.test(message)?'purchased':/количество/i.test(message)?'quantity':undefined
        const target=field?form.elements.namedItem(field):undefined
        if(target instanceof HTMLElement){markFieldError(form,target,message);return true}
      })
    }}>
      {allowKindChange&&<div className={styles.actions} role="group" aria-label="Источник запаса"><Chip disabled={a.busy} selected={kind==='purchase'} onClick={()=>changeKind('purchase')}>Покупка</Chip><Chip disabled={a.busy} selected={kind==='home'} onClick={()=>changeKind('home')}>Запас дома</Chip></div>}
      <p className={styles.muted}>{kind==='home'?'Укажите сколько товара действительно есть дома.':'Запас изменится только после подтверждения покупки.'}</p>
      {fixedProduct?<strong>{product?.name??'Товар недоступен'}</strong>:<SearchSelect id={controlId} label="Товар" required value={productId} options={options} disabled={a.busy} placeholder="Выберите товар" onChange={select} onCreate={trigger=>{createTrigger.current=trigger;setCreate(true)}} createLabel="Создать товар"/>}
      {packageAmount&&<ChoiceGroup label="Способ указания количества" name="amountMode" value={quantityMode} disabled={a.busy} options={[{value:'base',label:unitLabel(ingredient!.baseUnit)},{value:'package',label:'Упаковки по '+packageAmount+' '+unitLabel(ingredient!.baseUnit)}]} onChange={value=>void changeAmountMode(value==='package'?'package':'base')}/>}
      <div className={styles.grid}><FloatingLabel caption={<><RequiredText>{quantityMode==='package'?'Количество упаковок':kind==='home'?'Количество в запасе'+(ingredient?', '+unitLabel(ingredient.baseUnit):''):'Количество'+(ingredient?' ('+unitLabel(ingredient.baseUnit)+')':'')}</RequiredText></>}><input name="quantity" required inputMode={quantityMode==='package'?'numeric':'decimal'} value={quantityValue} aria-describedby={automaticQuantity||quantityReset?controlId+'-quantity-hint':undefined} onChange={e=>{setQty(e.target.value);setQuantityReset(false)}} placeholder={hintQuantity===undefined?undefined:String(hintQuantity/1000)}/>{(automaticQuantity||quantityReset)&&<small id={controlId+'-quantity-hint'} aria-hidden="true">{quantityReset?'Единица товара изменилась. ':''}{automaticQuantity?'Одна упаковка по товару; количество можно изменить.':'Введите количество заново.'}</small>}</FloatingLabel>
        <FloatingLabel caption={<><RequiredText>{kind==='home'?'Дата добавления':'Дата покупки'}</RequiredText></>}><input name="purchased" required type="date" max={today} value={date} onChange={e=>setDate(e.target.value)}/></FloatingLabel>
        <FloatingLabel caption={<>Годен до</>}><input name="expires" type="date" min={date} value={expiryValue} aria-describedby={automaticExpiry||expiryProductChanged?controlId+'-expiry-hint':undefined} onChange={e=>{setExpiry(e.target.value);setExpiryProductChanged(false)}}/>{(automaticExpiry||expiryProductChanged)&&<small id={controlId+'-expiry-hint'} aria-hidden="true">{automaticExpiry?'Расчёт по сроку хранения товара. Проверьте дату на упаковке.':'Выбран другой товар. Проверьте введённую дату на упаковке.'}</small>}</FloatingLabel></div>
      {a.error&&<p className={styles.error}>{a.error}</p>}
      <div className={styles.actions}><Button icon="check" type="submit" disabled={a.busy}>{kind==='purchase'?'Подтвердить покупку':'Подтвердить запас дома'}</Button><Button variant="text" disabled={a.busy} onClick={close}>Отмена</Button></div>
    </form>
  {create&&<ProductFormDialog diagnosticTrace={diagnosticTrace} portal title="Новый товар" returnFocusRef={createTrigger} ingredients={ingredients} repository={catalogue} lookupLocal={code=>catalogue.findByBarcode(code)} cancel={()=>setCreate(false)} save={async(draft,photo)=>{
    const saved=await catalogue.saveProduct(draft,photo,diagnosticTrace)
    let linked=ingredients.find(i=>i.id===saved.ingredientId)
    if(!linked)try{linked=(await catalogue.ingredients()).find(i=>i.id===saved.ingredientId)}catch{/* product already saved; live query can refresh the linked ingredient */}
    setCreated({product:saved,ingredient:linked});select(saved.id,{product:saved,ingredient:linked});setCreate(false)
    notify('Товар сохранён.')
  }}/>}</>}
  </EntityDialogShell>
}
