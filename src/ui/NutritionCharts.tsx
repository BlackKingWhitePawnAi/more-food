import {useLocale} from '../i18n/react'
import type {Translate} from '../i18n/types'
import type {BuiltInLocale} from '../i18n/locale'
import {formatNumber} from '../i18n/translate'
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

const valid=(value:number|null):value is number=>value!==null&&Number.isFinite(value)&&value>=0
const formatValue=(t:Translate,locale:BuiltInLocale,value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>{if(!valid(value))return t(empty?'charts.empty':'charts.unknown');const text=(estimated?'≈ ':'')+formatNumber(locale,value,{maximumFractionDigits:2});return partial?t('charts.partial',{value:text}):text}
const maxOf=(values:(number|null)[])=>Math.max(1,...values.filter(valid))
// Format only at the rendering boundary. Axis categories keep their ISO values.

const tone=(index:number)=>['var(--primary)','var(--on-secondary-container)','var(--outline)','var(--on-surface)','var(--secondary)'][index%5]

function Table({title,headers,rows,periodColumn=false}:{title:string;headers:string[];rows:string[][];periodColumn?:boolean}){
  const {t,locale}=useLocale()
  return <ExpansionItem data-testid="analytics.chart.table" className={styles.tableDetails} heading={t('charts.tableTitle',{title})}><div className={styles.tableScroll} role="region" aria-label={t('charts.tableRegion',{title})} tabIndex={0}><table data-period={periodColumn||undefined}><caption className={styles.srOnly}>{title}</caption><thead><tr>{headers.map((header,index)=><th key={index} scope="col">{header}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={index}>{row.map((cell,col)=>col===0?<th key={col} scope="row" title={periodColumn&&isChartDate(cell)?formatChartDate(cell,true,locale):undefined} data-date={periodColumn&&isChartDate(cell)?cell:undefined}>{periodColumn?formatTableDate(cell):cell}</th>:<td key={col}>{cell}</td>)}</tr>)}</tbody></table></div></ExpansionItem>
}

/** A categorical marker strip, separate from the numeric axes. Unknown
 * recorded values are never plotted as zero or a guessed numeric height. */
function RecordedUnknownDates({items,onSelect}:{items:readonly {index:number;label:string;description:string}[];onSelect:(index:number)=>void}){
  const {t}=useLocale()
  if(!items.length)return null
  return <section className={styles.unknownDates} aria-label={t('charts.unknownRecords')}>
    <div className={styles.helpRow}><strong>{t('charts.unknownHeading')}</strong><InfoBadgePopover variant="question" label={t('charts.unknownValues')}>{t('charts.unknownMarker')}</InfoBadgePopover></div>
    <div className={styles.unknownMarkers}>{items.map(item=><button data-testid="analytics.chart.unknownDate" key={item.index} type="button" className={styles.unknownMarker} onClick={()=>onSelect(item.index)}
      aria-label={t('charts.markerLabel',{label:item.label,description:item.description})}><span aria-hidden="true" className={styles.markerSymbol}>?</span><span>{item.label}<small>{item.description}</small></span></button>)}</div>
  </section>
}

export function TrendChart({title,unit,points,mode='bars',selectedIndex,onSelect}:{title:string;unit:string;points:readonly TrendPoint[];mode?:'bars'|'lines';selectedIndex?:number;onSelect?:(index:number)=>void}){
  const {t,locale}=useLocale()
  const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>formatValue(t,locale,value,partial,estimated,empty)
  const chartNumber=(value:unknown)=>formatChartNumber(value,locale)
  const numberFormat=new Intl.NumberFormat(locale,{maximumFractionDigits:2})
  const palette=chartColors[useTheme().resolved]
  const [selected,setSelected]=useState<number|null>(null)
  if(!points.length)return <p>{t('charts.none',{title})}</p>
  const latestActual=points.map(p=>Boolean(p.actualEvents)).lastIndexOf(true)
  const latest=latestActual>=0?latestActual:points.map(p=>valid(p.planned)).lastIndexOf(true)
  const index=Math.min(points.length-1,selectedIndex??selected??(latest>=0?latest:points.length-1)),point=points[index]!
  const select=(i:number)=>{setSelected(i);onSelect?.(i)}
  const withYear=chartSpansYears(points.map(p=>p.label))
  const axisDate=(key:string)=>formatChartDate(key,false,locale)
  const tooltipDate=({value}:{value:unknown})=>formatChartDate(String(value),true,locale)
  const max=maxOf(points.flatMap(p=>[p.planned,p.actual]))
  const values=(key:'planned'|'actual')=>points.map(p=>({value:valid(p[key])?p[key]:null,symbol:p[key==='planned'?'plannedPartial':'actualPartial']?'emptyCircle':'circle'}))
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.legend}><span><i className={styles.planKey}/> {t('charts.plan')}</span><span><i className={styles.actualKey}/> {t('charts.actual')}</span><span>{unit}</span><InfoBadgePopover variant="question" label={title}>{points.some(p=>Boolean(p.plannedPartial||p.actualPartial))&&t('charts.partialNote')}{' '}{t('charts.gaps')}</InfoBadgePopover></div>
    <LocalChart options={{grid:{left:8,right:8,top:12,bottom:12,containLabel:true},tooltip:{trigger:'axis',renderMode:'richText',confine:true,axisPointer:{label:{formatter:tooltipDate}},valueFormatter:chartNumber},xAxis:{type:'category',data:points.map(p=>p.label),axisLabel:{hideOverlap:true,formatter:axisDate}},yAxis:{type:'value',min:0,max,axisLabel:{formatter:chartNumber}},series:[
      {name:t('charts.plan'),type:mode==='bars'?'bar':'line',data:values('planned'),connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:palette.secondary},lineStyle:{type:'dashed'}},
      {name:t('charts.actual'),type:mode==='bars'?'bar':'line',data:values('actual'),connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:palette.primary}}
    ]}} onSelect={select}/>
    <RecordedUnknownDates items={points.flatMap((p,index)=>{const parts:string[]=[];if(p.actualEvents&&!valid(p.actual))parts.push(t('charts.actualEvents',{events:t('charts.eventCount',{count:p.actualEvents})}));if(p.plannedEvents&&!valid(p.planned))parts.push(t('charts.planEvents',{events:t('charts.eventCount',{count:p.plannedEvents})}));return parts.length?[{index,label:formatChartDate(p.label,withYear,locale),description:parts.join(' · ')}]:[]})} onSelect={select}/>
    <div className={styles.endpoints}><span>{formatChartDate(points[0]!.label,true,locale)}</span><span>{formatChartDate(points.at(-1)!.label,true,locale)}</span></div>
    <FloatingLabel className={styles.selector} caption={t('charts.periodSelect')}><select data-testid="analytics.chart.pointDate" value={index} onChange={event=>select(Number(event.currentTarget.value))}>{points.map((p,i)=><option key={p.label} value={i}>{formatChartDate(p.label,withYear,locale)}</option>)}</select></FloatingLabel>
    <dl className={styles.readout}><div><dt>{t('charts.planUnit',{unit})}</dt><dd>{point.planned===null?t('charts.noTarget'):fmt(point.planned,point.plannedPartial,point.plannedEstimated,point.plannedEmpty)}</dd></div><div><dt>{t('charts.actualUnit',{unit})}</dt><dd>{fmt(point.actual,point.actualPartial,point.actualEstimated,point.actualEmpty)}</dd>{point.actualEvents!==undefined&&<small>{t('charts.eventsCount',{count:point.actualEvents})}</small>}</div></dl>

    <Table periodColumn title={title} headers={[t('charts.period'),t('charts.planUnit',{unit}),t('charts.actualUnit',{unit}),t('charts.diaryEntries')]} rows={points.map(p=>[p.label,p.planned===null?t('charts.noTarget'):fmt(p.planned,p.plannedPartial,p.plannedEstimated,p.plannedEmpty),fmt(p.actual,p.actualPartial,p.actualEstimated,p.actualEmpty),p.actualEvents===undefined?'—':numberFormat.format(p.actualEvents)])}/>
  </section>
}

