export const MAX_CONSUMPTION_GROUP=32
export interface ConsumptionGroup {id:string;index:number;count:number}
export const isConsumptionGroupId=(id:unknown):id is string=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(id)
export const groupMealId=(id:string,index:number)=>'group-eat:'+id+':'+index
export function isConsumptionGroup(value:unknown):value is ConsumptionGroup{
 if(!value||typeof value!=='object'||Array.isArray(value))return false
 const row=value as Record<string,unknown>
 return Object.keys(row).length===3&&isConsumptionGroupId(row.id)&&typeof row.index==='number'&&Number.isInteger(row.index)&&typeof row.count==='number'&&Number.isInteger(row.count)&&row.count>=1&&row.count<=MAX_CONSUMPTION_GROUP&&row.index>=0&&row.index<row.count
}
interface Member {id:string;consumptionGroup?:ConsumptionGroup;batchId?:string;date:string;actualDate?:string;status:string;cookServings:number;eatServings:number;immediateBatchConsumption?:true;consumptionVoidedAt?:string}
export function validGroupMembers(id:string,rows:readonly Member[]):boolean{
 if(!rows.length||!isConsumptionGroup(rows[0]?.consumptionGroup))return false
 const first=rows[0]!,count=first.consumptionGroup!.count
 if(rows.length!==count||new Set(rows.map(m=>m.batchId)).size!==count)return false
 return new Set(rows.map(m=>m.consumptionGroup?.index)).size===count&&rows.every(m=>{
  const g=m.consumptionGroup
  return isConsumptionGroup(g)&&g.id===id&&g.count===count&&m.id===groupMealId(id,g.index)&&Boolean(m.batchId)&&m.immediateBatchConsumption===true&&m.status==='cooked'&&m.cookServings===0&&m.eatServings>0&&m.date===first.date&&m.actualDate===first.actualDate&&m.actualDate===m.date&&Boolean(m.consumptionVoidedAt)===Boolean(first.consumptionVoidedAt)
 })
}
