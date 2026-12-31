import {chartGeometry,chartHeatColor} from '../design/render-tokens'
import { InfoBadgePopover } from './InfoBadgePopover'
import { FloatingLabel } from './FloatingLabel'
import { ExpansionItem } from './ExpansionItem'
import {useState} from 'react'
import {useTheme} from '../features/settings/ThemeProvider'
import {chartColors} from '../features/settings/theme'
import {LocalChart} from './LocalChart'
import {formatChartNumber} from './chartNumber'
import {chartSpansYears,formatChartDate,formatTableDate,isChartDate} from './chartDate'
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
  plannedEvents?:number
  actualEvents?:number
}
export interface DistributionItem {label:string;value:number|null;partial?:boolean;estimated?:boolean;empty?:boolean}
export interface HeatmapDay {date:string;value:number|null;partial?:boolean;estimated?:boolean;empty?:boolean;events?:number}

const numberFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2})
const valid=(value:number|null):value is number=>value!==null&&Number.isFinite(value)&&value>=0
const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>valid(value)?(estimated?'≈ ':'')+numberFormat.format(value)+(partial?' · часть':''):empty?'Нет записей':'Неизвестно'
const maxOf=(values:(number|null)[])=>Math.max(1,...values.filter(valid))
// Format only at the rendering boundary. Axis categories keep their ISO values.
const axisDate=(key:string)=>formatChartDate(key)
const tooltipDate=({value}:{value:unknown})=>formatChartDate(String(value),true)
const tone=(index:number)=>['var(--primary)','var(--on-secondary-container)','var(--outline)','var(--on-surface)','var(--secondary)'][index%5]

function Table({title,headers,rows,periodColumn=false}:{title:string;headers:string[];rows:string[][];periodColumn?:boolean}){
  return <ExpansionItem className={styles.tableDetails} heading={<>Данные: {title}</>}><div className={styles.tableScroll} role="region" aria-label={'Таблица: '+title} tabIndex={0}><table data-period={periodColumn||undefined}><caption className={styles.srOnly}>{title}</caption><thead><tr>{headers.map((header,index)=><th key={index} scope="col">{header}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={index}>{row.map((cell,col)=>col===0?<th key={col} scope="row" title={periodColumn&&isChartDate(cell)?formatChartDate(cell,true):undefined} data-date={periodColumn&&isChartDate(cell)?cell:undefined}>{periodColumn?formatTableDate(cell):cell}</th>:<td key={col}>{cell}</td>)}</tr>)}</tbody></table></div></ExpansionItem>
}
const partialNote='Часть — известный итог: некоторые данные отсутствуют. Неизвестно или нет записей — не ноль.'

/** A categorical marker strip, separate from the numeric axes. Unknown
 * recorded values are never plotted as zero or a guessed numeric height. */
function RecordedUnknownDates({items,onSelect}:{items:readonly {index:number;label:string;description:string}[];onSelect:(index:number)=>void}){
  if(!items.length)return null
  return <section className={styles.unknownDates} aria-label="Записи с неизвестными значениями">
    <div className={styles.helpRow}><strong>Записи есть, значения неизвестны</strong><InfoBadgePopover variant="question" label="Неизвестные значения">Знак ? — употребление записано, но числовое значение не рассчитано.</InfoBadgePopover></div>
    <div className={styles.unknownMarkers}>{items.map(item=><button key={item.index} type="button" className={styles.unknownMarker} onClick={()=>onSelect(item.index)}
      aria-label={item.label+': '+item.description}><span aria-hidden="true" className={styles.markerSymbol}>?</span><span>{item.label}<small>{item.description}</small></span></button>)}</div>
  </section>
}
const eventText=(events:number)=>'записей: '+events

