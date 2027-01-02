import {describe,expect,it} from 'vitest'
import {canonicalLocale,defaultLocalePreference,localeDirection,parseLocalePreference,readLocalePreference,resolveLocale,saveLocalePreference,localeStorageKey} from './locale'
import {createTranslator,dictionaries,formatCivilDate,formatNumber} from './translate'
import type {MessageValue} from './types'

describe('locale preference and deterministic fallback',()=>{
 it('resolves BCP47 variants and supported system order without geographic inference',()=>{
  expect(resolveLocale(defaultLocalePreference,['ru-RU','en-US'])).toBe('ru')
  expect(resolveLocale(defaultLocalePreference,['en-GB','ru'])).toBe('en')
  expect(resolveLocale(defaultLocalePreference,['fr-FR','invalid_language','ru-Cyrl-RU'])).toBe('ru')
  expect(resolveLocale(defaultLocalePreference,['fr-FR','de-DE'])).toBe('en')
  expect(resolveLocale(defaultLocalePreference,[])).toBe('en')
  expect(canonicalLocale('RU-ru')).toBe('ru-RU')
  expect(canonicalLocale('ru_RU')).toBeUndefined()
 })
 it('manual selection has priority and unavailable manual locale falls back to English',()=>{
  expect(resolveLocale({version:1,mode:'manual',locale:'ru'},['en-US'])).toBe('ru')
  expect(resolveLocale({version:1,mode:'manual',locale:'de'},['ru-RU'])).toBe('en')
  expect(parseLocalePreference({version:1,mode:'manual',locale:'EN-gb'})).toEqual({version:1,mode:'manual',locale:'en'})
  for(const value of [null,[],{version:2,mode:'system'},{version:1,mode:'system',locale:'ru'},{version:1,mode:'manual',locale:'bad_locale'},{version:1,mode:'manual',locale:'en',cache:'ignored'}])expect(parseLocalePreference(value)).toBeUndefined()
 })
 it('uses one separate storage key and fails safely when unavailable or malformed',()=>{
  const data=new Map<string,string>()
  const storage={getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>void data.set(key,value)}
  const pref={version:1 as const,mode:'manual' as const,locale:'ru'}
  expect(saveLocalePreference(pref,storage)).toBe(true)
  expect([...data.keys()]).toEqual([localeStorageKey])
  expect(readLocalePreference(storage)).toEqual(pref)
  data.set(localeStorageKey,'not-json');expect(readLocalePreference(storage)).toEqual(defaultLocalePreference)
  const blocked={getItem:()=>{throw new Error('denied')},setItem:()=>{throw new Error('denied')}}
  expect(saveLocalePreference(pref,blocked)).toBe(false);expect(readLocalePreference(blocked)).toEqual(defaultLocalePreference)
 })
 it('uses script direction, not country; built-in languages are LTR',()=>{
  expect(localeDirection('en-US')).toBe('ltr');expect(localeDirection('ru-RU')).toBe('ltr')
  expect(localeDirection('ar-EG')).toBe('rtl');expect(localeDirection('fa')).toBe('rtl');expect(localeDirection('az-Latn')).toBe('ltr');expect(localeDirection('az-Arab')).toBe('rtl')
 })
})
describe('bundled message contracts',()=>{
 const parameters=(text:string)=>[...new Set([...text.matchAll(/\{([A-Za-z][A-Za-z0-9]*)\}/g)].map(match=>match[1]))].sort()
 const values=(entry:MessageValue)=>typeof entry==='string'?[entry]:Object.entries(entry).filter(([key])=>key!=='kind').map(([,value])=>value as string)
 it('has exact parity, no empty forms, matching placeholders, and all locale plural categories',()=>{
  const {en,ru}=dictionaries
  expect(Object.keys(ru).sort()).toEqual(Object.keys(en).sort())
  for(const key of Object.keys(en) as (keyof typeof en)[]){
   const source:MessageValue=en[key],target:MessageValue=ru[key]
   expect(typeof target===typeof source,key).toBe(true)
   const expected=parameters(values(source)[0]!)
   for(const entry of [source,target])for(const form of values(entry)){
    expect(form.trim().length,key).toBeGreaterThan(0)
    expect(parameters(form),key).toEqual(expected)
   }
   for(const [locale,entry] of [['en',source],['ru',target]] as const)if(typeof entry!=='string'){
    for(const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories)expect(entry[category],key).toBeTruthy()
   }
  }
 })
 it('plural categories, parameter substitution and locale-aware numeric values',()=>{
  const en=createTranslator('en'),ru=createTranslator('ru')
  expect(en('diagnostics.lastCount',{count:1})).toBe('Last export: 1 event.')
  expect(en('diagnostics.lastCount',{count:2})).toBe('Last export: 2 events.')
  for(const [count,end] of [[1,'событие.'],[2,'события.'],[5,'событий.'],[11,'событий.'],[21,'событие.'],[1.5,'события.']] as const)
   expect(ru('diagnostics.lastCount',{count})).toMatch(new RegExp(end+'$'))
  expect(en('settings.version',{version:'0.8.0'})).toBe('Version 0.8.0')
  expect(ru('settings.version',{version:'0.8.0'})).toBe('Версия 0.8.0')
  expect(en('language.resolved',{language:'<original>'})).toBe('Current language: <original>')
  const compileOnly=()=>{
   // @ts-expect-error required version parameter
   en('settings.version')
   // @ts-expect-error unknown source key
   en('fake.key')
   // @ts-expect-error plural count must be numeric
   en('diagnostics.lastCount',{count:'2'})
  }
  expect(compileOnly).toBeTypeOf('function')
 })
 it('Intl formatting never shifts an ISO civil date or mutates original numbers',()=>{
  expect(formatCivilDate('en','2026-12-30',{year:'numeric',month:'long',day:'numeric'})).toBe('December 30, 2026')
  expect(formatCivilDate('ru','2026-12-30',{year:'numeric',month:'long',day:'numeric'})).toContain('30 декабря 2026')
  expect(()=>formatCivilDate('en','2026-02-30')).toThrow()
  expect(formatNumber('en',1234.5)).toBe('1,234.5')
  expect(formatNumber('ru',1234.5)).toBe('1 234,5')
 })
})

