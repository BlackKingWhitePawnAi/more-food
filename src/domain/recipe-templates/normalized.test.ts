import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {parseStarterCatalog} from '.'
import {NORMALIZED_STARTER_BYTES,NORMALIZED_STARTER_SHA256,parseNormalizedStarterCatalog} from './normalized'
const source=parseStarterCatalog(JSON.parse(readFileSync('public/data/unitools-recipes-v2.json','utf8')))
const file=readFileSync('public/data/starter-normalized-v1.json')
const normalized=()=>JSON.parse(file.toString('utf8'))
describe('checked-in normalized starter catalogue',()=>{
 it('pins bytes, parses all 501 recipes and accounts for every original ingredient row',()=>{
   expect(file.length).toBe(NORMALIZED_STARTER_BYTES)
   expect(createHash('sha256').update(file).digest('hex')).toBe(NORMALIZED_STARTER_SHA256)
   const data=parseNormalizedStarterCatalog(normalized(),source)
   expect(data.recipes.size).toBe(501)
   expect(data.coverage).toEqual({count:619,estimatedMass:1187,estimatedVolume:451,instructionOnly:478,metric:2669})
   for(const template of source.recipes){
     const recipe=data.recipes.get(template.slug)!
     expect(recipe.rows).toHaveLength(template.ingredients.length)
     expect(recipe.rows.some(r=>r.kind!=='note')).toBe(true)
     for(const r of recipe.rows){
       if(r.kind==='note')expect(template.ingredients[r.row]!.quantity===null||template.ingredients[r.row]!.unit==='pinch').toBe(true)
       else {
         expect(['g','ml','pcs']).toContain(data.ingredients.get(r.ingredientId)!.unit)
         expect(r.milli).toBeGreaterThan(0)
         if(r.kind==='estimatedMass')expect(r.weight?.portionId).toMatch(/^\d+$/)
       }
     }
   }
 })
 it('rejects changed source, missing rows, bogus units, forged metric amount, unsafe ingredient reference and fake note',()=>{
   for(const mutate of [
      (v:ReturnType<typeof normalized>)=>{v.sourceSha256='bad'},
      (v:ReturnType<typeof normalized>)=>{v.recipes[0].rows.pop()},
      (v:ReturnType<typeof normalized>)=>{v.ingredients[0].unit='tsp'},
      (v:ReturnType<typeof normalized>)=>{v.recipes[0].rows[0].milli++},
      (v:ReturnType<typeof normalized>)=>{v.recipes[0].rows[0].ingredientId='seed:other'},
      (v:ReturnType<typeof normalized>)=>{v.recipes[0].rows[0]={row:0,kind:'note'}},
   ]){
     const data=normalized();mutate(data)
     expect(()=>parseNormalizedStarterCatalog(data,source)).toThrow(/Некорректная/)
   }
 })
})
