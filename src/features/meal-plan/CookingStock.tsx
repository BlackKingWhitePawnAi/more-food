import { useRef, useState } from 'react'
import { buildDemand, isLocalDate, type IngredientDemand } from '../../domain/forecast'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { catalogue } from '../../infrastructure/catalogue/repository'
import { forecastProduct, planning } from '../../infrastructure/planning/repository'
import type { MealPlanRecord, StockLotRecord } from '../../infrastructure/planning/types'
import { Button, Badge } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import { RequiredText } from '../../ui/RequiredText'
import { clearFieldError, markFieldError, refreshFieldError, validateRequiredFields } from '../../ui/formValidation'
import { ProductFormDialog } from '../catalogue/CatalogueScreen'
import { amountInput, quantityText, unitLabel } from '../planning/common'
import styles from '../planning/Planning.module.css'

type RunAction=(action:()=>Promise<unknown>,message?:string,onFailure?:(message:string)=>boolean|void)=>Promise<void>
type FailAction=(message:string,scope?:HTMLElement,target?:HTMLElement)=>void

export function UnallocatedIngredients({meal,ingredients,products,busy,onAssign}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];busy:boolean;
  onAssign:(ingredientId:string,productId:string)=>Promise<void>
}){
  const [choices,setChoices]=useState<Record<string,string>>({})
  const [creating,setCreating]=useState<Ingredient>()
  const createTrigger=useRef<HTMLButtonElement|null>(null)
  const notify=useNotify()
  const ids=[...new Set(meal.snapshot.items.filter(item=>!item.productId).map(item=>item.ingredientId))]
  if(!ids.length&&!creating)return null
  let ingredientDemand:IngredientDemand[]=[]
  try {ingredientDemand=buildDemand({start:meal.date,end:meal.date,products:[],stock:[],meals:[meal]}).ingredientDemand} catch { /* Unknown quantities never become guesses. */ }
  return <>{ids.length>0&&<section className={styles.panel} aria-label="Ингредиенты без выбранного товара" data-no-swipe={ids.some(id=>Boolean(choices[id]))||busy||Boolean(creating)||undefined}>
    <div className={styles.headerRow}><h3>Товары для приготовления</h3><Badge tone="info" icon="info">Без товара: {ids.length}</Badge></div>
    <p className={styles.muted}>План и КБЖУ уже сохранены. Выберите или создайте товар перед списанием запасов.</p>
    {ids.map(id=>{
      const ingredient=ingredients.find(i=>i.id===id),name=ingredient?.name??id
      const options=products.filter(p=>p.ingredientId===id)
      const qty=ingredientDemand.filter(row=>row.ingredientId===id).map(row=>quantityText(row.quantity,row.unit)).join(' + ')||'Количество не определено'
      const choice=choices[id]??''
      return <div className={styles.panel} key={id}>
        <strong>{name} · {qty}</strong>
        {options.length>0?<><label><RequiredText>Товар для {name}</RequiredText><select required value={choice} onChange={e=>{const panel=e.currentTarget.closest('section');if(panel)clearFieldError(panel,e.currentTarget);setChoices(old=>({...old,[id]:e.target.value}))}}><option value="">Выберите товар</option>{options.map(p=><option key={p.id} value={p.id}>{[p.name,p.brand,p.purchaseMode==='packaged'&&p.packageQty?quantityText(p.packageQty,p.packageUnit):''].filter(Boolean).join(' · ')}</option>)}</select></label>
          <Button variant="tonal" icon="check" disabled={busy} onClick={event=>{
            if(!options.some(p=>p.id===choice)){
              const panel=event.currentTarget.parentElement,select=panel?.querySelector('select')
              if(panel&&select)markFieldError(panel,select,'Выберите товар для ингредиента.')
              notify('Выберите товар для ингредиента.','error');return
            }
            void onAssign(id,choice)
          }}>Выбрать товар</Button></>:<p className={styles.muted}>В каталоге пока нет товаров для этого ингредиента.</p>}
        <Button icon="add" variant="secondary" aria-label={'Создать товар для '+name} disabled={busy||!ingredient} onClick={event=>{createTrigger.current=event.currentTarget;setCreating(ingredient)}}>Создать товар</Button>
      </div>
    })}
  </section>}
    {creating&&<ProductFormDialog portal title="Создать товар для приготовления" returnFocusRef={createTrigger}
      initialIngredientId={creating.id} initialName={creating.name} ingredients={[creating]}
      lookupLocal={code=>catalogue.findByBarcode(code)}
      save={async(draft,photo)=>{
        // Product creation and plan binding are distinct actions. If the plan
        // changed while the draft was open, the product stays saved and can
        // be selected again; never retry creation after a binding error.
        if(draft.ingredientId!==creating.id)throw new Error('Выберите ингредиент этого приготовления.')
        const saved=await catalogue.saveProduct(draft,photo)
        setChoices(old=>({...old,[creating.id]:saved.id}));setCreating(undefined)
        notify('Товар создан.','success')
        await onAssign(creating.id,saved.id)
        requestAnimationFrame(()=>document.getElementById('meal-receipt-'+meal.id+'-'+saved.id)?.focus({preventScroll:true}))
      }} cancel={()=>setCreating(undefined)}/>}
  </>
}

