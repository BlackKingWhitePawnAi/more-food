import {createDiagnosticTrace,journal,type DiagnosticContext} from '../../infrastructure/diagnostics/journal'
import { useState } from 'react'
import {useLocale} from '../../i18n/react'
import {message} from '../../i18n/message'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import type { FiscalIdentity } from '../../domain/receipt/fiscal'
import { catalogue } from '../../infrastructure/catalogue/repository'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { useNotify } from '../../ui/notify'
import {EntityDialogShell} from '../../ui/EntityDialogShell'
import {Button} from '../../ui/components'
import { ProductFormDialog } from '../catalogue/CatalogueScreen'
import { StockReceiptDialog } from '../planning/StockReceiptDialog'
import { ScannerDialog,type UnknownProductAction } from '../scanner/ScannerDialog'
import { IngredientScanActionDialog } from './IngredientScanActionDialog'
import {EatUnknownScannedProduct} from './EatUnknownScannedProduct'
import { EatScannedProduct } from './EatScannedProduct'
import { ReceiptImportDialog } from './ReceiptImportDialog'

type Stage =
  | { kind:'scan'; product?: Product; ingredient?:Ingredient; gtin?:string; offDraft?:OffDraft; fiscal?:FiscalIdentity }
  | { kind:'edit'; product?: Product; gtin?: string; offDraft?: OffDraft; label?: boolean; intent?:UnknownProductAction }
  | { kind:'buy' | 'eat'; product: Product; ingredient?:Ingredient }
  | { kind:'directEat';gtin:string;offDraft?:OffDraft }
  | { kind:'ingredient';ingredient:Ingredient;action:'buy'|'eat' }
  | { kind:'receipt'; fiscal?: FiscalIdentity }

