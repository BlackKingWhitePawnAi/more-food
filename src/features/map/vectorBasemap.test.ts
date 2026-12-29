import {describe,expect,it} from 'vitest'
import Feature from 'ol/Feature'
import {shortbreadStyle,validateVectorTemplate,OSM_ATTRIBUTION} from './vectorBasemap'
const visual=(layer:string,properties:Record<string,unknown>={})=>new Feature({layer,...properties})
describe('local OSM Shortbread style',()=>{
 it('omits every country and unknown boundary, including disputed and maritime, while drawing confirmed regional lines',()=>{
  for(const properties of [{admin_level:2},{admin_level:'2',disputed:true},{admin_level:2,maritime:true},{admin_level:2,maritime:true,disputed:true},{}])
   expect(shortbreadStyle(visual('boundaries',properties),100)).toBeUndefined()
  expect(shortbreadStyle(visual('boundaries',{admin_level:4}),100)).toBeDefined()
  expect(shortbreadStyle(visual('streets',{kind:'primary'}),100)).toHaveLength(2)
  expect(shortbreadStyle(visual('water_polygons',{kind:'lake'}),100)).toBeDefined()
  expect(shortbreadStyle(visual('buildings'),1)).toBeDefined()
  expect(shortbreadStyle(visual('place_labels',{name:'Город тест',name_ru:'Город'}),50)).toBeDefined()
  expect(OSM_ATTRIBUTION).toContain('OpenStreetMap contributors')
 })
 it('only permits the audited vector tile endpoint with a versioned path; no raster or arbitrary host',()=>{
  const good='https://vector.openstreetmap.org/shortbread_v1/{z}/{x}/{y}.mvt'
  expect(validateVectorTemplate({template:good})).toBe(good)
  for(const template of ['https://tile.openstreetmap.org/{z}/{x}/{y}.png',good+'?tracking=1',good.replace('https:','http:'),good.replace('vector.openstreetmap.org','other.example'),good.replace('{z}','1')])
   expect(validateVectorTemplate({template})).toBeUndefined()
 })
})