export function DistributionChart({title,unit,items,donut=false,firstAtTop=false}:{title:string;unit:string;items:readonly DistributionItem[];donut?:boolean;firstAtTop?:boolean}){
  const {t,locale}=useLocale()
  const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>formatValue(t,locale,value,partial,estimated,empty)
  const chartNumber=(value:unknown)=>formatChartNumber(value,locale)
  const numberFormat=new Intl.NumberFormat(locale,{maximumFractionDigits:2})
  const palette=chartColors[useTheme().resolved]
  if(!items.length)return <p>{t('charts.none',{title})}</p>
  const total=items.reduce((sum,i)=>sum+(valid(i.value)?i.value:0),0)
  const partial=items.some(item=>item.partial||!valid(item.value)),estimated=items.some(item=>item.estimated)
  return <section className={styles.chart} aria-label={title}>
    {partial&&<div className={styles.helpRow}><small>{t('charts.partialUnknown')}</small><InfoBadgePopover variant="question" label={title}>{t('charts.partialNote')}</InfoBadgePopover></div>}
    {donut&&total>0?<LocalChart options={{color:[palette.primary,palette.secondary,palette.outline,palette.ink,palette.gold],tooltip:{trigger:'item',renderMode:'richText',confine:true,valueFormatter:chartNumber},series:[{type:'pie',radius:['50%','75%'],label:{show:false},data:items.filter(i=>valid(i.value)&&i.value>0).map(i=>({name:i.label,value:i.value}))}]}} height={200}/>:!donut&&<LocalChart options={{grid:{left:12,right:16,top:12,bottom:24,containLabel:true},tooltip:{trigger:'item',renderMode:'richText',confine:true,valueFormatter:chartNumber},xAxis:{type:'value',min:0,axisLabel:{formatter:chartNumber}},yAxis:{type:'category',inverse:firstAtTop,data:items.map(i=>i.label),axisLabel:{width:110,overflow:'truncate',interval:0}},series:[{type:'bar',data:items.map(i=>valid(i.value)?i.value:null),itemStyle:{color:palette.primary}}]}} height={Math.max(150,items.length*28+48)}/>}
    {donut&&total>0&&<p><strong>{t(partial?'charts.known':'charts.total',{value:(estimated?'≈ ':'')+numberFormat.format(total),unit})}</strong></p>}
    <ul className={styles.distribution}>{items.map((item,index)=><li key={index}>
      <div><span>{donut&&<i style={{background:tone(index)}}/>}{item.label}</span><strong>{fmt(item.value,item.partial,item.estimated,item.empty)}{valid(item.value)?' '+unit:''}{donut&&total>0&&valid(item.value)?' · '+(estimated?'≈ ':'')+t('charts.sharePercent',{value:numberFormat.format(item.value/total*100)}):''}</strong></div>

    </li>)}</ul>
    <Table title={title} headers={[t('charts.category'),unit]} rows={items.map(item=>[item.label,fmt(item.value,item.partial,item.estimated,item.empty)])}/>
  </section>
}


