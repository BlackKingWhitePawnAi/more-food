import { describe, expect, it } from 'vitest'
import { CORPUS_CATALOG, RECIPE_CORPUS, PROMPT_COMPARISON_SOURCE } from './corpus.fixture'
import { parseRecipeText, reviewImportedDraft, type ImportedRecipeReview } from './index'

describe('manually labeled 30-recipe import corpus', () => {
  for (const fixture of RECIPE_CORPUS) {
    it(fixture.id, () => {
      const actual = parseRecipeText(fixture.text, CORPUS_CATALOG)
      expect(actual.requiresReview).toBe(true)
      expect(actual.title).toBe(fixture.title)
      expect(actual.servings).toBe(fixture.servings)
      expect(actual.rawText).toBe(fixture.text)
      expect(actual.items).toHaveLength(fixture.items.length)
      for (const [index, expected] of fixture.items.entries()) {
        const row = actual.items[index]!
        expect(row.name, `row ${index}: ${row.rawText}`).toBe(expected.name)
        if (expected.amount === null) expect(row.amount).toBeNull()
        else expect(row.amount).toBeCloseTo(expected.amount, 10)
        expect(row.unit).toBe(expected.unit)
        expect(row.matchStatus).toBe(expected.match)
        expect([...row.candidateIds].sort()).toEqual([...expected.candidates].sort())
        if (expected.brand !== undefined) expect(row.brand).toBe(expected.brand)
        if (expected.productId !== undefined) expect(row.productId).toBe(expected.productId)
        if (expected.packageSize !== undefined) expect(row.packageSize?.amount).toBe(expected.packageSize)
        if (expected.range !== undefined) expect([row.range?.min, row.range?.max]).toEqual(expected.range)
        if (expected.qualifier !== undefined) expect(row.qualifier).toBe(expected.qualifier)
        for (const code of expected.issues ?? []) expect(row.issues.map(issue => issue.code)).toContain(code)
        // Source spans retain original characters, including bullets, CRLF and unicode.
        expect(fixture.text.slice(row.span.start, row.span.end)).toBe(row.rawText)
        expect(row.span.line).toBe(fixture.text.slice(0, row.span.start).split(/\r\n|\n|\r/).length)
        // No unresolved ambiguous candidate can silently select a single ingredient.
        if (expected.match === 'ambiguous' || expected.match === 'unmatched') {
          expect(row.ingredientId).toBeUndefined()
          expect(row.issues.some(issue => issue.blocking)).toBe(true)
        }
      }
      if (fixture.instructions !== undefined) expect(actual.instructions).toBe(fixture.instructions)
      if (fixture.notes !== undefined) expect(actual.notes).toBe(fixture.notes)
      for (const code of fixture.issues ?? []) expect(actual.issues.map(issue => issue.code)).toContain(code)
    })
  }
})

describe('explicit review boundary', () => {
  it('refuses to resolve any unconfirmed line; excludes optional ingredient explicitly', () => {
    const input = parseRecipeText('Рецепт: Гарнир\n2 порции\nГречка — 100 г\nСоль — по вкусу', CORPUS_CATALOG)
    const review: ImportedRecipeReview = {
      recipeId: 'recipe', title: 'Гарнир', servings: 2,
      rows: [{ rowId: input.items[0]!.id, confirmed: true, ingredientId: 'buckwheat', amount: 100, unit: 'g' }],
    }
    expect(reviewImportedDraft(input, review, CORPUS_CATALOG)).toMatchObject({ ok: false })
    expect(reviewImportedDraft(input, {
      ...review,
      rows: [...review.rows, { rowId: input.items[1]!.id, confirmed: true, excluded: true, reason: 'по вкусу, не планировать' }],
    }, CORPUS_CATALOG)).toMatchObject({
      ok: true, value: { title: 'Гарнир', servings: 2, instructions: 'Не участвует в расчёте закупок:\n- Соль — по вкусу (причина: по вкусу, не планировать)', items: [{ ingredientId: 'buckwheat', normalizedQty: { milli: 100_000, unit: 'g' }, rawText: 'Гречка — 100 г' }] },
    })
  })

  it('requires corrected units or confirmed density instead of implicit ml-to-g', () => {
    const parsed = parseRecipeText('Каша (2 порции)\nГречка — 100 мл', CORPUS_CATALOG)
    const review: ImportedRecipeReview = {
      recipeId: 'recipe', title: 'Каша', servings: 2,
      rows: [{ rowId: parsed.items[0]!.id, confirmed: true, ingredientId: 'buckwheat', amount: 100, unit: 'ml' }],
    }
    expect(reviewImportedDraft(parsed, review, CORPUS_CATALOG)).toMatchObject({ ok: false, error: { code: 'MISSING_CONVERSION' } })
    const suppliedDensity = {
      ...CORPUS_CATALOG,
      ingredients: CORPUS_CATALOG.ingredients.map(ingredient => ingredient.id === 'buckwheat' ? { ...ingredient, densityGPerMl: 0.8 } : ingredient),
    }
    expect(reviewImportedDraft(parsed, review, suppliedDensity)).toMatchObject({
      ok: true, value: { items: [{ normalizedQty: { milli: 80_000, unit: 'g' } }] },
    })
  })

  it('pins a user-confirmed package size, and blocks correction of stated size until explicitly approved', () => {
    const parsed = parseRecipeText('Каша (2 порции)\nГречка Макфа — 1/2 пачки (900 г)', CORPUS_CATALOG)
    const row = { rowId: parsed.items[0]!.id, confirmed: true as const, ingredientId: 'buckwheat', productId: 'buckwheat800', amount: '1/2', unit: 'package' as const }
    const review = { recipeId: 'recipe', title: 'Каша', servings: 2, rows: [row] }
    expect(reviewImportedDraft(parsed, review, CORPUS_CATALOG)).toMatchObject({ ok: false, error: { code: 'INVALID_PACKAGE' } })
    const accepted = reviewImportedDraft(parsed, {
      ...review, rows: [{ ...row, confirmPackageSizeCorrection: true }],
    }, CORPUS_CATALOG)
    expect(accepted.ok && Object.hasOwn(accepted.value, 'category')).toBe(false)
    expect(accepted).toMatchObject({
      ok: true, value: { items: [{ normalizedQty: { milli: 400_000, unit: 'g' }, packageBasis: { productId: 'buckwheat800', quantity: { milli: 800_000, unit: 'g' } } }] },
    })
  })

  it('rejects duplicate row decisions and a mismatched catalog product', () => {
    const parsed = parseRecipeText('Каша (2 порции)\nГречка — 100 г', CORPUS_CATALOG)
    const row = { rowId: parsed.items[0]!.id, confirmed: true as const, ingredientId: 'buckwheat', amount: 100, unit: 'g' as const }
    const review = { recipeId: 'recipe', title: 'Каша', servings: 2, rows: [row, row] }
    expect(reviewImportedDraft(parsed, review, CORPUS_CATALOG)).toMatchObject({ ok: false })
    expect(reviewImportedDraft(parsed, { ...review, rows: [{ ...row, productId: 'milk1000' }] }, CORPUS_CATALOG))
      .toMatchObject({ ok: false })
  })
})

