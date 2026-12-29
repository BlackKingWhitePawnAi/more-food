import { useState } from 'react'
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
  | { kind:'scan'; product?: Product; ingredient?:Ingredient; gtin?:string; offDraft?:OffDraft; fiscal?:FiscalIdentity; autoStart?:boolean }
  | { kind:'edit'; product?: Product; gtin?: string; offDraft?: OffDraft; label?: boolean; intent?:UnknownProductAction }
  | { kind:'buy' | 'eat'; product: Product; ingredient?:Ingredient }
  | { kind:'directEat';gtin:string;offDraft?:OffDraft }
  | { kind:'ingredient';ingredient:Ingredient;action:'buy'|'eat' }
  | { kind:'receipt'; fiscal?: FiscalIdentity }

export function SmartScannerFlow({ onClose, trigger }: {
  onClose: () => void; trigger: { readonly current: HTMLElement | null }
}) {
  const [stage, setStage] = useState<Stage>({ kind:'scan' })
  const ingredients = useLiveQuery(() => catalogue.ingredients(), [], [])
  const notify = useNotify()
  const recognizeAgain = (product?: Product,gtin?:string,offDraft?:OffDraft) => setStage({ kind:'scan', product,gtin,offDraft,autoStart:false })
  function close() {
    onClose()
    requestAnimationFrame(() => {const active=document.activeElement,target=trigger.current;if(target?.isConnected&&(active===document.body||active===document.documentElement||active===target||!active?.isConnected))target.focus({preventScroll:true})})
  }

  if (stage.kind === 'scan') return <ScannerDialog
    lookup={gtin => catalogue.findByBarcode(gtin)}
    onClose={close}
    onSelect={product => setStage({ kind:'edit', product })}
    onCreate={(gtin, offDraft) => setStage({ kind:'edit', gtin, offDraft })}
    onCreateManual={() => setStage({ kind:'edit' })}
    onCreateLabel={(gtin, offDraft) => setStage({ kind:'edit', gtin, offDraft, label:true })}
    onSupplementLabel={product => setStage({ kind:'edit', product, label:true })}
    smart={{
      initialProduct:stage.product,initialIngredient:stage.ingredient,initialGtin:stage.gtin,initialOffDraft:stage.offDraft,initialFiscal:stage.fiscal,autoStart:stage.autoStart,
      onBuy:product => setStage({ kind:'buy', product }),
      onEat:product => setStage({ kind:'eat', product }),
      ingredientUnit:product=>ingredients.find(i=>i.id===product.ingredientId)?.baseUnit,
      onIngredient:(ingredient,action)=>setStage({kind:'ingredient',ingredient,action}),
      onUnknownAction:(intent,gtin,offDraft)=>setStage(intent==='eat'?{kind:'directEat',gtin,offDraft}:{kind:'edit',gtin,offDraft,intent}),
      onReceipt:fiscal => setStage({ kind:'receipt', fiscal }),
      onManualReceipt:() => setStage({ kind:'receipt' }),
    }} />

  if (stage.kind === 'edit') return <ProductFormDialog portal title={stage.product ? 'Карточка товара' : 'Новый товар'}
    initial={stage.product} initialGtin={stage.gtin} initialOffDraft={stage.offDraft} startWithLabel={stage.label}
    ingredients={ingredients} lookupLocal={gtin => catalogue.findByBarcode(gtin)}
    cancel={() => recognizeAgain(stage.product,stage.gtin,stage.offDraft)} save={async (draft, photo) => {
      // Read the linked ingredient before the write; a failed read must not
      // turn a committed product into a misleading save failure.
      const linked=stage.intent==='buy'||stage.intent==='eat'?await catalogue.db.ingredients.get(draft.ingredientId):undefined
      const product = await catalogue.saveProduct(draft, photo)
      notify('Товар сохранён.')
      if((stage.intent==='buy'||stage.intent==='eat')&&product.gtin14===stage.gtin)setStage({kind:stage.intent,product,ingredient:linked})
      else recognizeAgain(product)
    }} />

  if(stage.kind==='directEat')return <EatUnknownScannedProduct gtin={stage.gtin} off={stage.offDraft} onDone={close} onCancel={()=>recognizeAgain(undefined,stage.gtin,stage.offDraft)}/>
  if(stage.kind==='ingredient')return <IngredientScanActionDialog ingredient={stage.ingredient} kind={stage.action} onDone={()=>setStage({kind:'scan',ingredient:stage.ingredient,autoStart:false})}/>
  if (stage.kind === 'receipt') return <ReceiptImportDialog fiscal={stage.fiscal} onClose={() => setStage({kind:'scan',fiscal:stage.fiscal,autoStart:false})} />
  if (stage.kind === 'buy') return <StockReceiptDialog fixedProduct allowPackageAmount initialProductId={stage.product.id} initialSavedProduct={stage.product} initialSavedIngredient={stage.ingredient}
    onCancel={() => recognizeAgain(stage.product)} onSaved={() => recognizeAgain(stage.product)} />

  const ingredient = ingredients.find(item => item.id === stage.product.ingredientId)??stage.ingredient
  return ingredient
    ? <EatScannedProduct product={stage.product} ingredient={ingredient} onDone={close} onCancel={()=>recognizeAgain(stage.product)} />
    : <EntityDialogShell title="Употребить сейчас" onCancel={()=>recognizeAgain(stage.product)}><p role="status">Ингредиент товара не найден. Проверьте карточку товара.</p><Button onClick={()=>setStage({kind:'edit',product:stage.product})}>Открыть карточку товара</Button></EntityDialogShell>
}