export function TrendChart({title,unit,points,mode='bars',selectedIndex,onSelect}:{title:string;unit:string;points:readonly TrendPoint[];mode?:'bars'|'lines';selectedIndex?:number;onSelect?:(index:number)=>void}){
  const palette=chartColors[useTheme().resolved]
  const [selected,setSelected]=useState<number|null>(null)
  if(!points.length)return <p>Нет данных: {title}</p>
  const latestActual=points.map(p=>Boolean(p.actualEvents)).lastIndexOf(true)
  const latest=latestActual>=0?latestActual:points.map(p=>valid(p.planned)).lastIndexOf(true)
  const index=Math.min(points.length-1,selectedIndex??selected??(latest>=0?latest:points.length-1)),point=points[index]!
  const select=(i:number)=>{setSelected(i);onSelect?.(i)}
  const withYear=chartSpansYears(points.map(p=>p.label))
  const max=maxOf(points.flatMap(p=>[p.planned,p.actual]))
  const values=(key:'planned'|'actual')=>points.map(p=>({value:valid(p[key])?p[key]:null,symbol:p[key==='planned'?'plannedPartial':'actualPartial']?'emptyCircle':'circle'}))
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.legend}><span><i className={styles.planKey}/> План</span><span><i className={styles.actualKey}/> Факт</span><span>{unit}</span><InfoBadgePopover variant="question" label={title}>{points.some(p=>Boolean(p.plannedPartial||p.actualPartial))&&partialNote} Пропуски означают неизвестное значение или отсутствие записей; различие указано в таблице. Это не ноль.</InfoBadgePopover></div>
    <LocalChart options={{grid:{left:8,right:8,top:12,bottom:12,containLabel:true},tooltip:{trigger:'axis',renderMode:'richText',confine:true,axisPointer:{label:{formatter:tooltipDate}},valueFormatter:formatChartNumber},xAxis:{type:'category',data:points.map(p=>p.label),axisLabel:{hideOverlap:true,formatter:axisDate}},yAxis:{type:'value',min:0,max,axisLabel:{formatter:formatChartNumber}},series:[
      {name:'План',type:mode==='bars'?'bar':'line',data:values('planned'),connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:palette.secondary},lineStyle:{type:'dashed'}},
      {name:'Факт',type:mode==='bars'?'bar':'line',data:values('actual'),connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:palette.primary}}
    ]}} onSelect={select}/>
    <RecordedUnknownDates items={points.flatMap((p,index)=>{const parts:string[]=[];if(p.actualEvents&&!valid(p.actual))parts.push('Факт — '+eventText(p.actualEvents));if(p.plannedEvents&&!valid(p.planned))parts.push('План — '+eventText(p.plannedEvents));return parts.length?[{index,label:formatChartDate(p.label,withYear),description:parts.join(' · ')}]:[]})} onSelect={select}/>
    <div className={styles.endpoints}><span>{formatChartDate(points[0]!.label,true)}</span><span>{formatChartDate(points.at(-1)!.label,true)}</span></div>
    <FloatingLabel className={styles.selector} caption={<>Дата / период</>}><select value={index} onChange={event=>select(Number(event.currentTarget.value))}>{points.map((p,i)=><option key={p.label} value={i}>{formatChartDate(p.label,withYear)}</option>)}</select></FloatingLabel>
    <dl className={styles.readout}><div><dt>План, {unit}</dt><dd>{point.planned===null?'Норма не задана':fmt(point.planned,point.plannedPartial,point.plannedEstimated,point.plannedEmpty)}</dd></div><div><dt>Факт, {unit}</dt><dd>{fmt(point.actual,point.actualPartial,point.actualEstimated,point.actualEmpty)}</dd>{point.actualEvents!==undefined&&<small>Записей: {point.actualEvents}</small>}</div></dl>

    <Table periodColumn title={title} headers={['Период','План, '+unit,'Факт, '+unit,'Записей в дневнике']} rows={points.map(p=>[p.label,p.planned===null?'Норма не задана':fmt(p.planned,p.plannedPartial,p.plannedEstimated,p.plannedEmpty),fmt(p.actual,p.actualPartial,p.actualEstimated,p.actualEmpty),String(p.actualEvents??'—')])}/>
  </section>
}

export function DistributionChart({title,unit,items,donut=false,firstAtTop=false}:{title:string;unit:string;items:readonly DistributionItem[];donut?:boolean;firstAtTop?:boolean}){
  const palette=chartColors[useTheme().resolved]
  if(!items.length)return <p>Нет данных: {title}</p>
  const total=items.reduce((sum,i)=>sum+(valid(i.value)?i.value:0),0)
  const partial=items.some(item=>item.partial||!valid(item.value)),estimated=items.some(item=>item.estimated)
  return <section className={styles.chart} aria-label={title}>
    {partial&&<div className={styles.helpRow}><small>Частичные / неизвестные данные</small><InfoBadgePopover variant="question" label={title}>{partialNote}</InfoBadgePopover></div>}
    {donut&&total>0?<LocalChart options={{color:[palette.primary,palette.secondary,palette.outline,palette.ink,palette.gold],tooltip:{trigger:'item',renderMode:'richText',confine:true,valueFormatter:formatChartNumber},series:[{type:'pie',radius:['50%','75%'],label:{show:false},data:items.filter(i=>valid(i.value)&&i.value>0).map(i=>({name:i.label,value:i.value}))}]}} height={200}/>:!donut&&<LocalChart options={{grid:{left:12,right:16,top:12,bottom:24,containLabel:true},tooltip:{trigger:'item',renderMode:'richText',confine:true,valueFormatter:formatChartNumber},xAxis:{type:'value',min:0,axisLabel:{formatter:formatChartNumber}},yAxis:{type:'category',inverse:firstAtTop,data:items.map(i=>i.label),axisLabel:{width:110,overflow:'truncate',interval:0}},series:[{type:'bar',data:items.map(i=>valid(i.value)?i.value:null),itemStyle:{color:palette.primary}}]}} height={Math.max(150,items.length*28+48)}/>}
    {donut&&total>0&&<p><strong>{partial?'Известно':'Всего'}: {estimated?'≈ ':''}{numberFormat.format(total)} {unit}</strong></p>}
    <ul className={styles.distribution}>{items.map((item,index)=><li key={index}>
      <div><span>{donut&&<i style={{background:tone(index)}}/>}{item.label}</span><strong>{fmt(item.value,item.partial,item.estimated,item.empty)}{valid(item.value)?' '+unit:''}{donut&&total>0&&valid(item.value)?' · '+(estimated?'≈ ':'')+numberFormat.format(item.value/total*100)+'%':''}</strong></div>

    </li>)}</ul>
    <Table title={title} headers={['Категория',unit]} rows={items.map(item=>[item.label,fmt(item.value,item.partial,item.estimated,item.empty)])}/>
  </section>
}

