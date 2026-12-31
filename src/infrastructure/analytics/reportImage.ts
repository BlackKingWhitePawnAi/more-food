import logoAsset from '../../../public/favicon.svg?raw'
import {reportRender as r} from '../../design/render-tokens'
import {NUTRIENT_KEYS} from '../../domain/nutrition'
import {countWord,reportAverage,reportDateLabel,reportNumber,reportPeriodLabel,reportTitle,type PeriodSummary,type ReportBlocks,type ReportDay} from '../../domain/analytics/periodSummary'
const c=r.light,t=r.typography,w=r.weight
const weekdays=['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
const nutritionLabels=['Калории','Белки','Жиры','Углеводы']
const escapeXml=(text:string)=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
function text(x:number,y:number,value:string,size:number=t.body,fill:string=c.ink,weight:number=w.regular,anchor='start',maxWidth?:number){
 const fit=maxWidth!==undefined&&value.length*size*.62>maxWidth?' textLength="'+maxWidth+'" lengthAdjust="spacingAndGlyphs"':''
 return '<text x="'+x+'" y="'+y+'" fill="'+fill+'" font-size="'+size+'" font-weight="'+weight+'" text-anchor="'+anchor+'"'+fit+'>'+escapeXml(value)+'</text>'
}
const rect=(x:number,y:number,width:number,height:number,fill:string,rx:number=r.radius,stroke?:string)=>'<rect x="'+x+'" y="'+y+'" width="'+width+'" height="'+height+'" rx="'+rx+'" fill="'+fill+'"'+(stroke?' stroke="'+stroke+'" stroke-width="'+r.stroke+'"':'')+'/>'
const line=(x1:number,y1:number,x2:number,y2:number,stroke:string=c.border)=>'<path d="M'+x1+' '+y1+'L'+x2+' '+y2+'" stroke="'+stroke+'" fill="none" stroke-width="'+r.stroke+'"/>'
const width=r.viewWidth-r.inset*2,left=r.inset+r.panelInset,right=r.viewWidth-left
const panel=(y:number,height:number,fill:string=c.flat)=>'<g filter="url(#glass-shadow)">'+rect(r.inset,y,width,height,'url(#glass)',r.radius,c.glassHighlight)+'</g>'+rect(r.inset+r.stroke,y+r.stroke,width-2*r.stroke,height-2*r.stroke,fill===c.flat?'url(#glass-reflection)':'url(#glass-tint)',r.radius)
const symbol=(day:ReportDay)=>day.status==='complete'?'✓':day.status==='partial'?'◐':day.status==='empty'?'—':'·'
const stateColor=(day:ReportDay)=>day.status==='complete'?c.container:day.status==='partial'?c.unknown:day.status==='empty'?c.empty:c.surface
const stateInk=(day:ReportDay)=>day.status==='partial'?c.secondary:day.status==='future'||day.status==='empty'?c.muted:c.ink

function coverage(report:PeriodSummary,y:number){
 const cx=right-r.ringRadius-4,cy=y+64,arc=2*Math.PI*r.ringRadius
 return panel(y,128,c.empty)+text(left,y+30,'Дневник питания',t.heading,c.ink,w.heading)+
 text(left,y+67,report.recordedDays+' из '+report.elapsedDays,t.metric,c.ink,w.strong)+text(left,y+88,'дней с записями',t.label,c.muted)+
 text(left,y+112,'Полные КБЖУ: '+report.completeDays+' '+countWord(report.completeDays,['день','дня','дней']),t.label,c.muted)+
 '<circle cx="'+cx+'" cy="'+cy+'" r="'+r.ringRadius+'" fill="none" stroke="'+c.border+'" stroke-width="'+r.ringStroke+'"/>'+
 (report.recordedDays?'<circle cx="'+cx+'" cy="'+cy+'" r="'+r.ringRadius+'" fill="none" stroke="'+c.primary+'" stroke-width="'+r.ringStroke+'" stroke-dasharray="'+arc*report.recordedDays/Math.max(1,report.elapsedDays)+' '+arc+'" transform="rotate(-90 '+cx+' '+cy+')"/>':'')+
 text(cx,cy+5,Math.round(report.recordedDays/Math.max(1,report.elapsedDays)*100)+'%',t.body,c.ink,w.heading,'middle')+
 text(cx,y+118,'Покрытие',t.small,c.muted,w.regular,'middle')
}
function averages(report:PeriodSummary,y:number){
 const cellW=(right-left-r.smallGap)/2,cellH=65
 return panel(y,216)+text(left,y+28,'В среднем за день',t.heading,c.ink,w.heading)+
 text(left,y+48,'По дням с полными данными показателя',t.label,c.muted)+
 NUTRIENT_KEYS.map((key,i)=>{
  const x=left+(i%2)*(cellW+r.smallGap),top=y+62+Math.floor(i/2)*(cellH+r.smallGap)
  const n=report.averages[key].completeDays
  return rect(x,top,cellW,cellH,'url(#glass-tint)',r.cellRadius,c.glassHighlight)+text(x+10,top+17,nutritionLabels[i]!,t.small,c.muted)+
   text(x+10,top+43,reportAverage(report,key),t.metric,c.ink,w.strong,'start',cellW-20)+
   text(x+10,top+59,n+' '+countWord(n,['день','дня','дней']),t.small,c.muted)
 }).join('')
}
function calendar(report:PeriodSummary,y:number){
 const cellW=(right-left-6*r.smallGap)/7,cellH=24,top=y+57
 return panel(y,264)+text(left,y+28,'Календарь записей',t.heading,c.ink,w.heading)+
 weekdays.map((label,i)=>text(left+i*(cellW+r.smallGap)+cellW/2,y+49,label,t.small,c.muted,w.heading,'middle')).join('')+
 report.days.map((day,i)=>{
  const pos=report.days[0]!.weekday-1+i,x=left+(pos%7)*(cellW+r.smallGap),dy=top+Math.floor(pos/7)*(cellH+3)
  return rect(x,dy,cellW,cellH,stateColor(day),r.cellRadius,day.status==='empty'||day.status==='future'?c.border:undefined)+
   text(x+cellW/2,dy+16,Number(day.date.slice(-2))+' '+symbol(day),t.small,stateInk(day),w.heading,'middle')
 }).join('')+
 [['✓ Полные',left],['◐ Частичные',left+132],['— Нет записей',left+274],['· Ещё не наступили',left]].map(([label,x],i)=>text(Number(x),y+(i===3?250:231),String(label),t.small,c.muted)).join('')
}
function scaleFor(max:number){
 if(max<=0)return 1
 const exponent=Math.floor(Math.log10(max)),magnitude=10**exponent
 const rounded=Math.ceil(max/magnitude)*magnitude
 return Number.isFinite(rounded)?rounded:max
}
function weekly(report:PeriodSummary,y:number){
 const x=left+52,plotW=right-x,slot=plotW/7,top=y+54,base=y+176,plotH=base-top
 const numeric=report.days.flatMap(day=>day.kcal&&day.kcal.status!=='unknown'?[day.kcal.known]:[])
 const max=scaleFor(Math.max(0,...numeric))
 return panel(y,264)+text(left,y+28,'Калории по дням',t.heading,c.ink,w.heading)+text(right,y+28,'ккал',t.label,c.muted,w.regular,'end')+
 (numeric.length?[0,.5,1].map(n=>line(x,base-plotH*n,right,base-plotH*n)+text(x-5,base-plotH*n+4,reportNumber(max*n),t.chart,c.muted,w.regular,'end',48)).join(''):text((x+right)/2,top+plotH/2,'Нет числовых данных',t.body,c.muted,w.regular,'middle'))+
 report.days.map(day=>{
  const cx=x+slot*(day.weekday-.5),barW=slot*.55,known=day.kcal&&day.kcal.status!=='unknown'?day.kcal:null
  let bar:string
  if(known){
   const h=plotH*(known.known/max),paint=known.status==='partial'?'url(#hatch)':c.primary
   bar=h>0?rect(cx-barW/2,base-h,barW,h,paint,r.cellRadius):'<circle cx="'+cx+'" cy="'+base+'" r="3.5" fill="'+paint+'" stroke="'+(known.status==='partial'?c.secondary:c.primary)+'"/>'
   const value=(known.estimated?'≈':'')+(known.status==='partial'?'≥':'')+reportNumber(known.known)
   bar+=text(cx,Math.max(top-5,base-h-5),value,t.chart,c.ink,w.heading,'middle',slot-4)
  } else {
   // A categorical marker, never an invented bar at numeric zero.
   const mark=day.status==='future'?'·':day.status==='empty'?'—':'?'
   bar=text(cx,base+14,mark,t.body,c.muted,w.heading,'middle')
  }
  return bar+text(cx,base+34,weekdays[day.weekday-1]!,t.small,c.muted,w.heading,'middle')
 }).join('')+
 text(left,y+226,'■ Полные ккал   ▨ ≥ Известный минимум   ≈ Оценка',t.small,c.ink,w.regular,'start',width-r.panelInset*2)+
 text(left,y+247,'? Неизвестно   — Нет записей   · Ещё не наступили',t.small,c.muted,w.regular,'start',width-r.panelInset*2)
}
function longRange(report:PeriodSummary,y:number){
 const counts=[report.completeDays,report.recordedDays-report.completeDays,report.elapsedDays-report.recordedDays,report.days.length-report.elapsedDays]
 const fills=[c.container,c.unknown,c.empty,c.surface],names=['Полные КБЖУ','Частичные данные','Нет записей','Ещё не наступили']
 const total=report.days.length,chartWidth=right-left
 let x=left
 const bars=counts.map((count,i)=>{const segment=chartWidth*count/total;const piece=segment?rect(x,y+54,segment,32,fills[i]!,0,c.border):'';x+=segment;return piece}).join('')
 return panel(y,264)+text(left,y+28,'Дни за выбранный период',t.heading,c.ink,w.heading)+bars+
 counts.map((count,i)=>rect(left,y+105+i*35,18,18,fills[i]!,r.cellRadius,c.border)+text(left+28,y+119+i*35,names[i]!,t.body,c.ink)+text(right,y+119+i*35,reportNumber(count),t.body,c.ink,w.heading,'end')).join('')
}
function actions(report:PeriodSummary,y:number){
 const mid=r.viewWidth/2
 return panel(y,100,c.empty)+text(left,y+27,'Действия за период',t.heading,c.ink,w.heading)+
 text(left,y+63,reportNumber(report.cookingCount),t.metric,c.primary,w.strong)+
 text(left,y+84,countWord(report.cookingCount,['приготовление','приготовления','приготовлений']),t.label,c.muted)+line(mid,y+44,mid,y+86)+
 text(mid+r.panelInset,y+63,reportNumber(report.consumptionCount),t.metric,c.primary,w.strong)+
 text(mid+r.panelInset,y+84,countWord(report.consumptionCount,['запись','записи','записей'])+' об употреблении',t.label,c.muted,w.regular,'start',right-mid-r.panelInset)
}

/** Self-contained, locally generated SVG using the exact existing brand asset.
 * No DOM serialization, external fonts/images or user-provided strings. */
export function createReportSvg(report:PeriodSummary,blocks:ReportBlocks){
 const logo=logoAsset.trim().replace('<svg ','<svg x="'+r.inset+'" y="'+r.inset+'" width="'+r.logo+'" height="'+r.logo+'" ')
 const title=reportTitle(report.kind),period=reportPeriodLabel(report)
 let y=174
 const panels=[coverage(report,y)]; y+=128+r.gap
 if(blocks.nutrition){panels.push(averages(report,y));y+=216+r.gap}
 // Calendar shows diary coverage even when nutrition is excluded. Week's numeric
 // chart is explicitly part of optional nutrition, and cannot leak those values.
 if(report.kind!=='week'||blocks.nutrition){panels.push(report.kind==='month'?calendar(report,y):report.kind==='week'?weekly(report,y):longRange(report,y));y+=264+r.gap}
 if(blocks.actions)panels.push(actions(report,y))
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+r.width+'" height="'+r.height+'" viewBox="0 0 '+r.viewWidth+' '+r.viewHeight+'" font-family="'+r.fontFamily+'">'+
 '<title>'+escapeXml(title+' · '+period)+'</title>'+
 '<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="'+c.unknown+'"/><path d="M0 6L6 0" stroke="'+c.secondary+'" stroke-width="'+r.stroke+'"/></pattern><linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop stop-color="'+c.glassHighlight+'" stop-opacity=".94"/><stop offset=".48" stop-color="'+c.glassHighlight+'" stop-opacity=".72"/><stop offset="1" stop-color="'+c.glassGreen+'" stop-opacity=".43"/></linearGradient><linearGradient id="glass-reflection" x1="0" y1="0" x2="0" y2="1"><stop stop-color="'+c.glassHighlight+'" stop-opacity=".65"/><stop offset=".18" stop-color="'+c.glassHighlight+'" stop-opacity=".12"/><stop offset="1" stop-color="'+c.glassHighlight+'" stop-opacity="0"/></linearGradient><linearGradient id="glass-tint" x1="0" y1="0" x2="1" y2="1"><stop stop-color="'+c.glassHighlight+'" stop-opacity=".7"/><stop offset="1" stop-color="'+c.glassGold+'" stop-opacity=".12"/></linearGradient><radialGradient id="glow"><stop stop-color="'+c.glassGold+'" stop-opacity=".6"/><stop offset="1" stop-color="'+c.glassGold+'" stop-opacity="0"/></radialGradient><radialGradient id="green-glow"><stop stop-color="'+c.glassGreen+'" stop-opacity=".8"/><stop offset="1" stop-color="'+c.glassGreen+'" stop-opacity="0"/></radialGradient><filter id="glass-shadow" x="-.1" y="-.2" width="1.2" height="1.4"><feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="'+c.glassShadow+'" flood-opacity=".16"/></filter></defs>'+
 rect(0,0,r.viewWidth,r.viewHeight,c.beige,0)+'<ellipse cx="440" cy="180" rx="240" ry="260" fill="url(#glow)"/><ellipse cx="70" cy="660" rx="300" ry="400" fill="url(#green-glow)"/>'+logo+
 text(r.inset+r.logo+r.smallGap*2,r.inset+r.logo*.69,'More Food',t.brand,c.ink,w.strong)+
 text(r.inset,119,title,t.hero,c.ink,w.strong,'start',width)+text(r.inset,146,period,t.label,c.muted,w.regular,'start',width)+
 (report.through!==report.end?text(r.inset,166,'Период ещё продолжается · до '+reportDateLabel(report.end),t.small,c.muted,w.regular,'start',width):'')+
 panels.join('')+text(r.viewWidth-r.inset,936,'More Food',t.label,c.muted,w.heading,'end')+'</svg>'
}
export const reportSvgUrl=(svg:string)=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)