export function HeatmapChart({title,days,selectedDate,onSelect}:{title:string;days:readonly HeatmapDay[];selectedDate?:string;onSelect?:(date:string)=>void}){
  const {t,locale}=useLocale()
  const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>formatValue(t,locale,value,partial,estimated,empty)
  const numberFormat=new Intl.NumberFormat(locale,{maximumFractionDigits:2})
  const palette=chartColors[useTheme().resolved]
  const [selected,setSelected]=useState<number|null>(null)
  if(!days.length)return <p>{t('charts.none',{title})}</p>
  const chosen=days.findIndex(d=>d.date===selectedDate)
  const index=Math.min(days.length-1,chosen>=0?chosen:selected??days.length-1),current=days[index]!,max=maxOf(days.map(d=>d.value))
  const select=(i:number)=>{setSelected(i);onSelect?.(days[i]!.date)}
  const withYear=chartSpansYears(days.map(d=>d.date))
  return <section className={styles.chart} aria-label={title}>
    <LocalChart height={Math.max(120,Math.ceil((days.length+6)/7)*26+30)} options={{tooltip:{trigger:'item',renderMode:'richText',confine:true,formatter:({dataIndex}:{dataIndex:number})=>{const day=days[dataIndex];return day?formatChartDate(day.date,true,locale)+'\n'+fmt(day.value,day.partial,day.estimated,day.empty):''}},visualMap:{show:false,min:0,max,inRange:{color:[palette.empty,palette.container]}},calendar:{orient:'vertical',range:[days[0]!.date,days.at(-1)!.date],cellSize:['auto',26],top:24,left:4,right:4,bottom:4,dayLabel:{firstDay:1,nameMap:Array.from({length:7},(_,i)=>{const day=new Intl.DateTimeFormat(locale,{weekday:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2024,0,7+i)));return day.charAt(0).toLocaleUpperCase(locale)+day.slice(1)}),margin:chartGeometry.dayLabelMargin},monthLabel:{show:false},yearLabel:{show:false}},series:[{id:'calories-heatmap',type:'heatmap',coordinateSystem:'calendar',data:days.map((day,i)=>({value:[day.date,valid(day.value)?day.value:day.empty?-2:-1],label:{show:true,formatter:String(Number(day.date.slice(-2)))+(!valid(day.value)?day.empty?'—':'?':day.partial?'*':'')},itemStyle:{color:valid(day.value)?chartHeatColor(palette.rgb,day.value/max):day.empty?palette.empty:palette.unknown,borderColor:i===index?palette.primary:palette.border,borderWidth:i===index?chartGeometry.selectedBorder:chartGeometry.border}}))}]}} onSelect={select}/>
    <div className={styles.helpRow}><small>{t('charts.heatLegend')}</small><InfoBadgePopover variant="question" label={title}>{t('charts.heatHelp')}</InfoBadgePopover></div>
    <FloatingLabel className={styles.selector} caption={t('charts.date')}><select data-testid="analytics.chart.day" value={index} onChange={event=>select(Number(event.currentTarget.value))}>{days.map((day,i)=><option key={day.date} value={i}>{formatChartDate(day.date,withYear,locale)}</option>)}</select></FloatingLabel>
    <p><strong>{t('charts.dateValue',{date:formatChartDate(current.date,true,locale)})}</strong> {fmt(current.value,current.partial,current.estimated,current.empty)}{current.events!==undefined&&<> · {t('charts.eventCount',{count:current.events})}</>}</p>
    <Table periodColumn title={title} headers={[t('charts.date'),t('charts.value'),t('charts.entries')]} rows={days.map(day=>[day.date,fmt(day.value,day.partial,day.estimated,day.empty),day.events===undefined?'—':numberFormat.format(day.events)])}/>
  </section>
}

