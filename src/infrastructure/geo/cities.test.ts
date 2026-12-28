import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {expect,it} from 'vitest'
import {parseCities,searchCities} from './cities'
it('checks the shipped GeoNames city index and searches Cyrillic and English without network',()=>{
 const bytes=readFileSync('public/data/map-cities-v1.json')
 expect(createHash('sha256').update(bytes).digest('hex')).toBe('c380d7cc0caa2e9d0c8311c771881579d2dd764bb651d29fcc7d3657a9b2bedf')
 const rows=parseCities(JSON.parse(bytes.toString('utf8')))
 expect(rows).toHaveLength(34318)
 for(const q of ['Екатеринбург','Yekaterinburg'])expect(searchCities(rows,q)[0]).toMatchObject({name:'Yekaterinburg',country:'RU'})
 expect(searchCities(rows,'a')).toEqual([])
})