describe('common copy semantics',()=>{
 it('shares invariant labels and units but preserves contextual actions and grammatical forms',()=>{
  const ru=createTranslator('ru'),en=createTranslator('en')
  expect([ru('common.date'),ru('common.quantity'),ru('common.unit.g'),ru('common.unit.pcs'),ru('common.nutrient.proteinG')]).toEqual(['Дата','Количество','г','шт.','Белки'])
  expect([en('common.date'),en('common.quantity'),en('common.unit.g'),en('common.unit.pcs'),en('common.nutrient.proteinG')]).toEqual(['Date','Quantity','g','pcs','Protein'])
  expect(ru('common.cancel')).toBe('Отмена')
  expect(ru('shopping.operation.reversal')).toBe('Отмена')
  expect(en('shopping.operation.reversal')).not.toBe(en('common.cancel'))
  expect(ru('directMeal.dateField')).toBe('дату')
  expect(ru('analytics.periodReport')).toBe('Итоги')
  expect(en('report.periodTitle')).toBe('Summary')
  expect(ru('report.saveImage')).toBe('Скачать')
  expect(en('report.saveImage')).toBe('Download')
  expect([ru('vision.candidates'),ru('vision.popupTitle')]).toEqual(['Что это за блюдо','На что похоже блюдо'])
  expect([en('vision.candidates'),en('vision.popupTitle')]).toEqual(['What is this dish?','What does this dish look like?'])
  expect([ru('common.createProduct'),en('common.createProduct')]).toEqual(['Добавить товар','Add product'])
 })
})
