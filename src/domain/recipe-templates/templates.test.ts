import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {describe,it,expect} from 'vitest'
import {parseStarterCatalog,STARTER_DATA_BYTES,STARTER_DATA_SHA256,starterRecipeOrigin} from './index'
const bytes=readFileSync(new URL('../../../public/data/unitools-recipes-v2.json',import.meta.url))
const original=JSON.parse(bytes.toString('utf8'))
describe('pinned starter recipe data',()=>{
  it('checks exact digest, schema, cardinality, original units and unknown rather than zero',()=>{
    expect(bytes.byteLength).toBe(STARTER_DATA_BYTES)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(STARTER_DATA_SHA256)
    const data=parseStarterCatalog(original)
    expect(data.recipes).toHaveLength(501);expect(data.countries).toHaveLength(127)
    expect(data.recipes.filter(r=>r.ingredients.some(i=>i.quantity===null))).toHaveLength(379)
    expect(data.recipes.flatMap(r=>r.ingredients).filter(i=>i.quantity===null).every(i=>i.unit==='toTaste')).toBe(true)
    expect(data.recipes.some(r=>r.steps.some(s=>s.minutes===null))).toBe(true)
    expect(data.recipes.every(r=>!Object.hasOwn(r,'photo'))).toBe(true)
    const carbonara=data.recipes.find(r=>r.slug==='spaghetti-carbonara')!
    expect(starterRecipeOrigin(carbonara)).toMatchObject({sourceId:'unitools:spaghetti-carbonara',originNutrition:{kcal:690,proteinG:32,fatG:34,carbsG:62,estimated:true}})
  })
  it('rejects tampering and unexpected fields',()=>{
    const mutations:Array<(value:typeof original)=>void>=[
      (v:typeof original)=>{v.recipes[0].photo={url:'https://invalid.example'}},
      v=>{v.recipes[1].slug=v.recipes[0].slug},
      v=>{v.recipes[0].ingredients[0].unit='unknown'},
      v=>{v.recipes[0].ingredients[6].quantity=0},
      v=>{v.recipes[0].nutritionPerServing.calories=-1},
      v=>{v.source.license='MIT'},
    ]
    for(const mutate of mutations){const value=structuredClone(original);mutate(value);expect(()=>parseStarterCatalog(value)).toThrow()}
  })
})
