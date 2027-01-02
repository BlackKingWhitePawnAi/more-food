import {useLocale} from '../../i18n/react'
import {ActualTimeField} from '../planning/ActualTimeField'
import type {ReactNode,Ref} from 'react'
import {FloatingLabel} from '../../ui/FloatingLabel'
import {RequiredText} from '../../ui/RequiredText'
import {amountInput} from '../planning/common'
import styles from '../planning/Planning.module.css'

export function ConsumptionAmountFields({quantity,onQuantity,packageMilli,unitLabel,date,today,onDate,time,onTime,busy,amountRef,unitControl}:{
 quantity:string;onQuantity:(value:string)=>void;packageMilli?:number;unitLabel?:string;date:string;today:string;onDate:(date:string)=>void;time:string;onTime:(time:string)=>void;busy:boolean;amountRef?:Ref<HTMLInputElement>;unitControl?:ReactNode
}){
 const {t}=useLocale()
 let fraction=.01
 if(packageMilli&&packageMilli>0){try{fraction=Math.max(.01,Math.min(1,amountInput(quantity)/packageMilli))}catch{/* incomplete amount */}}
 return <>
  {packageMilli!==undefined&&packageMilli>0&&<FloatingLabel caption={t('scanEat.amountShare')}><input data-testid="smartScanner.consumptionAmountFields.amountShare" aria-label={t('scanEat.amountShare')} type="range" min=".01" max="1" step=".01" disabled={busy} value={fraction} onChange={e=>onQuantity(String(Math.round(Number(e.target.value)*packageMilli)/1000))}/></FloatingLabel>}
  <div className={styles.grid}>
   <FloatingLabel caption={<RequiredText>{unitLabel?t('scanEat.quantityWithUnit',{unit:unitLabel}):t('scanEat.quantity')}</RequiredText>}><input data-testid="scanner.consumption.quantity" ref={amountRef} name="quantity" required inputMode="decimal" value={quantity} disabled={busy} onChange={e=>onQuantity(e.target.value)}/></FloatingLabel>
   {unitControl}
   <FloatingLabel caption={<RequiredText>{t('scanEat.consumptionDate')}</RequiredText>}><input data-testid="smartScanner.consumptionAmountFields.consumptionDate" name="date" type="date" max={today} required value={date} disabled={busy} onChange={e=>onDate(e.target.value)}/></FloatingLabel>
   <ActualTimeField time={time} onTime={onTime} busy={busy}/>
  </div>
 </>
}