describe('safe empty/malformed input', () => {
  it('reports absent title, servings and ingredients without fabricating a saved recipe', () => {
    expect(parseRecipeText('   ', CORPUS_CATALOG)).toMatchObject({
      title: null, servings: null, items: [], requiresReview: true,
      issues: expect.arrayContaining([expect.objectContaining({ code: 'missing-title' }), expect.objectContaining({ code: 'missing-servings' }), expect.objectContaining({ code: 'missing-items' })]),
    })
  })
})

it('reports observed baseline metrics on the labeled synthetic corpus', () => {
  let total = 0
  let nameCorrect = 0
  let amountCorrect = 0
  let unitCorrect = 0
  let candidateCorrect = 0
  let exactLinked = 0
  let flagged = 0
  let missedExpectedIssues = 0
  for (const fixture of RECIPE_CORPUS) {
    const { items } = parseRecipeText(fixture.text, CORPUS_CATALOG)
    for (const [index, label] of fixture.items.entries()) {
      const row = items[index]!
      total++
      if (row.name === label.name) nameCorrect++
      if (row.amount === null ? label.amount === null : label.amount !== null && Math.abs(row.amount - label.amount) < 1e-10) amountCorrect++
      if (row.unit === label.unit) unitCorrect++
      if (row.matchStatus === label.match && [...row.candidateIds].sort().join('|') === [...label.candidates].sort().join('|')) candidateCorrect++
      if (row.matchStatus === 'exact') exactLinked++
      if (row.issues.some(issue => issue.blocking)) flagged++
      for (const code of label.issues ?? []) {
        if (!row.issues.some(issue => issue.code === code)) missedExpectedIssues++
      }
    }
  }
  console.info('Synthetic corpus baseline:', { recipes: RECIPE_CORPUS.length, total, nameCorrect, amountCorrect, unitCorrect, candidateCorrect, exactLinked, flagged, missedExpectedIssues })
  expect({ nameCorrect, amountCorrect, unitCorrect, candidateCorrect, missedExpectedIssues })
    .toEqual({ nameCorrect: total, amountCorrect: total, unitCorrect: total, candidateCorrect: total, missedExpectedIssues: 0 })
})

it('separates semicolon-delimited rows and retains exact independent source offsets', () => {
  const raw = 'Каша (2 порции)\nИнгредиенты: Гречка — 100 г; 200 мл молока; соль — по вкусу'
  const result = parseRecipeText(raw, CORPUS_CATALOG)
  expect(result.items.map(row => [row.name, row.amount, row.unit]))
    .toEqual([['гречка', 100, 'g'], ['молока', 200, 'ml'], ['соль', null, null]])
  expect(new Set(result.items.map(row => row.id)).size).toBe(3)
  for (const row of result.items) {
    expect(raw.slice(row.span.start, row.span.end)).toBe(row.rawText)
    expect(row.span.line).toBe(2)
  }
})

