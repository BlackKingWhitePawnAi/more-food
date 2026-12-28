import { describe, expect, it } from 'vitest'
import { parseLabel, parseLabelFrames, validateReviewedLabel, type LabelBlock } from './parser'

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

  it('reads bare net on a compact label alongside all four per-100 g values', () => {
    const text = 'Белки 12,5 г; Жиры 4,2 г; Углеводы 25 г; 188 ккал на 100 г; нетто 500 г'
    const draft = parseLabelFrames([{id: 'compact', kind: 'front', text}])
    expect(draft).toMatchObject({
      basis: 'per100g', name: null, net: {value: 500, unit: 'g'},
      nutrients: {proteinG: 12.5, fatG: 4.2, carbsG: 25, kcal: 188},
      candidates: {net: [{photoId: 'compact', rawText: text}]},
    })
  })

  it('chooses printed kcal and net rather than kJ and gross, including a split label', () => {
    const draft = parseLabel('Брутто 600 г / нетто 500 г', 'На 100 г\n800 кДж / 190 ккал')
    expect(draft).toMatchObject({
      name: null, net: {value: 500, unit: 'g'}, nutrients: {kcal: 190},
      nutritionOptions: [{kJ: 800, kcalDerived: false}],
    })
    expect(parseLabel('Брутто:\n600 г').net).toBeNull()
    expect(parseLabel('Пищевая ценность:\n100 г\nБелки 1 г').net).toBeNull()
    expect(parseLabel('', 'Нетто:\n500 г').net).toEqual({value: 500, unit: 'g'})
  })

  it('offers calculated multipack net only with an explicit label', () => {
    const draft = parseLabel('Наименование: Батончик\nНетто 6 × 25 г')
    expect(draft.net).toEqual({value: 150, unit: 'g'})
    expect(draft.candidates?.net[0]?.derived).toBe(true)
    expect(parseLabel('6 × 25 г').net).toBeNull()
  })

  it('retains uncertain values as raw text without promoting bounds, OCR fragments or mg to exact grams', () => {
    const raw = 'На 100 г\nБелки менее 0,5 г\nЖиры О г\nУглеводы 3 г – 5 г\nМенее 5 ккал / 20 кДж'
    const draft = parseLabel('', raw)
    expect(draft.rawBack).toBe(raw)
    expect(draft.nutrients).toEqual({proteinG: null, fatG: null, carbsG: null, kcal: null})
    expect(draft.nutritionOptions?.[0]).toMatchObject({kJ: 20, kcalDerived: false})
    expect(parseLabel('', 'На 100 г\nБелки 15? г\nЖиры 2 мг\nУглеводы 2,О г').nutrients)
      .toEqual(draft.nutrients)
  })

  it('keeps composition continuations and nested additives and stops before an inline storage section', () => {
    const draft = parseLabel('', 'Состав: молоко (вода, сахар),\nпищевая соль,\nстабилизатор Е440; Условия хранения: при +4 °C\nСрок годности 2 дня')
    expect(draft.composition).toBe('молоко (вода, сахар), пищевая соль, стабилизатор Е440')
  })

  it('keeps per-volume and per-serving columns as complete separate candidates', () => {
    const text = 'Пищевая ценность на 100 мл | на порцию (30 г)\nБелки 10 г | 3 г\nЖиры 4,2 г | 1,3 г\n800 кДж | 240 кДж'
    const draft = parseLabel('Нетто: 500 мл', text)
    expect(draft.basis).toBeNull()
    expect(draft.nutrients).toEqual({proteinG: null, fatG: null, carbsG: null, kcal: null})
    expect(draft.nutritionOptions).toMatchObject([
      {basis: 'per100ml', serving: null, kJ: 800, kcalDerived: true, nutrients: {proteinG: 10, fatG: 4.2, kcal: 191.2}},
      {basis: 'perServing', serving: {value: 30, unit: 'g'}, kJ: 240, kcalDerived: true, nutrients: {proteinG: 3, fatG: 1.3, kcal: 57.36}},
    ])
    const portion = draft.nutritionOptions?.[1]
    expect(portion && validateReviewedLabel({...draft, ...portion, name: 'Пример'}).nutrition)
      .toMatchObject({basis: 'per100g', proteinG: 10})
  })

  it('requires a precise serving size even when portion macros can be read', () => {
    const draft = parseLabel('Наименование: Пример\nНетто 500 г', 'На порцию\nРазмер порции: 30 г – 40 г\n100 ккал')
    expect(draft.serving).toBeNull()
    expect(validateReviewedLabel.bind(null, draft)).toThrow('порции')
  })

  it('reads compact B/F/C abbreviations with a known nutritional context', () => {
    const draft = parseLabel('', 'В 100 г\nБ/Ж/У: 12/4,2/25 г')
    expect(draft.nutrients).toEqual({proteinG: 12, fatG: 4.2, carbsG: 25, kcal: null})
    expect(parseLabel('', 'Б/Ж/У: 12/4,2/25 г').nutrients.proteinG).toBeNull()
  })

  it('uses coordinates to reassemble unordered table cells and leaves a missing column empty', () => {
    const word = (id: string, text: string, left: number, top: number, width: number): LabelBlock => ({
      id, text, polygon: [
        {x: left, y: top}, {x: left + width, y: top},
        {x: left + width, y: top + 14}, {x: left, y: top + 14},
      ],
    })
    const blocks = [
      word('column2', 'На порцию (30 г)', 210, 10, 95),
      word('fat2', '0 г', 238, 50, 26),
      word('protein1', '12 г', 121, 30, 27),
      word('fatLabel', 'Жиры', 10, 50, 40),
      word('proteinLabel', 'Белки', 10, 30, 55),
      word('column1', 'На 100 г', 102, 10, 62),
      word('fat1', '4 г', 121, 50, 22),
    ]
    const draft = parseLabelFrames([{id: 'table', kind: 'nutrition', blocks, text: blocks.map(block => block.text).join('\n')}])
    expect(draft.nutritionOptions).toMatchObject([
      {photoId: 'table', basis: 'per100g', nutrients: {proteinG: 12, fatG: 4}},
      {photoId: 'table', basis: 'perServing', nutrients: {proteinG: null, fatG: 0}},
    ])
    expect(draft.nutritionOptions?.[0]?.blockIds).toContain('protein1')
    expect(draft.nutritionOptions?.[1]?.blockIds).not.toContain('protein1')
  })

  it('does not combine same-basis data from different photos or preparation states', () => {
    const draft = parseLabelFrames([
      {id: 'a', kind: 'front', text: 'Наименование: Каша\nНетто 100 г\nПищевая ценность в сухом виде\nНа 100 г\nБелки 12 г'},
      {id: 'b', kind: 'nutrition', text: 'Пищевая ценность в готовом виде\nНа 100 г\nЖиры 2 г'},
    ])
    expect(draft.basis).toBeNull()
    expect(draft.nutritionOptions).toMatchObject([
      {photoId: 'a', basis: 'per100g', preparation: 'dry', nutrients: {proteinG: 12, fatG: null}},
      {photoId: 'b', basis: 'per100g', preparation: 'prepared', nutrients: {proteinG: null, fatG: 2}},
    ])
  })
})
