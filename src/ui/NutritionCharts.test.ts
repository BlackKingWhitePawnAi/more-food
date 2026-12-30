import {formatChartNumber} from './chartNumber'
import {describe,expect,it} from 'vitest'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {DistributionChart,HeatmapChart,TrendChart,MultiTrendChart} from './NutritionCharts'

describe('nutrition chart accessible representations',()=>{
  it('formats decimal noise, zero and unknown without changing the numeric data',()=>{
    expect(formatChartNumber(313.84999999999997)).toBe('313,85')
    expect(formatChartNumber(313.84999999999997,'en')).toBe('313.85')
    expect(formatChartNumber(null,'en')).toBe('—')
    expect(formatChartNumber(0)).toBe('0')
    expect(formatChartNumber(null)).toBe('—')
    expect(formatChartNumber(NaN)).toBe('—')
    expect(formatChartNumber('0')).toBe('—')
  })
  it('keeps zero, unknown, estimate and partial values distinct in the data table',()=>{
    const text=renderToStaticMarkup(createElement(TrendChart,{title:"Калории",unit:"ккал",points:[
      {label:'01.01',planned:0,actual:null},
      {label:'02.01',planned:150,actual:120,actualPartial:true,actualEstimated:true},
    ]}))
    expect(text).toContain('<table data-period="true">')
    expect(text).toContain('<td>0</td>')
    expect(text).toContain('<td>Неизвестно</td>')
    expect(text).toContain('≈ 120 · часть')
    expect(text).toContain('aria-hidden="true"')
    expect(text).toContain('<select')
  })
  it('does not present unknown or zero-only values as a donut share',()=>{
    const empty=renderToStaticMarkup(createElement(DistributionChart,{title:"Энергия",unit:"ккал",donut:true,items:[{label:'Белок',value:null},{label:'Жир',value:0}]} ))
    expect(empty).not.toContain('data-local-chart')
    expect(empty).toContain('Неизвестно')
    const total=renderToStaticMarkup(createElement(DistributionChart,{title:"Энергия",unit:"ккал",donut:true,items:[{label:'Белок',value:100},{label:'Жир',value:100,estimated:true}]}))
    expect(total).toContain('data-local-chart')
    expect(total).toContain('≈ 50%')
  })
  it('exposes four independently checked series with explicit units and unmodified table values',()=>{
    const text=renderToStaticMarkup(createElement(MultiTrendChart,{title:'КБЖУ',dates:['01.01','02.01'],series:[
      {id:'kcal',label:'Энергия',unit:'ккал',values:[{value:100},{value:null,empty:true}]},
      {id:'protein',label:'Белки',unit:'г',values:[{value:0},{value:12,partial:true,estimated:true}]},
      {id:'fat',label:'Жиры',unit:'г',values:[{value:null},{value:2}]},
      {id:'carbs',label:'Углеводы',unit:'г',values:[{value:25},{value:4}]},
    ]}))
    expect((text.match(/type="checkbox"/g)??[])).toHaveLength(4)
    expect(text).toContain('Энергия, ккал')
    expect(text).toContain('Белки, г')
    expect(text).toContain('<td>0</td>')
    expect(text).toContain('<td>Неизвестно</td>')
    expect(text).toContain('<td>Нет записей</td>')
    expect(text).toContain('≈ 12 · часть')
  })
  it('includes local date labels and explicit unknown days in the calendar table',()=>{
    const text=renderToStaticMarkup(createElement(HeatmapChart,{title:"Дни",days:[{date:'2026-12-27',value:null,empty:true},{date:'2026-12-28',value:0}]}))
    expect(text).toContain('27.12.26')
    expect(text).toContain('title="27 декабря 2026" data-date="2026-12-27"')
    expect(text).toContain('28.12.26')
    expect(text).toContain('<td>Нет записей</td>')
    expect(text).toContain('<td>0</td>')
  })
})
