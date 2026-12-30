import {useLocale} from '../i18n/react'
import {chartTypography} from '../design/render-tokens'
import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import type {EChartsCoreOption,EChartsType} from 'echarts/core'
import {useTheme} from '../features/settings/ThemeProvider'

/** Local SVG renderer exclusively; no export, CDN, or external resources.
 * Native controls and data tables remain available even if the chart fails.
 * Keep the renderer alive across option and click-handler updates: recreating
 * it on every render visibly flashes the plot during date selection. */
export function LocalChart({options,height=240,onSelect}:{options:EChartsCoreOption;height?:number;onSelect?:(index:number)=>void}){
  const {t}=useLocale()
  const {resolved}=useTheme()
  const host=useRef<HTMLDivElement>(null),instance=useRef<EChartsType|undefined>(undefined)
  const current=useRef({options,height,onSelect})
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading')
  useLayoutEffect(()=>{
    const previous=current.current
    current.current={options,height,onSelect}
    const chart=instance.current,element=host.current
    if(!chart||!element)return
    try{
      if(previous.height!==height)chart.resize({width:Math.max(1,element.clientWidth),height})
      if(previous.options!==options)chart.setOption({animation:false,...options},{replaceMerge:['series']})
    }catch{chart.dispose();instance.current=undefined;queueMicrotask(()=>{if(host.current===element&&!instance.current)setStatus('error')})}
  },[options,height,onSelect])
  useEffect(()=>{
    const element=host.current
    if(!element)return
    let disposed=false,chart:EChartsType|undefined,resize:ResizeObserver|undefined
    void import('./echartsRuntime').then(({init})=>{
      if(disposed)return
      chart=init(element,resolved==='dark'?'dark':undefined,{renderer:'svg',width:Math.max(1,element.clientWidth),height:current.current.height})
      instance.current=chart
      const textStyle=()=>({fontFamily:getComputedStyle(element).fontFamily,fontSize:Math.max(chartTypography.minimumSize,Math.round(parseFloat(getComputedStyle(document.documentElement).fontSize)*chartTypography.rootRatio))})
      chart.setOption({animation:false,backgroundColor:'transparent',textStyle:textStyle(),...current.current.options})
      resize=new ResizeObserver(()=>{if(!disposed&&instance.current===chart&&element.clientWidth>0){chart?.resize({width:element.clientWidth,height:current.current.height});chart?.setOption({textStyle:textStyle()})}})
      resize.observe(element)
      chart.on('click',event=>{if(typeof event.dataIndex==='number')current.current.onSelect?.(event.dataIndex)})
      setStatus('ready')
    }).catch(()=>{
      if(!disposed){resize?.disconnect();if(instance.current===chart)instance.current=undefined;chart?.dispose();chart=undefined;setStatus('error')}
    })
    return ()=>{disposed=true;resize?.disconnect();if(instance.current===chart)instance.current=undefined;if(chart&&!chart.isDisposed())chart.dispose()}
  },[resolved])
  return <div style={{minWidth:0}}>
    {status==='loading'&&<small role="status">{t('chart.preparing')}</small>}
    {status==='error'&&<p role="status">{t('chart.unavailable')}</p>}
    <div ref={host} data-local-chart aria-hidden="true" style={{width:'100%',minWidth:0,height:status==='error'?0:height,overflow:'hidden'}}/>
  </div>
}
