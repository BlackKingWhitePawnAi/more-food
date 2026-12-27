import { describe, expect, it } from 'vitest'
import { parseLabel, validateReviewedLabel } from './parser'

describe('food-package label parser', () => {
  it('extracts front/back name brand net not gross and exact per100g values', () => {
    const front = 'Бренд: Тест\nНаименование: Гречневая крупа\nМасса брутто 510 г\nМасса нетто: 500 г'
    const back = 'Состав: гречневая крупа\nядрица\nПищевая ценность на 100 г\nЭнергетическая ценность 1464 кДж / 350 ккал\nБелки: 12,5 г\nЖиры: 0 г\nУглеводы: 68,4 г\nСрок хранения: 12 месяцев'
    const draft = parseLabel(front, back)
    expect(draft).toMatchObject({
      rawFront:front,rawBack:back,name:'Гречневая крупа',brand:'Тест',net:{value:500,unit:'g'},
      composition:'гречневая крупа ядрица',basis:'per100g',nutrients:{kcal:350,proteinG:12.5,fatG:0,carbsG:68.4},
    })
    expect(validateReviewedLabel(draft).nutrition?.basis).toBe('per100g')
  })
  it('never promotes gross weight or nutrition header to package net', () => {
    const draft = parseLabel('Наименование: Чай\nМасса брутто 100 г','Пищевая ценность на 100 г\nБелки: 0 г')
    expect(draft.net).toBeNull()
    expect(()=>validateReviewedLabel(draft)).toThrow('нетто')
  })
  it('recognizes liter/kg, uses per100ml basis, preserves missing fields', () => {
    const draft = parseLabel('Наименование: Кефир\nОбъём: 0,5 л','Пищевая ценность на 100 мл\n60 ккал\nБелки 3 г')
    expect(draft.net).toEqual({ value:500,unit:'ml' })
    expect(validateReviewedLabel(draft).nutrition).toEqual({basis:'per100ml',kcal:60,proteinG:3,fatG:null,carbsG:null})
    expect(parseLabel('Масса нетто 1,25 кг').net).toEqual({value:1250,unit:'g'})
  })
  it('rejects ambiguous nutrition basis and missing portion size', () => {
    const ambiguous = parseLabel('Наименование: Напиток\nОбъем нетто 500 мл','На 100 г\nНа 100 мл\nБелки 2 г')
    expect(ambiguous.basis).toBeNull()
    expect(ambiguous.nutrients).toEqual({kcal:null,proteinG:null,fatG:null,carbsG:null})
    expect(()=>validateReviewedLabel({...ambiguous,nutrients:{...ambiguous.nutrients,proteinG:2}})).toThrow('базу')
    const serving = parseLabel('Наименование: Каша\nМасса нетто: 200 г','Пищевая ценность на порцию\n80 ккал\nБелки: 4 г')
    expect(serving.basis).toBe('perServing')
    expect(()=>validateReviewedLabel(serving)).toThrow('порции')
  })
  it('scales serving to per100 with explicitly supplied mass only', () => {
    const draft = parseLabel('Наименование: Каша\nМасса нетто 200 г','На порцию\nРазмер порции: 50 г\n80 ккал\nБелки: 4 г\nЖиры: 1 г')
    expect(draft.serving).toEqual({value:50,unit:'g'})
    expect(validateReviewedLabel(draft).nutrition).toEqual({basis:'per100g',kcal:160,proteinG:8,fatG:2,carbsG:null})
  })
  it('supports ordered simple table header and decimal commas without assuming a missing field', () => {
    const draft = parseLabel('Масса нетто 600 г','На 100 г\nЖиры Белки Углеводы\n1,2 12.5 68,3\n1477 кДж')
    expect(draft.nutrients).toEqual({kcal:353.01,proteinG:12.5,fatG:1.2,carbsG:68.3})
    expect(draft.issues.some(issue=>issue.includes('кДж'))).toBeTruthy()
  })
  it('ambiguous net or conflicting nutrients remain unknown and flagged', () => {
    const draft = parseLabel('Наименование: X\nМасса нетто 500 г\nМасса нетто 800 г','На 100 г\nБелки 12 г\nБелки 14 г')
    expect(draft.net).toBeNull()
    expect(draft.nutrients.proteinG).toBeNull()
    expect(draft.issues.some(issue=>issue.includes('Противоречивые'))).toBeTruthy()
  })
  it('standalone front-face amount requires review, not nutrition basis', () => {
    const draft = parseLabel('Гречка\n100 г','Белки 12 г')
    expect(draft.net).toEqual({value:100,unit:'g'})
    expect(draft.basis).toBeNull()
    expect(draft.issues.some(issue=>issue.includes('лицевой'))).toBeTruthy()
  })
  it('anomalous values are warned, never silently clamped', () => {
    const draft = parseLabel('Наименование: X\nМасса нетто 500 г','На 100 г\n1200 ккал\nБелки 60 г\nЖиры 60 г')
    const result = validateReviewedLabel(draft)
    expect(result.nutrition?.kcal).toBe(1200)
    expect(result.warnings).toHaveLength(2)
    expect(()=>validateReviewedLabel({...draft,nutrients:{...draft.nutrients,kcal:-1}})).toThrow('неотрицательные')
    expect(()=>validateReviewedLabel({...draft,net:{value:NaN,unit:'g'}})).toThrow('нетто')
  })
  it('keeps letter O OCR ambiguity unknown and flags missing recognized macro', () => {
    const draft = parseLabel('Наименование: Тест\nМасса нетто 500 г','На 100 г\nЖиры: О г')
    expect(draft.nutrients.fatG).toBeNull()
    expect(draft.issues.some(issue => issue.includes('жиры'))).toBeTruthy()
    expect(validateReviewedLabel({...draft,nutrients:{...draft.nutrients,fatG:0}}).nutrition?.fatG).toBe(0)
  })
  it('does not silently convert negative quantities or energy into positive values', () => {
    const draft = parseLabel('Наименование: Ошибка\nМасса нетто -500 г','На 100 г\nЭнергия - 12 ккал')
    expect(draft.net).toBeNull()
    expect(draft.nutrients.kcal).toBeNull()
    expect(draft.issues.some(issue=>issue.includes('Отрицательное нетто'))).toBeTruthy()
    expect(draft.issues.some(issue=>issue.includes('Отрицательная энергетическая'))).toBeTruthy()
  })
  it('reads grouped thousands as a single number and avoids eating the trailing digits', () => {
    const draft = parseLabel('Наименование: Тест\nМасса нетто 1 500 г','На 100 г\n1 464 кДж')
    expect(draft.net?.value).toBe(1500)
    expect(draft.nutrients.kcal).toBeCloseTo(1464/4.184,2)
  })
  it('composition stops before storage and barcode lines in Russian', () => {
    const draft = parseLabel('Состав: молоко\nХранить при +4°C\nШтрихкод: 12345678')
    expect(draft.composition).toBe('молоко')
  })
  it('rejects unknown runtime nutrition basis instead of assigning it', () => {
    const draft = parseLabel('Наименование: Тест\nМасса нетто 500 г','На 100 г\nБелки 10 г')
    expect(()=>validateReviewedLabel({...draft,basis:'bogus' as never})).toThrow('базу')
  })
  it('does not coerce negative serving size or percent/multiple macros into grams', () => {
    const draft = parseLabel('Наименование: Тест\nМасса нетто 500 г','На порцию\nРазмер порции -50 г\n80 ккал\nБелки 10 г 5 г\nЖиры 10%')
    expect(draft.serving).toBeNull()
    expect(draft.nutrients.proteinG).toBeNull()
    expect(draft.nutrients.fatG).toBeNull()
    expect(()=>validateReviewedLabel(draft)).toThrow('порции')
    expect(parseLabel('','На 100 г\nБелки 10 г 20%').nutrients.proteinG).toBe(10)
  })
  it('manually corrected empty OCR with no nutrition can be confirmed', () => {
    const initial = parseLabel('')
    const result = validateReviewedLabel({...initial,name:'Мой продукт',net:{value:250,unit:'g'}})
    expect(result.nutrition).toBeUndefined()
    expect(result.name).toBe('Мой продукт')
  })
  it('composition stops before nutrition basis and serving size headings in both languages', () => {
    expect(parseLabel('Ingredients: water, oats\nServing size: 250 ml\nPer serving\nEnergy: 100 kcal').composition).toBe('water, oats')
    expect(parseLabel('Состав: вода\nНа 100 г\nБелки 10 г').composition).toBe('вода')
    expect(parseLabel('Состав: овёс\nРазмер порции: 50 г\nНа порцию').composition).toBe('овёс')
  })
})