/** Synchronous encoding during the click preserves Web Share user activation.
 * The already loaded preview is the single immutable source for both exports. */
export function reportPngFile(image:HTMLImageElement,filename:string):File{
 if(!image.complete||image.naturalWidth!==r.width||image.naturalHeight!==r.height)throw new Error('Preview not ready')
 const canvas=document.createElement('canvas');canvas.width=r.width;canvas.height=r.height
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas unavailable')
 ctx.drawImage(image,0,0,r.width,r.height)
 const url=canvas.toDataURL('image/png')
 if(!url.startsWith('data:image/png;base64,'))throw new Error('PNG unavailable')
 const bytes=Uint8Array.from(atob(url.slice('data:image/png;base64,'.length)),char=>char.charCodeAt(0))
 return new File([bytes],filename,{type:'image/png'})
}
export function downloadReport(file:File):()=>void{
 const url=URL.createObjectURL(file),anchor=document.createElement('a')
 let released=false
 const release=()=>{if(!released){released=true;URL.revokeObjectURL(url)}}
 try{
  anchor.href=url;anchor.download=file.name;document.body.append(anchor);anchor.click()
 }catch(error){release();throw error}finally{anchor.remove()}
 // Delay revocation until navigation/download has consumed the URL; caller
 // also releases it when the preview is closed or replaced.
 const timer=window.setTimeout(release,1000)
 return ()=>{window.clearTimeout(timer);release()}
}
export async function shareReport(file:File):Promise<'shared'|'cancelled'|'unsupported'>{
 const data={files:[file]}
 if(typeof navigator.share!=='function'||typeof navigator.canShare!=='function'||!navigator.canShare(data))return 'unsupported'
 try{await navigator.share(data);return 'shared'}catch(error){
  if(error instanceof DOMException&&error.name==='AbortError')return 'cancelled'
  throw error
 }
}
