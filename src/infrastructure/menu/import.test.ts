import {createTranslator} from '../../i18n/translate'
import {renderMessage} from '../../i18n/message'
import {describe,it,expect} from 'vitest'
import {menuDraft,parseMenuJson,parseMenuPages,MenuImportFailure,menuPrompt,MENU_PROMPT,parserMenuWarning} from './import'
import type {Ingredient} from '../../domain/catalogue/types'
const ingredient=(id:string,name:string,aliases:string[]=[]):Ingredient=>({id,name,nameNormalized:name,aliases,baseUnit:'g',source:'manual'})
const entries=['Боул','Каша','Салат','Рагу','Суп','Паста','Омлет','Пирог','Бургер','Ролл','Кекс','Сырники','Пельмени','Блины','Рис','Картофель','Курица','Рыба','Стейк','Котлета','Морс','Чай','Кофе','Капучино','Латте','Сок','Вода','Смузи','Десерт','Пудинг']
describe('menu import boundary',()=>{
 it('30 labeled synthetic positions across pages, exact distinct portions and prices',()=>{
  const lines=entries.map((title,i)=>title+' — '+(100+i)+(i>=20&&i<=27?' мл':' г')+' — '+(200+i)+' ₽')
  const data=parseMenuPages(['ГОРЯЧЕЕ\n'+lines.slice(0,20).join('\n'),'Напитки\n'+lines.slice(20).join('\n')])
  expect(data.items).toHaveLength(30)
  for(const [i,row] of data.items.entries()){expect(row.title).toBe(entries[i]);expect(row.portion).toEqual({amount:100+i,unit:i>=20&&i<=27?'ml':'g'});expect(row.price).toBe(200+i);expect(row.page).toBe(i<20?1:2)}
 })
 it('ambiguous range stays raw, explicit ingredient names unknown quantities',()=>{
  const data=parseMenuPages(['Боул 300 г 390 ₽\nКурица, рис, масло\nПицца 300/150 г 350 ₽\nтелефон 123456789'])
  expect(data.items).toHaveLength(1);expect(data.items[0]?.ingredients.every(i=>i.amount===null)).toBe(true);expect(data.unparsedLines).toHaveLength(2)
 })
 it('printed macro lines never become phantom dishes, basis required',()=>{
  const data=parseMenuPages(['Боул 300 г 390 ₽\nКБЖУ на порцию 469 ккал Б 35 г Ж 19 г У 36 г\nЧай 250 мл 120 ₽\nБелки 5 г'])
  expect(data.items).toHaveLength(2);expect(data.items[0]?.nutrition).toEqual({basis:'perServing',source:'printed',kcal:469,proteinG:35,fatG:19,carbsG:36});expect(data.items[1]?.nutrition).toBeNull()
 })
 it('conflicting bases remain unknown for the dish, negatives never become positive',()=>{
  const data=parseMenuPages(['Суп 300 г 200 ₽\nКБЖУ на порцию 100 ккал\nКБЖУ на 100 г\nБелки 5 г\nКБЖУ на порцию 100 ккал\nЧай 250 мл 100 ₽\nКБЖУ на порцию -10 ккал Б 4 г\nКБЖУ на порцию 0 ккал'])
  expect(data.items[0]?.nutrition).toBeNull()
  expect(data.items[0]?.warnings).toContain('Несколько баз КБЖУ — проверьте вручную.')
  expect(data.items[1]?.nutrition).toEqual({basis:'perServing',source:'printed',kcal:0,proteinG:null,fatG:null,carbsG:null})
  expect(data.unparsedLines).toContain('КБЖУ на порцию -10 ккал Б 4 г')
 })
 it('strict unknown keys and incompatible amount, correct null/zero distinction',()=>{
  const data=parseMenuPages(['Чай 250 мл 100 ₽'])
  expect(parseMenuJson('\uFEFF```json\n'+JSON.stringify(data)+'\n```')).toEqual(data)
  expect(()=>parseMenuJson(JSON.stringify({...data,unexpected:1}))).toThrow()
  const invalid=structuredClone(data);invalid.items[0]!.ingredients=[{name:'молоко',amount:50,unit:null,source:'printed',amountSource:'unknown'}]
  expect(()=>parseMenuJson(JSON.stringify(invalid))).toThrow()
 })
 it('exact alias only, no weight matching, negation not automatically bound',()=>{
  const source=parseMenuPages(['Боул 300 г 390 ₽\nКурицей, гречневая мука, без сахара'])
  const draft=menuDraft(source.items[0]!,'v','RUB',[ingredient('chicken','курица'),ingredient('buckwheat','гречневая крупа'),ingredient('sugar','сахар')])
  expect(draft.items[0]?.ingredientId).toBe('chicken')
  expect(draft.items[1]?.ingredientId).toBeUndefined();expect(draft.items[2]?.ingredientId).toBeUndefined()
  expect(draft.items.every(i=>i.amount===null)).toBe(true);expect(draft.compositionReviewed).toBe(false)
 })
})

it('localizes generated menu prompt and warnings without changing the parsed source or canonical warning',()=>{
 const english=createTranslator('en'),russian=createTranslator('ru')
 const data=parseMenuPages(['Боул 300 г 390 ₽'])
 const warning=data.items[0]!.warnings[0]!
 expect(warning).toBe('Проверьте извлечённую строку и выход.')
 expect(renderMessage(english,parserMenuWarning(warning)!)).toBe('Check the extracted row and yield.')
 expect(parserMenuWarning('Пользовательское предупреждение')).toBeUndefined()
 expect(JSON.stringify(data)).toContain('Боул')
 expect(menuPrompt(russian)).toBe(MENU_PROMPT)
 expect(menuPrompt(english)).toContain('EXTRACT_ONLY')
 expect(menuPrompt(english)).toContain('{amount,unit:g/ml/pcs}')
 try{parseMenuJson('{private-token');throw new Error('expected failure')}catch(error){
  expect(error).toBeInstanceOf(MenuImportFailure)
  expect(renderMessage(english,(error as MenuImportFailure).description)).toBe('Invalid JSON.')
 }
})
