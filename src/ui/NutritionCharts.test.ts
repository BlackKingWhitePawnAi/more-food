import {describe,expect,it} from 'vitest'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {DistributionChart,HeatmapChart,TrendChart} from './NutritionCharts'

describe('nutrition chart accessible representations',()=>{
  it('keeps zero, unknown, estimate and partial values distinct in the data table',()=>{
    const text=renderToStaticMarkup(createElement(TrendChart,{title:"Калории",unit:"ккал",points:[
      {label:'01.01',planned:0,actual:null},
      {label:'02.01',planned:150,actual:120,actualPartial:true,actualEstimated:true},
    ]}))
    expect(text).toContain('<table>')
    expect(text).toContain('<td>0</td>')
    expect(text).toContain('<td>Неизвестно</td>')
    expect(text).toContain('≈ 120 · часть')
    expect(text).toContain('aria-hidden="true"')
    expect(text).toContain('<select')
  })
  it('does not present unknown or zero-only values as a donut share',()=>{
    const empty=renderToStaticMarkup(createElement(DistributionChart,{title:"Энергия",unit:"ккал",donut:true,items:[{label:'Белок',value:null},{label:'Жир',value:0}]} ))
    expect(empty).not.toContain('conic-gradient')
    expect(empty).toContain('Неизвестно')
    const total=renderToStaticMarkup(createElement(DistributionChart,{title:"Энергия",unit:"ккал",donut:true,items:[{label:'Белок',value:100},{label:'Жир',value:100,estimated:true}]}))
    expect(total).toContain('data-local-chart')
    expect(total).toContain('≈ 50%')
  })
  it('includes local date labels and explicit unknown days in the calendar table',()=>{
    const text=renderToStaticMarkup(createElement(HeatmapChart,{title:"Дни",days:[{date:'2026-12-27',value:null,empty:true},{date:'2026-12-28',value:0}]}))
    expect(text).toContain('27.12.2026')
    expect(text).toContain('28.12.2026')
    expect(text).toContain('<td>Нет записей</td>')
    expect(text).toContain('<td>0</td>')
  })
})
