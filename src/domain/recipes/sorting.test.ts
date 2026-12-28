import {expect,it} from 'vitest'
import {sortedRecipes,type RecipeSortData} from './sorting'
it('sorts complete per-serving values independently; unknown/partial last in both directions; source unchanged',()=>{
 const rows:RecipeSortData[]=[
  {title:'Яблоко',perServing:{kcal:0,proteinG:9,fatG:7,carbsG:2}},
  {title:'Абрикос',perServing:{kcal:90,proteinG:1,fatG:2,carbsG:15}},
  {title:'Вода',perServing:{kcal:{known:1,knownItems:1,missingItems:1,status:'partial',estimated:false}}},
  {title:'Блюдо',perServing:{kcal:{known:10,knownItems:1,missingItems:0,status:'complete',estimated:true}}},
 ]
 const sort=(key:Parameters<typeof sortedRecipes>[1])=>sortedRecipes(rows,key,x=>x).map(x=>x.title)
 expect(sort('title:asc')).toEqual(['Абрикос','Блюдо','Вода','Яблоко'])
 expect(sort('title:desc')).toEqual(['Яблоко','Вода','Блюдо','Абрикос'])
 expect(sort('kcal:asc')).toEqual(['Яблоко','Блюдо','Абрикос','Вода'])
 expect(sort('kcal:desc')).toEqual(['Абрикос','Блюдо','Яблоко','Вода'])
 expect(sort('proteinG:desc')).toEqual(['Яблоко','Абрикос','Вода','Блюдо'])
 expect(sort('fatG:asc')).toEqual(['Абрикос','Яблоко','Вода','Блюдо'])
 expect(sort('carbsG:desc')).toEqual(['Абрикос','Яблоко','Вода','Блюдо'])
 expect(sort('source')).toEqual(rows.map(x=>x.title))
 expect(rows[0]?.title).toBe('Яблоко')
})