export function SmartScannerFlow({ onClose, trigger }: {
  onClose: () => void; trigger: { readonly current: HTMLElement | null }
}) {
  const {t}=useLocale()
  const [trace,setTrace]=useState(createDiagnosticTrace)
  function selected(intent:DiagnosticContext['intent']){journal.record('scanner','actionSelected','success',undefined,undefined,{trace,context:{intent}})}
  function completed(intent:DiagnosticContext['intent']){journal.record('scanner','actionCompleted','success',undefined,undefined,{trace,context:{intent,outcome:'committed'}})}
  function cancelled(intent:DiagnosticContext['intent']){journal.record('scanner','actionCompleted','cancelled',undefined,'aborted',{trace,context:{intent,reason:'userCancelled'}})}
  const [stage, setStage] = useState<Stage>({ kind:'scan' })
  const ingredients = useLiveQuery(() => catalogue.ingredients(), [], [])
  const notify = useNotify()
  const recognizeAgain = (product?: Product,gtin?:string,offDraft?:OffDraft) => {setTrace(createDiagnosticTrace());setStage({ kind:'scan', product,gtin,offDraft })}
  function close() {
    onClose()
    requestAnimationFrame(() => {const active=document.activeElement,target=trigger.current;if(target?.isConnected&&(active===document.body||active===document.documentElement||active===target||!active?.isConnected))target.focus({preventScroll:true})})
  }

  if (stage.kind === 'scan') return <ScannerDialog diagnosticTrace={trace}
    lookup={gtin => catalogue.findByBarcode(gtin)}
    onClose={close}
    onSelect={product => {selected('edit');setStage({ kind:'edit', product })}}
    onCreate={(gtin, offDraft) => {selected('create');setStage({ kind:'edit', gtin, offDraft })}}
    onCreateManual={() => setStage({ kind:'edit' })}
    onCreateLabel={(gtin, offDraft) => {selected('create');setStage({ kind:'edit', gtin, offDraft, label:true })}}
    onSupplementLabel={product => {selected('edit');setStage({ kind:'edit', product, label:true })}}
    smart={{
      initialProduct:stage.product,initialIngredient:stage.ingredient,initialGtin:stage.gtin,initialOffDraft:stage.offDraft,initialFiscal:stage.fiscal,
      onBuy:product => {selected('buy');setStage({ kind:'buy', product })},
      onEat:product => {selected('eat');setStage({ kind:'eat', product })},
      ingredientUnit:product=>ingredients.find(i=>i.id===product.ingredientId)?.baseUnit,
      onIngredient:(ingredient,action)=>{selected(action);setStage({kind:'ingredient',ingredient,action})},
      onUnknownAction:(intent,gtin,offDraft)=>{selected(intent);setStage(intent==='eat'?{kind:'directEat',gtin,offDraft}:{kind:'edit',gtin,offDraft,intent})},
      onReceipt:fiscal => {selected('receipt');setStage({ kind:'receipt', fiscal })},
    }} />

  if (stage.kind === 'edit') return <ProductFormDialog diagnosticTrace={trace} portal title={t(stage.product?'vision.productCard':'catalogue.newProduct')}
    initial={stage.product} initialGtin={stage.gtin} initialOffDraft={stage.offDraft} startWithLabel={stage.label}
    ingredients={ingredients} lookupLocal={gtin => catalogue.findByBarcode(gtin)}
    cancel={() => {cancelled(stage.intent??(stage.product?'edit':'create'));recognizeAgain(stage.product,stage.gtin,stage.offDraft)}} save={async (draft, photo) => {
      // Read the linked ingredient before the write; a failed read must not
      // turn a committed product into a misleading save failure.
      const linked=stage.intent==='buy'||stage.intent==='eat'?await catalogue.db.ingredients.get(draft.ingredientId):undefined
      const product = await catalogue.saveProduct(draft, photo,trace)
      if(stage.intent!=='buy'&&stage.intent!=='eat')completed(stage.product?'edit':'create')
      notify(message('catalogue.productSaved'))
      if((stage.intent==='buy'||stage.intent==='eat')&&product.gtin14===stage.gtin)setStage({kind:stage.intent,product,ingredient:linked})
      else recognizeAgain(product)
    }} />

  if(stage.kind==='directEat')return <EatUnknownScannedProduct diagnosticTrace={trace} gtin={stage.gtin} off={stage.offDraft} onDone={()=>{completed('eat');close()}} onCancel={()=>{cancelled('eat');recognizeAgain(undefined,stage.gtin,stage.offDraft)}}/>
  if(stage.kind==='ingredient')return <IngredientScanActionDialog diagnosticTrace={trace} ingredient={stage.ingredient} kind={stage.action} onDone={()=>{completed(stage.action);setTrace(createDiagnosticTrace());setStage({kind:'scan',ingredient:stage.ingredient})}} onCancel={()=>{cancelled(stage.action);setTrace(createDiagnosticTrace());setStage({kind:'scan',ingredient:stage.ingredient})}}/>
  if (stage.kind === 'receipt') return <ReceiptImportDialog diagnosticTrace={trace} onImported={()=>completed('receipt')} onCancelled={()=>cancelled('receipt')} fiscal={stage.fiscal} onClose={() => {setTrace(createDiagnosticTrace());setStage({kind:'scan',fiscal:stage.fiscal})}} />
  if (stage.kind === 'buy') return <StockReceiptDialog diagnosticTrace={trace} fixedProduct allowPackageAmount initialProductId={stage.product.id} initialSavedProduct={stage.product} initialSavedIngredient={stage.ingredient}
    onCancel={() => {cancelled('buy');recognizeAgain(stage.product)}} onSaved={() => {completed('buy');recognizeAgain(stage.product)}} />

  const ingredient = ingredients.find(item => item.id === stage.product.ingredientId)??stage.ingredient
  return ingredient
    ? <EatScannedProduct diagnosticTrace={trace} product={stage.product} ingredient={ingredient} onDone={()=>{completed('eat');close()}} onCancel={()=>{cancelled('eat');recognizeAgain(stage.product)}} />
    : <EntityDialogShell title={t('scanEat.consumeNow')} onCancel={()=>recognizeAgain(stage.product)}><p role="status">{t('vision.missingIngredient')}</p><Button data-testid="smartScanner.smartScannerFlow.openProductCard" onClick={()=>setStage({kind:'edit',product:stage.product})}>{t('vision.openProductCard')}</Button></EntityDialogShell>
}