export function HeatmapChart({title,days,selectedDate,onSelect}:{title:string;days:readonly HeatmapDay[];selectedDate?:string;onSelect?:(date:string)=>void}){
  const palette=chartColors[useTheme().resolved]
  const [selected,setSelected]=useState<number|null>(null)
  if(!days.length)return <p>Нет данных: {title}</p>
  const chosen=days.findIndex(d=>d.date===selectedDate)
  const index=Math.min(days.length-1,chosen>=0?chosen:selected??days.length-1),current=days[index]!,max=maxOf(days.map(d=>d.value))
  const select=(i:number)=>{setSelected(i);onSelect?.(days[i]!.date)}
  const withYear=chartSpansYears(days.map(d=>d.date))
  return <section className={styles.chart} aria-label={title}>
    <LocalChart height={Math.max(120,Math.ceil((days.length+6)/7)*26+30)} options={{tooltip:{trigger:'item',renderMode:'richText',confine:true,formatter:({dataIndex}:{dataIndex:number})=>{const day=days[dataIndex];return day?formatChartDate(day.date,true)+'\n'+fmt(day.value,day.partial,day.estimated,day.empty):''}},visualMap:{show:false,min:0,max,inRange:{color:[palette.empty,palette.container]}},calendar:{orient:'vertical',range:[days[0]!.date,days.at(-1)!.date],cellSize:['auto',26],top:24,left:4,right:4,bottom:4,dayLabel:{firstDay:1,nameMap:['Вс','Пн','Вт','Ср','Чт','Пт','Сб'],margin:chartGeometry.dayLabelMargin},monthLabel:{show:false},yearLabel:{show:false}},series:[{id:'calories-heatmap',type:'heatmap',coordinateSystem:'calendar',data:days.map((day,i)=>({value:[day.date,valid(day.value)?day.value:day.empty?-2:-1],label:{show:true,formatter:String(Number(day.date.slice(-2)))+(!valid(day.value)?day.empty?'—':'?':day.partial?'*':'')},itemStyle:{color:valid(day.value)?chartHeatColor(palette.rgb,day.value/max):day.empty?palette.empty:palette.unknown,borderColor:i===index?palette.primary:palette.border,borderWidth:i===index?chartGeometry.selectedBorder:chartGeometry.border}}))}]}} onSelect={select}/>
    <div className={styles.helpRow}><small>— нет записей · ? неизвестно · * часть</small><InfoBadgePopover variant="question" label={title}>Темнее — большее значение в выбранном периоде; — нет записей, ? запись есть, калории неизвестны, * известная часть.</InfoBadgePopover></div>
    <FloatingLabel className={styles.selector} caption={<>Дата</>}><select value={index} onChange={event=>select(Number(event.currentTarget.value))}>{days.map((day,i)=><option key={day.date} value={i}>{formatChartDate(day.date,withYear)}</option>)}</select></FloatingLabel>
    <p><strong>{formatChartDate(current.date,true)}:</strong> {fmt(current.value,current.partial,current.estimated,current.empty)}{current.events!==undefined&&<> · записей: {current.events}</>}</p>
    <Table periodColumn title={title} headers={['Дата','Значение','Записей']} rows={days.map(day=>[day.date,fmt(day.value,day.partial,day.estimated,day.empty),String(day.events??'—')])}/>
  </section>
}

/** Shared chart model, independent of the renderer. Two labelled scales keep
 * energy and grams separate; controls/table remain native and accessible. */
