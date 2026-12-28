import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Product } from '../../domain/catalogue/types'
import type { FiscalIdentity } from '../../domain/receipt/fiscal'
import { catalogue } from '../../infrastructure/catalogue/repository'
import type { OffDraft } from '../../infrastructure/scanner/off'
import { useNotify } from '../../ui/notify'
import { ProductFormDialog } from '../catalogue/CatalogueScreen'
import { StockReceiptDialog } from '../planning/StockReceiptDialog'
import { ScannerDialog } from '../scanner/ScannerDialog'
import { EatScannedProduct } from './EatScannedProduct'
import { ReceiptImportDialog } from './ReceiptImportDialog'

type Stage =
  | { kind:'scan'; product?: Product }
  | { kind:'edit'; product?: Product; gtin?: string; offDraft?: OffDraft; label?: boolean }
  | { kind:'buy' | 'eat'; product: Product }
  | { kind:'receipt'; fiscal?: FiscalIdentity }

export function SmartScannerFlow({ onClose, trigger }: {
  onClose: () => void; trigger: { readonly current: HTMLElement | null }
}) {
  const [stage, setStage] = useState<Stage>({ kind:'scan' })
  const ingredients = useLiveQuery(() => catalogue.ingredients(), [], [])
  const notify = useNotify()
  const recognizeAgain = (product?: Product) => setStage({ kind:'scan', product })
  function close() {
    onClose()
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll:true }))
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
      initialProduct:stage.product,
      onBuy:product => setStage({ kind:'buy', product }),
      onEat:product => setStage({ kind:'eat', product }),
      onReceipt:fiscal => setStage({ kind:'receipt', fiscal }),
      onManualReceipt:() => setStage({ kind:'receipt' }),
    }} />

  if (stage.kind === 'edit') return <ProductFormDialog portal title={stage.product ? 'Карточка товара' : 'Новый товар'}
    initial={stage.product} initialGtin={stage.gtin} initialOffDraft={stage.offDraft} startWithLabel={stage.label}
    ingredients={ingredients} lookupLocal={gtin => catalogue.findByBarcode(gtin)}
    cancel={() => recognizeAgain(stage.product)} save={async (draft, photo) => {
      const product = await catalogue.saveProduct(draft, photo)
      notify('Товар сохранён.')
      recognizeAgain(product)
    }} />

  if (stage.kind === 'receipt') return <ReceiptImportDialog fiscal={stage.fiscal} onClose={() => recognizeAgain()} />
  if (stage.kind === 'buy') return <StockReceiptDialog fixedProduct initialProductId={stage.product.id}
    onCancel={() => recognizeAgain(stage.product)} onSaved={() => recognizeAgain(stage.product)} />

  const ingredient = ingredients.find(item => item.id === stage.product.ingredientId)
  return ingredient
    ? <EatScannedProduct product={stage.product} ingredient={ingredient} onDone={() => recognizeAgain(stage.product)} />
    : <ScannerDialog lookup={gtin => catalogue.findByBarcode(gtin)}
      onSelect={product => setStage({ kind:'edit', product })} onClose={close} />
}