export function CookingStockReceipts({meal,ingredients,products,stock,held,today,busy,run,fail}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;run:RunAction;fail:FailAction
}){
  const [openProduct,setOpenProduct]=useState<string>()
  const [qty,setQty]=useState('')
  const [expiry,setExpiry]=useState('')
  const [key,setKey]=useState('')
  const qtyInput=useRef<HTMLInputElement>(null)
  const expiryInput=useRef<HTMLInputElement>(null)
  let needs:ReturnType<typeof buildDemand>['demand']=[]
  try{
    const forecasts=products.flatMap(product=>{
      const ingredient=ingredients.find(item=>item.id===product.ingredientId)
      return ingredient?[forecastProduct(product,ingredient)]:[]
    })
    needs=buildDemand({start:meal.date,end:meal.date,products:forecasts,stock:[],meals:[meal]}).demand
  }catch{/* Do not invent a suggested quantity. */}
  if(!needs.length)return null
  const names={quantity:'фактическое количество',expiresOn:'срок хранения'}
  return <section className={styles.panel} aria-label="Запасы для приготовления" data-no-swipe={Boolean(openProduct)||busy||undefined}>
    <h3>Запасы для приготовления</h3>
    {needs.map(need=>{
      const product=products.find(item=>item.id===need.productId)
      if(!product)return null
      const active=stock.filter(lot=>lot.productId===product.id&&lot.unit===need.unit&&lot.state==='active'&&lot.purchasedOn<=today&&(!lot.expiresOn||lot.expiresOn>=today))
      const atHome=active.reduce((sum,lot)=>sum+lot.remainingQty,0),reserved=active.reduce((sum,lot)=>sum+(held.get(lot.id)??0),0)
      return <div className={styles.panel} key={product.id}>
        <strong>{product.name}</strong><small>Нужно: {quantityText(need.quantity,need.unit)} · в запасах сегодня: {quantityText(atHome,need.unit)}{reserved>0?' · свободно: '+quantityText(atHome-reserved,need.unit):''}</small>
        {openProduct===product.id?<form className={styles.screen} noValidate onChange={event=>{if(event.target instanceof HTMLElement)refreshFieldError(event.currentTarget,event.target,names)}} onSubmit={event=>{
          event.preventDefault()
          if(busy)return
          const invalid=validateRequiredFields(event.currentTarget,{names})
          if(invalid){fail(invalid);return}
          let quantity:number
          try{quantity=amountInput(qty);if(quantity<=0)throw new Error('Введите фактическое количество больше нуля.')}
          catch(error){const message=error instanceof Error?error.message:'Проверьте количество.';fail(message,event.currentTarget,qtyInput.current??undefined);return}
          if(expiry&&(!isLocalDate(expiry)||expiry<today)){const message='Срок хранения не может быть раньше даты добавления запаса.';fail(message,event.currentTarget,expiryInput.current??undefined);return}
          void run(async()=>{
            await planning.addExistingStock({key,productId:product.id,quantity,unit:need.unit,purchasedOn:today,expiresOn:expiry||undefined})
            setOpenProduct(undefined);setQty('');setExpiry('')
          },'Запас дома добавлен.')
        }}>
          <p className={styles.muted}>Укажите сколько товара действительно есть дома. Плановое количество — только подсказка.</p>
          <label><RequiredText>Фактическое количество, {unitLabel(need.unit)}</RequiredText><input name="quantity" ref={qtyInput} required type="number" min="0.001" step="0.001" value={qty} placeholder={String(need.quantity/1000)} onChange={event=>setQty(event.target.value)}/></label>
          <label>Годен до (необязательно)<input name="expiresOn" ref={expiryInput} type="date" min={today} value={expiry} onChange={event=>setExpiry(event.target.value)}/></label>
          <div className={styles.actions}><Button icon="check" disabled={busy} type="submit">Подтвердить запас дома</Button><Button variant="text" disabled={busy} onClick={()=>{setOpenProduct(undefined);setQty('');setExpiry('')}}>Отмена</Button></div>
        </form>:<Button id={'meal-receipt-'+meal.id+'-'+product.id} aria-label={'Есть дома · Добавить в запасы '+product.name} variant="tonal" icon="add" disabled={busy} onClick={()=>{setOpenProduct(product.id);setQty('');setExpiry('');setKey(crypto.randomUUID())}}>Есть дома · Добавить в запасы</Button>}
      </div>
    })}
  </section>
}