export function MultiTrendChart({title,dates,series,selectedIndex,onSelect,missingValueLabel}:{missingValueLabel?:string;title:string;dates:readonly string[];series:readonly import('./ChartSeries').ChartSeries[];selectedIndex?:number;onSelect?:(index:number)=>void}){
  const palette=chartColors[useTheme().resolved]
  const [hidden,setHidden]=useState<string[]>([]),[selected,setSelected]=useState<number|null>(null)
  if(!dates.length)return <p>Нет данных: {title}</p>
  const index=Math.min(dates.length-1,selectedIndex??selected??dates.length-1)
  const select=(i:number)=>{setSelected(i);onSelect?.(i)}
  const withYear=chartSpansYears(dates)
  const visible=series.filter(item=>!hidden.includes(item.id))
  const maxEnergy=maxOf(series.filter(s=>s.unit==='ккал').flatMap(s=>s.values.map(v=>v.value)))
  const maxGrams=maxOf(series.filter(s=>s.unit==='г').flatMap(s=>s.values.map(v=>v.value)))
  const colors=[palette.primary,palette.secondary,palette.ink,palette.outline]
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.seriesControls} role="group" aria-label="Линии КБЖУ">{series.map((s,i)=><label key={s.id}><input type="checkbox" checked={!hidden.includes(s.id)} onChange={e=>setHidden(old=>e.target.checked?old.filter(id=>id!==s.id):[...old,s.id])}/><span aria-hidden="true" style={{color:colors[i%4]}}>●</span>{s.label}, {s.unit}</label>)}</div>
    <LocalChart options={{grid:{left:8,right:8,top:30,bottom:12,containLabel:true},tooltip:{trigger:'axis',renderMode:'richText',confine:true,axisPointer:{label:{formatter:tooltipDate}},valueFormatter:formatChartNumber},xAxis:{type:'category',data:dates,axisLabel:{hideOverlap:true,formatter:axisDate}},yAxis:[{type:'value',name:'ккал',min:0,max:maxEnergy,axisLabel:{formatter:formatChartNumber}},{type:'value',name:'г',min:0,max:maxGrams,axisLabel:{formatter:formatChartNumber}}],series:visible.map(s=>({name:s.label,type:'line',yAxisIndex:s.unit==='ккал'?0:1,connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:colors[series.indexOf(s)%4]},lineStyle:{type:series.indexOf(s)%2?'dashed':'solid'},data:s.values.map(p=>({value:valid(p.value)?p.value:null,symbol:p.partial?'emptyCircle':'circle'}))}))}} onSelect={select}/>
    <RecordedUnknownDates items={dates.flatMap((label,index)=>{const missing=visible.filter(s=>s.values[index]?.events&&!valid(s.values[index]!.value));return missing.length?[{index,label:formatChartDate(label,withYear),description:eventText(missing[0]!.values[index]!.events!)+' · неизвестно: '+missing.map(s=>s.label).join(', ')}]:[]})} onSelect={select}/>
    <div className={styles.endpoints}><span>{formatChartDate(dates[0]!,true)}</span><span>{formatChartDate(dates.at(-1)!,true)}</span></div>
    <FloatingLabel className={styles.selector} caption={<>Дата / период</>}><select value={index} onChange={e=>select(Number(e.currentTarget.value))}>{dates.map((date,i)=><option key={date} value={i}>{formatChartDate(date,withYear)}</option>)}</select></FloatingLabel>
    <dl className={styles.readout}>{visible.map(s=>{const p=s.values[index];return <div key={s.id}><dt>{s.label}, {s.unit}</dt><dd>{p?(!valid(p.value)&&missingValueLabel?missingValueLabel:fmt(p.value,p.partial,p.estimated,p.empty)):'Нет записей'}</dd></div>})}</dl>
    {!visible.length&&<small>Включите хотя бы одну линию.</small>}
    <div className={styles.helpRow}><small>Пропуски — не нули</small><InfoBadgePopover variant="question" label={title}>{series.some(s=>s.values.some(p=>p.partial))&&partialNote} Пропуски означают неизвестное значение или отсутствие записей; различие указано в таблице. Линии не соединяются через пропуски. Таблица сохраняет все показатели.</InfoBadgePopover></div>
    <Table periodColumn title={title} headers={['Период',...series.map(s=>s.label+', '+s.unit)]} rows={dates.map((date,i)=>[date,...series.map(s=>{const p=s.values[i];return p?(!valid(p.value)&&missingValueLabel?missingValueLabel:fmt(p.value,p.partial,p.estimated,p.empty)):'Нет записей'})])}/>
  </section>
}
