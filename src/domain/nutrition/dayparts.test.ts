import {describe,it,expect} from 'vitest'
import {daypart,isActualTime,localCivilTime,groupDayConsumption} from './dayparts'
import type {RecipeForecastMeal,RestaurantForecastMeal} from '../forecast'

const date='2026-12-29',dayBefore='2026-12-28'
const base:RecipeForecastMeal={id:'record',date,cookServings:0,eatServings:1,status:'cooked',recipeId:'recipe',snapshot:{servings:1,items:[]}}
const meal=(id:string,actualTime?:string,extra:Partial<RecipeForecastMeal&{actualDate:string}>={})=>({...base,id,actualDate:date,actualTime,...extra})

describe('civil intake time',()=>{
 it('covers the exact boundaries and no malformed values',()=>{
  expect(['00:00','05:59','06:00','11:59','12:00','17:59','18:00','22:59','23:00','23:59'].map(daypart)).toEqual([
   'night','night','morning','morning','day','day','evening','evening','night','night'])
  for(const invalid of [undefined,null,'','6:00','24:00','00:60','12:34:00','12:34\n',' 12:34',42]){
   expect(isActualTime(invalid)).toBe(false)
   expect(daypart(invalid)).toBe('unknown')
  }
 })
 it('reads the native civil clock without UTC conversion or unknown fallback',()=>{
  expect(localCivilTime(new Date(2026,11,29,6,5))).toBe('06:05')
  expect(localCivilTime(new Date(NaN))).toBeUndefined()
 })
 it('groups only intake of the selected civil date, preserving unknown, plan, cook-only and cancelled rows',()=>{
  const voided:RestaurantForecastMeal&{actualDate:string;actualTime:string}={date,status:'cooked',eatServings:1,snapshot:base.snapshot,recipeId:'restaurant',cookServings:0,id:'voided',actualDate:date,actualTime:'07:00',restaurant:{venueId:'v',creation:{date,revision:'2026-12-29T01:00:00Z',servings:1,actualDate:date},voidedAt:'2026-12-29T02:00:00Z'}}
  const rows=[meal('late','23:10'),meal('early','05:59'),meal('day','12:00'),meal('morning-two','11:59'),meal('night-zero','00:00'),meal('morning-one','06:00'),meal('evening','22:59'),meal('legacy'),meal('cook','07:00',{cookServings:4,eatServings:0}),meal('planned','14:00',{status:'planned'}),meal('other-date','07:00',{actualDate:dayBefore}),voided]
  const before=structuredClone(rows)
  const grouped=groupDayConsumption(rows,date)
  expect(grouped.groups.map(({part,items})=>[part,items.map(m=>m.id)])).toEqual([
   ['morning',['morning-one','morning-two']],['day',['day']],['evening',['evening']],['night',['late','night-zero','early']],['unknown',['legacy']]])
  expect(grouped.other.map(m=>m.id)).toEqual(['cook','planned','other-date','voided'])
  expect(rows).toEqual(before)
  expect(groupDayConsumption([meal('morning','06:00')],date).groups.map(g=>g.part)).toEqual(['morning'])
 })
})