/** Shared chart model, independent of the renderer. Two labelled scales keep
 * energy and grams separate; controls/table remain native and accessible. */
export function MultiTrendChart({title,dates,series,selectedIndex,onSelect,missingValueLabel}:{missingValueLabel?:string;title:string;dates:readonly string[];series:readonly import('./ChartSeries').ChartSeries[];selectedIndex?:number;onSelect?:(index:number)=>void}){
  const {t,locale}=useLocale()
  const fmt=(value:number|null,partial?:boolean,estimated?:boolean,empty?:boolean)=>formatValue(t,locale,value,partial,estimated,empty)
  const chartNumber=(value:unknown)=>formatChartNumber(value,locale)
  const palette=chartColors[useTheme().resolved]
  const [hidden,setHidden]=useState<string[]>([]),[selected,setSelected]=useState<number|null>(null)
  if(!dates.length)return <p>{t('charts.none',{title})}</p>
  const index=Math.min(dates.length-1,selectedIndex??selected??dates.length-1)
  const select=(i:number)=>{setSelected(i);onSelect?.(i)}
  const withYear=chartSpansYears(dates)
  const axisDate=(key:string)=>formatChartDate(key,false,locale)
  const tooltipDate=({value}:{value:unknown})=>formatChartDate(String(value),true,locale)
  const visible=series.filter(item=>!hidden.includes(item.id))
  const maxEnergy=maxOf(series.filter(s=>s.unit==='ккал').flatMap(s=>s.values.map(v=>v.value)))
  const maxGrams=maxOf(series.filter(s=>s.unit==='г').flatMap(s=>s.values.map(v=>v.value)))
  const colors=[palette.primary,palette.secondary,palette.ink,palette.outline]
  return <section className={styles.chart} aria-label={title}>
    <div className={styles.seriesControls} role="group" aria-label={t('charts.series')}>{series.map((s,i)=><label key={s.id}><input data-testid="analytics.chart.series" type="checkbox" checked={!hidden.includes(s.id)} onChange={e=>setHidden(old=>e.target.checked?old.filter(id=>id!==s.id):[...old,s.id])}/><span aria-hidden="true" style={{color:colors[i%4]}}>●</span>{t('charts.labelUnit',{label:s.label,unit:s.displayUnit??t(s.unit==='ккал'?'starter.kcal':'starter.grams')})}</label>)}</div>
    <LocalChart options={{grid:{left:8,right:8,top:30,bottom:12,containLabel:true},tooltip:{trigger:'axis',renderMode:'richText',confine:true,axisPointer:{label:{formatter:tooltipDate}},valueFormatter:chartNumber},xAxis:{type:'category',data:dates,axisLabel:{hideOverlap:true,formatter:axisDate}},yAxis:[{type:'value',name:t('starter.kcal'),min:0,max:maxEnergy,axisLabel:{formatter:chartNumber}},{type:'value',name:t('starter.grams'),min:0,max:maxGrams,axisLabel:{formatter:chartNumber}}],series:visible.map(s=>({name:s.label,type:'line',yAxisIndex:s.unit==='ккал'?0:1,connectNulls:false,showSymbol:true,showAllSymbol:true,symbolSize:7,itemStyle:{color:colors[series.indexOf(s)%4]},lineStyle:{type:series.indexOf(s)%2?'dashed':'solid'},data:s.values.map(p=>({value:valid(p.value)?p.value:null,symbol:p.partial?'emptyCircle':'circle'}))}))}} onSelect={select}/>
    <RecordedUnknownDates items={dates.flatMap((label,index)=>{const missing=visible.filter(s=>s.values[index]?.events&&!valid(s.values[index]!.value));return missing.length?[{index,label:formatChartDate(label,withYear,locale),description:t('charts.eventUnknown',{events:t('charts.eventCount',{count:missing[0]!.values[index]!.events!}),labels:missing.map(s=>s.label).join(', ')})}]:[]})} onSelect={select}/>
    <div className={styles.endpoints}><span>{formatChartDate(dates[0]!,true,locale)}</span><span>{formatChartDate(dates.at(-1)!,true,locale)}</span></div>
    <FloatingLabel className={styles.selector} caption={t('charts.periodSelect')}><select data-testid="analytics.chart.periodDate" value={index} onChange={e=>select(Number(e.currentTarget.value))}>{dates.map((date,i)=><option key={date} value={i}>{formatChartDate(date,withYear,locale)}</option>)}</select></FloatingLabel>
    <dl className={styles.readout}>{visible.map(s=>{const p=s.values[index];return <div key={s.id}><dt>{t('charts.labelUnit',{label:s.label,unit:s.displayUnit??t(s.unit==='ккал'?'starter.kcal':'starter.grams')})}</dt><dd>{p?(!valid(p.value)&&missingValueLabel?missingValueLabel:fmt(p.value,p.partial,p.estimated,p.empty)):t('charts.empty')}</dd></div>})}</dl>
    {!visible.length&&<small>{t('charts.oneLine')}</small>}
    <div className={styles.helpRow}><small>{t('charts.notZero')}</small><InfoBadgePopover variant="question" label={title}>{series.some(s=>s.values.some(p=>p.partial))&&t('charts.partialNote')}{' '}{t('charts.lineGaps')}</InfoBadgePopover></div>
    <Table periodColumn title={title} headers={[t('charts.period'),...series.map(s=>t('charts.labelUnit',{label:s.label,unit:s.displayUnit??t(s.unit==='ккал'?'starter.kcal':'starter.grams')}))]} rows={dates.map((date,i)=>[date,...series.map(s=>{const p=s.values[i];return p?(!valid(p.value)&&missingValueLabel?missingValueLabel:fmt(p.value,p.partial,p.estimated,p.empty)):t('charts.empty')})])}/>
  </section>
}