it('does not silently accept a comma-separated unresolved second item', () => {
  const result = parseRecipeText('Каша (2 порции)\nГречка — 100 г, соль по вкусу', CORPUS_CATALOG)
  expect(result.items).toHaveLength(1)
  expect(result.items[0]?.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'ambiguous-amount', blocking: true })]))
  expect(result.items[0]?.qualifier).toContain('соль')
})

describe('v2 local extraction metadata', () => {
  it('preserves ranges, sections, exact rational text, known household measures and category',()=>{
    const raw='Рецепт: Булочки\nКатегория: десерт\nИнгредиенты:\nТесто:\nПшеничная мука 580–585 г\nКефир 2,5% 265–270 мл\nСахар примерно 65–70 г\nНачинка:\nКорица 1 1/2 ч. л.\nМасло ½ ст. л.\nСоль по вкусу\nЧеснок 2 зубчика\nПриготовление:\nВыпекать 20 минут при 180 °С.'
    const draft=parseRecipeText(raw,CORPUS_CATALOG)
    expect(draft.category).toBe('dessert')
    expect(draft.items).toHaveLength(7)
    expect(draft.items[0]).toMatchObject({section:'Тесто',quantity:{kind:'range',value:null,min:580,max:585},unit:'g'})
    expect(draft.items[1]).toMatchObject({name:'кефир 2,5%',quantity:{kind:'range',min:265,max:270},unit:'ml'})
    expect(draft.items[2]).toMatchObject({quantity:{kind:'range',min:65,max:70,approximate:true}})
    expect(draft.items[3]).toMatchObject({section:'Начинка',amountText:'3/2',unit:'tsp',quantity:{kind:'exact',value:1.5}})
    expect(draft.items[4]).toMatchObject({amountText:'1/2',unit:'tbsp'})
    expect(draft.items[5]).toMatchObject({quantity:{kind:'to_taste',value:null},amount:null})
    expect(draft.items[6]).toMatchObject({quantity:{kind:'exact',value:2},unit:'clove'})
    expect(draft.instructions).toBe('Выпекать 20 минут при 180 °С.')
    for(const row of draft.items)expect(raw.slice(row.span.start,row.span.end)).toBe(row.rawText)
  })

  it('splits explicitly paired egg and yolk into stable distinct rows, never deduplicates repeats',()=>{
    const fragment='Яйцо + желток 1 шт. + 1 шт.'
    const raw='Рецепт: Булочки\nИнгредиенты:\nТесто:\n'+fragment+'\nНачинка:\n'+fragment
    const draft=parseRecipeText(raw,CORPUS_CATALOG)
    expect(draft.items).toHaveLength(4)
    expect(draft.items.map(row=>[row.name,row.amount,row.componentIndex])).toEqual([
      ['яйцо',1,0],['желток',1,1],['яйцо',1,0],['желток',1,1],
    ])
    expect(draft.items.map(row=>row.section)).toEqual(['Тесто','Тесто','Начинка','Начинка'])
    expect(new Set(draft.items.map(row=>row.id)).size).toBe(4)
    expect(draft.items[0]?.sourceLine).toBe(draft.items[1]?.sourceLine)
    expect(draft.items[1]?.ingredientId).not.toBe('egg')
    expect(draft.items[2]?.issues.some(issue=>issue.code==='duplicate-source-fragment')).toBe(true)
    expect(draft.items.every(row=>row.rawText===fragment&&raw.slice(row.span.start,row.span.end)===fragment)).toBe(true)
  })

  it('keeps alternatives and an open bound unresolved instead of inventing values',()=>{
    const draft=parseRecipeText('Рецепт: Соус\nИнгредиенты:\nМасло или маргарин 100 г\nМука до 100 г',CORPUS_CATALOG)
    expect(draft.items).toHaveLength(2)
    expect(draft.items[0]).toMatchObject({name:null,quantity:{kind:'exact',value:100}})
    expect(draft.items[0]?.ingredientId).toBeUndefined()
    expect(draft.items[1]).toMatchObject({quantity:{kind:'unspecified',value:null},unit:'g',rawText:'Мука до 100 г',note:'Мука до 100 г'})
  })
})


it('local parser cross-check retains the same synthetic corpus used in the isolated prompt trial',()=>{
  const draft=parseRecipeText(PROMPT_COMPARISON_SOURCE,CORPUS_CATALOG)
  expect(draft.items).toHaveLength(11)
  expect(draft.servings).toBeNull()
  expect(draft.items.filter(row=>row.range).map(row=>[row.range!.min,row.range!.max])).toEqual([[580,585],[265,270],[65,70]])
  expect(draft.items.filter(row=>row.quantity?.kind==='to_taste')).toHaveLength(1)
  expect(draft.items.filter(row=>row.quantity?.approximate)).toHaveLength(1)
  expect(draft.items.filter(row=>row.name===null)).toHaveLength(1)
  expect(new Set(draft.items.map(row=>row.sourceLine+':'+row.componentIndex)).size).toBe(11)
  expect(draft.instructions).toContain('Выход 12 булочек.')
})
