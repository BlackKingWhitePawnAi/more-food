import {useId,useState,type CSSProperties} from 'react'
import styles from './NutritionCharts.module.css'

export interface TrendPoint {
  label:string
  planned:number|null
  actual:number|null
  plannedPartial?:boolean
  actualPartial?:boolean
  plannedEstimated?:boolean
  actualEstimated?:boolean
  plannedEmpty?:boolean
  actualEmpty?:boolean
}
export interface DistributionItem {label:string;value:number|null;partial?:boolean;estimated?:boolean;empty?:boolean}
export interface HeatmapDay {date:string;value:number|null;partial?:boolean;estimated?:boolean;empty?:boolean}

const numberFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
const valid=(value:number|null):value is number=>value!==null&&Number.isFinite(value)&&value>=0
const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>valid(value)?(estimated?'≈ ':'')+numberFormat.format(value)+(partial?' · часть':''):empty?'Нет записей':'Неизвестно'
const maxOf=(values:(number|null)[])=>Math.max(1,...values.filter(valid))
const tone=(index:number)=>['var(--primary)','var(--on-secondary-container)','var(--outline)','var(--on-surface)','var(--secondary)'][index%5]

function Table({title,headers,rows}:{title:string;headers:string[];rows:string[][]}){
  return <details className={styles.tableDetails}><summary>Данные: {title}</summary><div className={styles.tableScroll}><table><caption className={styles.srOnly}>{title}</caption><thead><tr>{headers.map((header,index)=><th key={index} scope="col">{header}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={index}>{row.map((cell,col)=>col===0?<th key={col} scope="row">{cell}</th>:<td key={col}>{cell}</td>)}</tr>)}</tbody></table></div></details>
}
function PartialNote({partial}:{partial:boolean}){return partial?<small>Часть — известный итог: некоторые данные отсутствуют. Неизвестно или нет записей — не ноль.</small>:null}

export function TrendChart({title,unit,points,mode='bars',onSelect}:{title:string;unit:string;points:readonly TrendPoint[];mode?:'bars'|'lines';onSelect?:(index:number)=>void}){
  const id=useId(),[selected,setSelected]=useState<number|null>(null)
  if(!points.length)return <p>Нет данных: {title}</p>
  const index=Math.min(points.length-1,selected??points.length-1),point=points[index]!
  const select=(i:number)=>{setSelected(i);onSelect?.(i)}
  const max=maxOf(points.flatMap(p=>[p.planned,p.actual])),width=640,height=210,step=width/points.length
  const y=(value:number)=>height-value/max*(height-12)
  const x=(i:number)=>step*(i+.5)
  const series=['planned','actual'] as const
  const emptyKey={planned:'plannedEmpty',actual:'actualEmpty'} as const
  const partialKey={planned:'plannedPartial',actual:'actualPartial'} as const
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.legend}><span><i className={styles.planKey}/> План</span><span><i className={styles.actualKey}/> Факт</span><span>{unit}</span></div>
    <div className={styles.plot}>
      <div className={styles.axis}><span>{numberFormat.format(max)}</span><span>0</span></div>
      <svg className={styles.trend} viewBox={`0 0 ${width} ${height+6}`} aria-hidden="true" onClick={event=>{const rect=event.currentTarget.getBoundingClientRect();select(Math.max(0,Math.min(points.length-1,Math.floor((event.clientX-rect.left)/rect.width*points.length))))}}>
        <defs><pattern id={id+'hatch'} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6" stroke="currentColor" strokeWidth="2"/></pattern></defs>
        {[0,.5,1].map(t=><line key={t} x1="0" x2={width} y1={y(max*t)} y2={y(max*t)} className={styles.gridline}/>)}
        <rect x={step*index} width={step} y={0} height={height+4} className={styles.selection}/>
        {series.map((key,s)=>mode==='bars'?<g key={key} className={s===0?styles.plan:styles.actual}>{points.map((p,i)=>{
          const value=p[key],barWidth=Math.min(step*.31,28),left=x(i)+(s===0?-barWidth-1:1)
          if(!valid(value)&&p[emptyKey[key]])return null
          if(!valid(value))return <path key={i} d={`M${left} ${height-3}l${barWidth} 6m0 -6l-${barWidth} 6`} className={styles.missing}/>
          const top=y(value),h=Math.max(2,height-top)
          return <g key={i}><rect x={left} y={height-h} width={barWidth} height={h} rx="1" className={s===0?styles.planBar:styles.actualBar}/>{p[partialKey[key]]&&<rect x={left} y={height-h} width={barWidth} height={h} fill={`url(#${id}hatch)`}/>}</g>
        })}</g>:<g key={key} className={s===0?styles.plan:styles.actual}>{points.map((p,i)=>{
          const value=p[key],previous=points[i-1]?.[key]
          if(!valid(value)&&p[emptyKey[key]])return null
          if(!valid(value))return <path key={i} d={`M${x(i)-3} ${height-3}l6 6m0 -6l-6 6`} className={styles.missing}/>
          const partial=p[partialKey[key]]
          return <g key={i}>{valid(previous??null)&&<line x1={x(i-1)} y1={y(previous!)} x2={x(i)} y2={y(value)} className={styles.seriesLine} strokeDasharray={s===0||partial||points[i-1]?.[partialKey[key]]?'5 5':undefined}/>}<circle cx={x(i)} cy={y(value)} r={partial?4:3} className={partial?styles.partialPoint:styles.point}/></g>
        })}</g>)}
      </svg>
    </div>
    <div className={styles.endpoints}><span>{points[0]!.label}</span><span>{points.at(-1)?.label}</span></div>
    <label className={styles.selector}>Дата / период <select value={index} onChange={event=>select(Number(event.currentTarget.value))}>{points.map((p,i)=><option key={i} value={i}>{p.label}</option>)}</select></label>
    <dl className={styles.readout}><div><dt>План, {unit}</dt><dd>{fmt(point.planned,point.plannedPartial,point.plannedEstimated,point.plannedEmpty)}</dd></div><div><dt>Факт, {unit}</dt><dd>{fmt(point.actual,point.actualPartial,point.actualEstimated,point.actualEmpty)}</dd></div></dl>
    <PartialNote partial={points.some(p=>Boolean(p.plannedPartial||p.actualPartial))}/>
    {points.some(p=>!valid(p.planned)||!valid(p.actual))&&<small>× Неизвестно; пустой промежуток — нет записей. Это не ноль.</small>}
    <Table title={title} headers={['Период','План, '+unit,'Факт, '+unit]} rows={points.map(p=>[p.label,fmt(p.planned,p.plannedPartial,p.plannedEstimated,p.plannedEmpty),fmt(p.actual,p.actualPartial,p.actualEstimated,p.actualEmpty)])}/>
  </section>
}

