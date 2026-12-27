import { buildDemand, type IngredientDemand } from '../../domain/forecast'
import type { Ingredient, Product } from '../../domain/catalogue/types'
import { forecastProduct } from '../../infrastructure/planning/repository'
import type { MealPlanRecord, StockLotRecord } from '../../infrastructure/planning/types'
import { Button, Badge } from '../../ui/components'
import { useNotify } from '../../ui/notify'
import { SearchSelect } from '../../ui/SearchSelect'
import { clearFieldError, markFieldError } from '../../ui/formValidation'
import { quantityText } from '../planning/common'
import styles from '../planning/Planning.module.css'

export function UnallocatedIngredients({meal,ingredients,products,busy,choices,onChoice,onCreate,onAssign}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];busy:boolean;
  choices:Readonly<Record<string,string>>;onChoice:(ingredientId:string,value:string)=>void;onCreate:(ingredient:Ingredient,trigger:HTMLButtonElement)=>void;onAssign:(ingredientId:string,productId:string)=>Promise<void>
}){
  const notify=useNotify()
  const ids=[...new Set(meal.snapshot.items.filter(item=>!item.productId).map(item=>item.ingredientId))]
  if(!ids.length)return null
  let ingredientDemand:IngredientDemand[]=[]
  try {ingredientDemand=buildDemand({start:meal.date,end:meal.date,products:[],stock:[],meals:[meal]}).ingredientDemand} catch { /* Unknown quantities never become guesses. */ }
  return <section className={styles.panel} aria-label="Ингредиенты без выбранного товара" data-no-swipe={ids.some(id=>Boolean(choices[id]))||busy||undefined}>
    <div className={styles.headerRow}><h3>Товары для приготовления</h3><Badge tone="info" icon="info">Без товара: {ids.length}</Badge></div>
    <p className={styles.muted}>План и КБЖУ уже сохранены. Выберите или создайте товар перед списанием запасов.</p>
    {ids.map(id=>{
      const ingredient=ingredients.find(i=>i.id===id),name=ingredient?.name??id
      const options=products.filter(p=>p.ingredientId===id)
      const qty=ingredientDemand.filter(row=>row.ingredientId===id).map(row=>quantityText(row.quantity,row.unit)).join(' + ')||'Количество не определено'
      const choice=choices[id]??''
      return <div className={styles.panel} key={id}>
        <strong>{name} · {qty}</strong>
        <SearchSelect id={'meal-sku-'+meal.id+'-'+id} label={'Товар для '+name} required value={choice} disabled={busy}
          options={options.map(p=>({value:p.id,label:[p.name,p.brand,p.purchaseMode==='packaged'&&p.packageQty?quantityText(p.packageQty,p.packageUnit):''].filter(Boolean).join(' · '),keywords:[p.gtin14??'']}))}
          placeholder="Выберите товар" onChange={value=>{const field=document.getElementById('meal-sku-'+meal.id+'-'+id),panel=field?.closest('section');if(panel&&field)clearFieldError(panel,field);onChoice(id,value)}}
          onCreate={ingredient?trigger=>onCreate(ingredient,trigger):undefined} createLabel={'Создать товар для '+name}/>
        {!options.length&&<p className={styles.muted}>В каталоге пока нет товаров для этого ингредиента.</p>}
        <Button variant="tonal" icon="check" disabled={busy} onClick={event=>{
          if(!options.some(p=>p.id===choice)){
            const panel=event.currentTarget.parentElement,field=document.getElementById('meal-sku-'+meal.id+'-'+id)
            if(panel&&field)markFieldError(panel,field,'Выберите товар для ингредиента.')
            notify('Выберите товар для ингредиента.','error');return
          }
          void onAssign(id,choice)
        }}>Выбрать товар</Button>
      </div>
    })}
  </section>
}

export function CookingStockReceipts({meal,ingredients,products,stock,held,today,busy,onReceipt}:{
  meal:MealPlanRecord;ingredients:readonly Ingredient[];products:readonly Product[];stock:readonly StockLotRecord[];
  held:ReadonlyMap<string,number>;today:string;busy:boolean;onReceipt:(productId:string,quantity:number,trigger:HTMLButtonElement)=>void
}){
  let needs:ReturnType<typeof buildDemand>['demand']=[]
  try{
    const forecasts=products.flatMap(product=>{
      const ingredient=ingredients.find(item=>item.id===product.ingredientId)
      return ingredient?[forecastProduct(product,ingredient)]:[]
    })
    needs=buildDemand({start:meal.date,end:meal.date,products:forecasts,stock:[],meals:[meal]}).demand
  }catch{/* Do not invent a suggested quantity. */}
  if(!needs.length)return null
  return <section className={styles.panel} aria-label="Запасы для приготовления" data-no-swipe={busy||undefined}>
    <h3>Запасы для приготовления</h3>
    {needs.map(need=>{
      const product=products.find(item=>item.id===need.productId)
      if(!product)return null
      const active=stock.filter(lot=>lot.productId===product.id&&lot.unit===need.unit&&lot.state==='active'&&lot.purchasedOn<=today&&(!lot.expiresOn||lot.expiresOn>=today))
      const atHome=active.reduce((sum,lot)=>sum+lot.remainingQty,0),reserved=active.reduce((sum,lot)=>sum+(held.get(lot.id)??0),0)
      return <div className={styles.panel} key={product.id}>
        <strong>{product.name}</strong><small>Нужно: {quantityText(need.quantity,need.unit)} · в запасах сегодня: {quantityText(atHome,need.unit)}{reserved>0?' · свободно: '+quantityText(atHome-reserved,need.unit):''}</small>
        <Button id={'meal-receipt-'+meal.id+'-'+product.id} aria-label={'Есть дома · Добавить в запасы '+product.name} variant="tonal" icon="add" disabled={busy} onClick={event=>onReceipt(product.id,need.quantity,event.currentTarget)}>Есть дома · Добавить в запасы</Button>
      </div>
    })}
  </section>
}
