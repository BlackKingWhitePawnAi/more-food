import {useEffect,useRef,useState} from 'react'
import type {EChartsCoreOption,EChartsType} from 'echarts/core'

/** Local SVG renderer exclusively; no export, CDN, or external resources.
 * Native controls and data tables remain available even if the chart fails. */
export function LocalChart({options,height=240,onSelect}:{options:EChartsCoreOption;height?:number;onSelect?:(index:number)=>void}){
  const host=useRef<HTMLDivElement>(null)
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading')
  useEffect(()=>{
    const element=host.current
    if(!element)return
    let disposed=false,chart:EChartsType|undefined,resize:ResizeObserver|undefined
    void import('./echartsRuntime').then(({init})=>{
      if(disposed)return
      chart=init(element,undefined,{renderer:'svg',width:Math.max(1,element.clientWidth),height})
      const textStyle=()=>({fontFamily:getComputedStyle(element).fontFamily,fontSize:Math.max(12,Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize)*.75))})
      chart.setOption({animation:false,textStyle:textStyle(),...options})
      resize=new ResizeObserver(()=>{if(!disposed&&element.clientWidth>0){chart?.resize({width:element.clientWidth,height});chart?.setOption({textStyle:textStyle()})}})
      resize.observe(element)
      if(onSelect)chart.on('click',event=>{if(typeof event.dataIndex==='number')onSelect(event.dataIndex)})
      setStatus('ready')
    }).catch(()=>{
      if(!disposed){resize?.disconnect();chart?.dispose();chart=undefined;setStatus('error')}
    })
    return ()=>{disposed=true;resize?.disconnect();chart?.dispose()}
  },[options,height,onSelect])
  return <div style={{minWidth:0}}>
    {status==='loading'&&<small role="status">Подготовка графика…</small>}
    {status==='error'&&<p role="status">График недоступен. Значения можно посмотреть в таблице.</p>}
    <div ref={host} data-local-chart aria-hidden="true" style={{width:'100%',minWidth:0,height:status==='error'?0:height,overflow:'hidden'}}/>
  </div>
}