export function DistributionChart({title,unit,items,donut=false}:{title:string;unit:string;items:readonly DistributionItem[];donut?:boolean}){
  if(!items.length)return <p>Нет данных: {title}</p>
  const max=maxOf(items.map(i=>i.value)),total=items.reduce((sum,i)=>sum+(valid(i.value)?i.value:0),0)
  let cursor=0
  const stops:string[]=[]
  for(const [index,item] of items.entries()){
    if(!valid(item.value)||!item.value||!total)continue
    const from=cursor
    cursor+=item.value/total*100
    stops.push(`${tone(index)} ${from}% ${cursor}%`)
  }
  const partial=items.some(item=>item.partial||!valid(item.value)),estimated=items.some(item=>item.estimated)
  return <section className={styles.chart} aria-label={title}>
    {donut&&total>0&&<div className={styles.donut} aria-hidden="true" style={{background:stops.length===1?tone(items.findIndex(item=>valid(item.value)&&item.value>0)):`conic-gradient(${stops.join(',')})`}}><div/></div>}
    {donut&&total>0&&<p><strong>{partial?'Известно':'Всего'}: {estimated?'≈ ':''}{numberFormat.format(total)} {unit}</strong></p>}
    <ul className={styles.distribution}>{items.map((item,index)=><li key={index}>
      <div><span>{donut&&<i style={{background:tone(index)}}/>}{item.label}</span><strong>{fmt(item.value,item.partial,item.estimated,item.empty)}{valid(item.value)?' '+unit:''}{donut&&total>0&&valid(item.value)?' · '+(estimated?'≈ ':'')+numberFormat.format(item.value/total*100)+'%':''}</strong></div>
      {!donut&&<div className={styles.track} aria-hidden="true">{valid(item.value)?<span className={item.partial?styles.partialBar:''} style={{inlineSize:`${item.value/max*100}%`}}/>:<span className={styles.unknownBar}/>}</div>}
    </li>)}</ul>
    <PartialNote partial={partial}/>
    <Table title={title} headers={['Категория',unit]} rows={items.map(item=>[item.label,fmt(item.value,item.partial,item.estimated,item.empty)])}/>
  </section>
}

const dateLabel=(date:string)=>date.split('-').reverse().join('.')
export function HeatmapChart({title,days,onSelect}:{title:string;days:readonly HeatmapDay[];onSelect?:(date:string)=>void}){
  const [selected,setSelected]=useState<number|null>(null)
  if(!days.length)return <p>Нет данных: {title}</p>
  const index=Math.min(days.length-1,selected??days.length-1),current=days[index]!,max=maxOf(days.map(d=>d.value))
  const select=(i:number)=>{setSelected(i);onSelect?.(days[i]!.date)}
  const first=new Date(days[0]!.date+'T12:00:00')
  const offset=(first.getDay()+6)%7
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.heatmap} aria-hidden="true">
      {['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day=><small key={day}>{day}</small>)}
      {Array.from({length:offset},(_,i)=><span key={'empty'+i}/>)}
      {days.map((day,i)=><span key={day.date} data-selected={i===index} className={`${styles.heatCell} ${!valid(day.value)?styles.heatUnknown:day.partial?styles.heatPartial:''}`} style={{'--intensity':valid(day.value)?`${Math.round(day.value/max*38)}%`:'0%'} as CSSProperties} onClick={()=>select(i)}><span>{Number(day.date.slice(-2))}</span>{!valid(day.value)&&<span className={styles.cellMarker}>{day.empty?'—':'×'}</span>}{valid(day.value)&&day.partial&&<span className={styles.cellMarker}>*</span>}</span>)}
    </div>
    <small>Темнее — большее значение в выбранном периоде; — нет записей, × неизвестно, * известная часть.</small>
    <label className={styles.selector}>Дата <select value={index} onChange={event=>select(Number(event.currentTarget.value))}>{days.map((day,i)=><option key={day.date} value={i}>{dateLabel(day.date)}</option>)}</select></label>
    <p><strong>{dateLabel(current.date)}:</strong> {fmt(current.value,current.partial,current.estimated,current.empty)}</p>
    <Table title={title} headers={['Дата','Значение']} rows={days.map(day=>[dateLabel(day.date),fmt(day.value,day.partial,day.estimated,day.empty)])}/>
  </section>
}
