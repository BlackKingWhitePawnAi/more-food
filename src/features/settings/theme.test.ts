import {describe,expect,it} from 'vitest'
import {clockMinutes,defaultTheme,millisecondsToNextMinute,parseTheme,resolveTheme,type ThemePreference} from './theme'
const at=(h:number,m=0)=>new Date(2026,11,28,h,m)
describe('scheduled local appearance',()=>{
 it('crosses midnight, dark from start inclusive to end exclusive',()=>{
  expect(resolveTheme(defaultTheme,at(19,59))).toBe('light')
  expect(resolveTheme(defaultTheme,at(20))).toBe('dark')
  expect(resolveTheme(defaultTheme,at(0))).toBe('dark')
  expect(resolveTheme(defaultTheme,at(6,59))).toBe('dark')
  expect(resolveTheme(defaultTheme,at(7))).toBe('light')
 })
 it('handles daytime schedule and manual override',()=>{
  const daytime:ThemePreference={...defaultTheme,start:'08:00',end:'16:30'}
  expect(resolveTheme(daytime,at(8))).toBe('dark')
  expect(resolveTheme(daytime,at(16,30))).toBe('light')
  expect(resolveTheme({...daytime,mode:'light'},at(9))).toBe('light')
  expect(resolveTheme({...daytime,mode:'dark'},at(19))).toBe('dark')
 })
 it('rejects malformed or equal clocks without inventing an all-day schedule',()=>{
  for(const value of ['24:00','08:60','8:00',null,''])expect(clockMinutes(value)).toBeNull()
  expect(clockMinutes('00:00')).toBe(0)
  expect(parseTheme(null)).toEqual(defaultTheme)
  expect(parseTheme({...defaultTheme,start:'invalid'})).toEqual(defaultTheme)
  expect(parseTheme({...defaultTheme,start:'07:00'})).toEqual(defaultTheme)
  expect(parseTheme({...defaultTheme,mode:'dark'})).toEqual({...defaultTheme,mode:'dark'})
  expect(millisecondsToNextMinute(new Date(2026,11,28,19,59,59,250))).toBe(750)
 })
})
