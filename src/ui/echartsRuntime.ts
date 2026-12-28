/** The renderer is loaded only when the analytics chart mounts; Vite serves
 * this local chunk and the verified service worker caches it with the shell. */
import {init,use as registerECharts} from 'echarts/core'
import {LineChart,BarChart,PieChart,HeatmapChart} from 'echarts/charts'
import {GridComponent,TooltipComponent,CalendarComponent,VisualMapComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'
registerECharts([LineChart,BarChart,PieChart,HeatmapChart,GridComponent,TooltipComponent,CalendarComponent,VisualMapComponent,SVGRenderer])
export {init}
