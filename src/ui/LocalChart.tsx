import {useEffect,useRef} from 'react'
import {init,use as registerECharts,type EChartsCoreOption} from 'echarts/core'
import {LineChart,BarChart,PieChart,HeatmapChart} from 'echarts/charts'
import {GridComponent,TooltipComponent,CalendarComponent,VisualMapComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'

registerECharts([LineChart,BarChart,PieChart,HeatmapChart,GridComponent,TooltipComponent,CalendarComponent,VisualMapComponent,SVGRenderer])
/** Local SVG renderer exclusively; no export, CDN, or external resources.
 * Native controls and data tables provide the accessible representation. */
export function LocalChart({options,height=240,onSelect}:{options:EChartsCoreOption;height?:number;onSelect?:(index:number)=>void}){
  const host=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const element=host.current
    if(!element)return
    const chart=init(element,undefined,{renderer:'svg',width:Math.max(1,element.clientWidth),height})
    chart.setOption({animation:false,...options})
    const resize=new ResizeObserver(()=>{if(element.clientWidth>0)chart.resize({width:element.clientWidth,height})})
    resize.observe(element)
    if(onSelect)chart.on('click',event=>{if(typeof event.dataIndex==='number')onSelect(event.dataIndex)})
    return ()=>{resize.disconnect();chart.dispose()}
  },[options,height,onSelect])
  return <div ref={host} data-local-chart aria-hidden="true" style={{width:'100%',minWidth:0,height,overflow:'hidden'}}/>
}
