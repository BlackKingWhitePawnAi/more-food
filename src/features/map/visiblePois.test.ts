import {expect,it} from 'vitest'
import Feature from 'ol/Feature'
import Point from 'ol/geom/Point'
import LineString from 'ol/geom/LineString'
import {fromLonLat} from 'ol/proj'
import {collectVisiblePois,poiKey,sameTilePoint,TILE_POI_SOURCE} from './visiblePois'
const center=fromLonLat([60.6,56.835]),x=center[0]!,y=center[1]!,extent=[x-100,y-100,x+100,y+100]
const poi=(name:string,x:number,y:number,tags:Record<string,unknown>={amenity:'cafe'})=>new Feature({geometry:new Point([x,y]),layer:'pois',name,...tags})
it('reuses only named food POI points inside actual visible rect, no manufactured OSM ids or metadata',()=>{
 const first=poi('Кафе',x,y,{amenity:'cafe',name_ru:'Кафе Ёж',cuisine:'coffee'});first.setId(123)
 const duplicate=first.clone(),another=poi('Кафе',x+8,y,{amenity:'cafe',name_ru:'Кафе Ёж'}),shop=poi('Магазин',x+10,y,{shop:'supermarket'})
 const rows=collectVisiblePois([first,duplicate,another,shop,poi('Нет имени',x,y,{shop:'clothes'}),poi('',x,y),poi('За краем',x+101,y),poi('Под панелью',x,y+98),new Feature({geometry:new LineString([[x,y],[x+1,y+1]]),layer:'pois',name:'Линия',amenity:'cafe'}),poi('Другая карта',x,y,{layer:'addresses',amenity:'cafe'})],extent,(_a,b)=>b<y+80).rows
 expect(rows).toHaveLength(3)
 expect(rows[0]).toMatchObject({source:'other',sourceUrl:TILE_POI_SOURCE,name:'Кафе Ёж',kind:'cafe',approximate:true,metadata:{nameRu:'Кафе Ёж',cuisine:'coffee',altNames:['Кафе']}})
 expect(rows[0]).not.toHaveProperty('sourceId')
 expect(rows[0]).not.toHaveProperty('fetchedAt')
 expect(rows[0]).not.toHaveProperty('address')
 expect(poiKey(rows[0]!)).toMatch(/^tile:/)
 expect(sameTilePoint(rows[0]!,rows[1]!)).toBe(false)
})
it('limits transient visible snapshot, preserves distinct same-brand locations',()=>{
 const features=Array.from({length:300},(_,i)=>poi('Один бренд',x-90+i*.5,y,{shop:'convenience'}))
 const snapshot=collectVisiblePois(features,extent)
 expect(snapshot.rows).toHaveLength(240);expect(snapshot.truncated).toBe(true);expect(new Set(snapshot.rows.map(v=>v.key)).size).toBe(240)
})
