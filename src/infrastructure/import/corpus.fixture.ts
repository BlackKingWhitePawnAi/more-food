import type { Ingredient, Product, BaseUnit } from '../../domain/catalogue/types'
import type { CatalogIndex, ImportedUnit, ImportIssueCode, MatchStatus } from './types'
import { normalizeWords } from './matching'

function ingredient(
  id: string, name: string, aliases: string[] = [], baseUnit: BaseUnit = 'g',
  factors: Pick<Ingredient, 'densityGPerMl' | 'pieceWeightG'> = {},
): Ingredient {
  return { id, name, nameNormalized: normalizeWords(name), aliases, baseUnit, source: 'seed', ...factors }
}
function product(id: string, ingredientId: string, name: string, brand: string, packageQty: number, packageUnit: BaseUnit): Product {
  return { id, ingredientId, name, brand, packageQty, packageUnit, purchaseMode: 'packaged', source: 'manual', updatedAt: '2026-12-27' }
}

/** Synthetic test records only, no real brand nutrition/pack-size assertion. */
export const CORPUS_CATALOG: CatalogIndex = {
  ingredients: [
    ingredient('buckwheat', 'гречка', ['гречневая крупа', 'ядрица']), // density deliberately unconfirmed
    ingredient('chicken', 'куриная грудка', ['курица', 'куриное филе']),
    ingredient('olive-oil', 'оливковое масло'),
    ingredient('salt', 'соль'),
    ingredient('rice', 'рис', ['рисовая крупа']),
    ingredient('milk', 'молоко', [], 'ml'),
    ingredient('egg', 'яйца', ['яйцо'], 'pcs', { pieceWeightG: 50 }),
    ingredient('sugar', 'сахар'),
    ingredient('butter', 'сливочное масло', ['масло сливочное']),
    ingredient('flour', 'пшеничная мука', ['мука']),
    ingredient('buckwheat-flour', 'гречневая мука'),
    ingredient('oats', 'овсяные хлопья', ['овсянка']),
    ingredient('banana', 'банан', [], 'g', { pieceWeightG: 120 }),
    ingredient('water', 'вода', [], 'ml'),
    ingredient('carrot', 'морковь', [], 'g', { pieceWeightG: 75 }),
    ingredient('onion', 'лук', ['лук репчатый']),
    ingredient('apple', 'яблоко', [], 'pcs'),
    ingredient('tomato', 'помидор', ['помидоры', 'томат', 'томаты'], 'pcs'),
    ingredient('black-pepper', 'черный перец', ['перец']),
    ingredient('bell-pepper', 'болгарский перец', ['перец'], 'pcs'),
    ingredient('yogurt', 'йогурт', [], 'ml'),
    ingredient('kefir', 'кефир', [], 'ml'),
    ingredient('honey', 'мед'),
    ingredient('cucumber', 'огурец', ['огурцы'], 'pcs'),
    ingredient('cheese', 'сыр'),
    ingredient('curd', 'творог'),
    ingredient('cream', 'сливки', [], 'ml'),
    ingredient('pasta', 'макароны'),
    ingredient('lentil', 'чечевица'),
    ingredient('garlic', 'чеснок'),
    ingredient('cilantro', 'кинза'),
    ingredient('cocoa', 'какао'),
    ingredient('sour-cream', 'сметана'),
    ingredient('mushrooms', 'шампиньоны'),
    ingredient('potato', 'картофель'),
    ingredient('lemon', 'лимон', [], 'pcs'),
  ],
  products: [
    product('chicken500', 'chicken', 'Петелинка куриная грудка 500 г', 'Петелинка', 500_000, 'g'),
    product('chicken800', 'chicken', 'Петелинка куриная грудка 800 г', 'Петелинка', 800_000, 'g'),
    product('buckwheat800', 'buckwheat', 'Макфа гречка 800 г', 'Макфа', 800_000, 'g'),
    product('buckwheat500', 'buckwheat', 'Макфа гречка 500 г', 'Макфа', 500_000, 'g'),
    product('milk1000', 'milk', 'Простоквашино молоко 1 л', 'Простоквашино', 1_000_000, 'ml'),
    product('salt500', 'salt', 'Соль 500 г', 'Солина', 500_000, 'g'),
  ],
}

export interface LabeledItem {
  name: string | null
  amount: number | null
  unit: ImportedUnit | null
  match: MatchStatus
  candidates: string[]
  issues?: ImportIssueCode[]
  brand?: string
  productId?: string
  packageSize?: number
  range?: [number, number]
  qualifier?: string
}
interface LabeledRecipe {
  id: string
  text: string
  title: string | null
  servings: number | null
  items: LabeledItem[]
  instructions?: string
  notes?: string
  issues?: ImportIssueCode[]
}

function item(
  name: string, amount: number | null, unit: ImportedUnit | null, ingredientId: string, issues?: ImportIssueCode[],
): LabeledItem {
  return { name, amount, unit, match: 'exact', candidates: [ingredientId], ...(issues ? { issues } : {}) }
}

/** 30 distinct manually labeled synthetic recipes exercise format and ambiguity variants. */
export const RECIPE_CORPUS: readonly LabeledRecipe[] = [
  {
    id: '01-architecture',
    text: 'Гречка с курицей (2 порции)\nГречка — 100 мл\nКуриная грудка Петелинка — 500 г\nОливковое масло — 1 ст. л.\nСоль — по вкусу\nОбжарить курицу, сварить гречку.',
    title: 'Гречка с курицей', servings: 2,
    items: [
      item('гречка', 100, 'ml', 'buckwheat', ['conversion-required']),
      { ...item('куриная грудка', 500, 'g', 'chicken', ['ambiguous-product']), brand: 'Петелинка' },
      item('оливковое масло', 1, 'tbsp', 'olive-oil', ['measure-volume-required']),
      { ...item('соль', null, null, 'salt', ['missing-amount', 'optional-quantity']), qualifier: 'по вкусу' },
    ],
    instructions: 'Обжарить курицу, сварить гречку.',
  },
  {
    id: '02-rice',
    text: 'Рис (4 порции)\r\nИнгредиенты:\r\n- Рис — 0,25 кг\r\n- 500 мл воды\r\nПриготовление:\r\n1. Промыть рис.\r\n2. Варить 20 минут.',
    title: 'Рис', servings: 4,
    items: [item('рис', 0.25, 'kg', 'rice'), item('воды', 500, 'ml', 'water')],
    instructions: 'Промыть рис.\nВарить 20 минут.',
  },
  {
    id: '03-pancakes',
    text: 'Блины\nПорций: 4\n• 250мл молока\n• 3 яйца\n• 100 граммов муки\n• Сахар: +2 ст.л.\nСмешать всё.',
    title: 'Блины', servings: 4,
    items: [item('молока', 250, 'ml', 'milk'), item('яйца', 3, 'pcs', 'egg', ['inferred-unit']), item('муки', 100, 'g', 'flour'), item('сахар', 2, 'tbsp', 'sugar', ['measure-volume-required'])],
    instructions: 'Смешать всё.',
  },
  {
    id: '04-butter-toast',
    text: 'Тосты (2 порции)\nСливочное масло — 1 1/2 ст. л.\nСыр — 50 г',
    title: 'Тосты', servings: 2,
    items: [item('сливочное масло', 1.5, 'tbsp', 'butter', ['measure-volume-required']), item('сыр', 50, 'g', 'cheese')],
  },
  {
    id: '05-buckwheat-package',
    text: 'Каша по-домашнему\nНа 2 порции\nГречка Макфа — 1/2 пачки (800 г)\nМолоко — 200 мл',
    title: 'Каша по-домашнему', servings: 2,
    items: [
      { ...item('гречка', 0.5, 'package', 'buckwheat'), brand: 'Макфа', productId: 'buckwheat800', packageSize: 800 },
      item('молоко', 200, 'ml', 'milk'),
    ],
  },
  {
    id: '06-kefir',
    text: 'Кефирный напиток (1 порция)\n½ стакана кефира\n1/2 банана\nМёд — 1 ч. л.',
    title: 'Кефирный напиток', servings: 1,
    items: [
      item('кефира', 0.5, 'glass', 'kefir', ['measure-volume-required']),
      item('банана', 0.5, 'pcs', 'banana', ['inferred-unit']),
      item('мед', 1, 'tsp', 'honey', ['measure-volume-required']),
    ],
  },
  {
    id: '07-oatmeal',
    text: 'Овсяная каша\nКоличество порций — 2\nОвсяных хлопьев — 75,5 г\nМолоко — 0,5 л',
    title: 'Овсяная каша', servings: 2,
    items: [item('овсяных хлопьев', 75.5, 'g', 'oats'), item('молоко', 0.5, 'l', 'milk')],
  },
  {
    id: '08-salad-ambiguous',
    text: 'Овощной салат (2 порции)\nПомидоры — 2 шт.\nПерец — 1 шт\nОгурцы — 2-3 шт.',
    title: 'Овощной салат', servings: 2,
    items: [
      item('помидоры', 2, 'pcs', 'tomato'),
      { name: 'перец', amount: 1, unit: 'pcs', match: 'ambiguous', candidates: ['bell-pepper', 'black-pepper'], issues: ['ambiguous-ingredient'] },
      { ...item('огурцы', null, 'pcs', 'cucumber', ['quantity-range']), range: [2, 3] },
    ],
  },
  {
    id: '09-soup',
    text: 'Суп\nПорции: 3\nМорковь — 1–2 шт.\nКартофель — 300 г\nВода — 1 литр',
    title: 'Суп', servings: 3,
    items: [
      { ...item('морковь', null, 'pcs', 'carrot', ['quantity-range']), range: [1, 2] },
      item('картофель', 300, 'g', 'potato'), item('вода', 1, 'l', 'water'),
    ],
  },
  {
    id: '10-bread',
    text: 'Хлеб (6 порций)\nПшеничная мука — 0.5 kg\nВода — 250 ml\nСоль — 5g',
    title: 'Хлеб', servings: 6,
    items: [item('пшеничная мука', 0.5, 'kg', 'flour'), item('вода', 250, 'ml', 'water'), item('соль', 5, 'g', 'salt')],
  },
  {
    id: '11-brand-size-conflict',
    text: 'Гарнир (2 порции)\nГречка Макфа — 1 пачка по 900 г',
    title: 'Гарнир', servings: 2,
    items: [{ ...item('гречка', 1, 'package', 'buckwheat', ['package-size-conflict', 'ambiguous-product', 'package-selection-required']), brand: 'Макфа', packageSize: 900 }],
  },
  {
    id: '12-package-percent',
    text: 'Молочный коктейль (2 порции)\nМолоко Простоквашино — 50% упаковки\nБанан — 1 шт.',
    title: 'Молочный коктейль', servings: 2,
    items: [
      { ...item('молоко', 50, 'percent', 'milk'), brand: 'Простоквашино', productId: 'milk1000' },
      item('банан', 1, 'pcs', 'banana'),
    ],
  },
  {
    id: '13-missing-brand',
    text: 'Сырники (2 порции)\nТворог «Неизвестный бренд» — 200 г\nЯйца — 1\nМука — 20 г',
    title: 'Сырники', servings: 2,
    items: [
      { ...item('творог', 200, 'g', 'curd', ['unmatched-brand']), brand: 'Неизвестный бренд' },
      item('яйца', 1, 'pcs', 'egg', ['inferred-unit']), item('мука', 20, 'g', 'flour'),
    ],
  },
  {
    id: '14-generic-pack',
    text: 'Запаренная крупа (2 порции)\nГречка — ½ пакета',
    title: 'Запаренная крупа', servings: 2,
    items: [item('гречка', 0.5, 'package', 'buckwheat', ['ambiguous-product', 'package-selection-required'])],
  },
  {
    id: '15-invalid',
    text: 'Яичный крем (2 порции)\nЯйца — 1/0 шт.\nСливки — -2 мл\nВода — 0 мл',
    title: 'Яичный крем', servings: 2,
    items: [item('яйца', null, 'pcs', 'egg', ['invalid-amount']), item('сливки', null, 'ml', 'cream', ['invalid-amount']), item('вода', null, 'ml', 'water', ['invalid-amount'])],
  },
  {
    id: '16-unknown-unit',
    text: 'Луковый суп (3 порции)\nЛук — 2 ковша\nЧеснок — 1 зубчик',
    title: 'Луковый суп', servings: 3,
    items: [item('лук', 2, 'unknown', 'onion', ['unknown-unit']), item('чеснок', 1, 'clove', 'garlic', ['unknown-unit'])],
  },
  {
    id: '17-missing-amount',
    text: 'Ленивые макароны\nМакароны — 100 г\nСыр\nСоль — щепотка',
    title: 'Ленивые макароны', servings: null,
    items: [
      item('макароны', 100, 'g', 'pasta'),
      item('сыр', null, null, 'cheese', ['missing-amount']),
      { ...item('соль', null, 'pinch', 'salt', ['missing-amount', 'optional-quantity']), qualifier: 'щепотка' },
    ],
    issues: ['missing-servings'],
  },
  {
    id: '18-typo',
    text: 'Рисовый суп (2 порции)\nГречкка — 50 г',
    title: 'Рисовый суп', servings: 2,
    items: [{ name: 'гречкка', amount: 50, unit: 'g', match: 'suggested', candidates: ['buckwheat'], issues: ['suggested-ingredient'] }],
  },
  {
    id: '19-missing-ingredient',
    text: 'Десерт (2 порции)\nШоколад — 30 г\nКакао — 5 г',
    title: 'Десерт', servings: 2,
    items: [
      { name: 'шоколад', amount: 30, unit: 'g', match: 'unmatched', candidates: [], issues: ['unmatched-ingredient'] },
      item('какао', 5, 'g', 'cocoa'),
    ],
  },
  {
    id: '20-preparation-notes',
    text: 'Название: Грибная паста\nПорций: 2\nИнгредиенты: Макароны — 150 г\nШампиньонов — 200 г\nПриготовление: Сварить макароны.\n1. Обжарить грибы.\nПримечание: подавать горячим.',
    title: 'Грибная паста', servings: 2,
    items: [item('макароны', 150, 'g', 'pasta'), item('шампиньонов', 200, 'g', 'mushrooms')],
    instructions: 'Сварить макароны.\nОбжарить грибы.', notes: 'подавать горячим.',
  },
  {
    id: '21-serving-section',
    text: 'Чечевичная похлебка (2 порции)\nЧечевица — 100 г\nДля подачи:\nКинза',
    title: 'Чечевичная похлебка', servings: 2,
    items: [item('чечевица', 100, 'g', 'lentil'), { ...item('кинза', null, null, 'cilantro', ['missing-amount', 'optional-quantity']), qualifier: 'для подачи' }],
  },
  {
    id: '22-no-heading',
    text: 'Гречка — 100 мл\nСоль — по вкусу',
    title: null, servings: null,
    items: [item('гречка', 100, 'ml', 'buckwheat', ['conversion-required']), item('соль', null, null, 'salt', ['optional-quantity'])],
    issues: ['missing-title', 'missing-servings'],
  },
  {
    id: '23-whole-pack-and-mass',
    text: 'Каша на компанию (4 порции)\n2 пачки по 800 г гречки Макфа',
    title: 'Каша на компанию', servings: 4,
    items: [{ ...item('гречки', 2, 'package', 'buckwheat'), brand: 'Макфа', productId: 'buckwheat800', packageSize: 800 }],
  },
  {
    id: '24-optional',
    text: 'Йогуртовый десерт (1 порция)\nЙогурт: 200 мл\nМёд для подачи — по желанию',
    title: 'Йогуртовый десерт', servings: 1,
    items: [
      item('йогурт', 200, 'ml', 'yogurt'),
      { ...item('мед', null, null, 'honey', ['missing-amount', 'optional-quantity']), qualifier: 'для подачи; по желанию' },
    ],
  },
  {
    id: '25-pieces-and-fractions',
    text: 'Яблочная тарелка (1 порция)\n1¼ яблока\nЛимон — 1/3 шт.',
    title: 'Яблочная тарелка', servings: 1,
    items: [item('яблока', 1.25, 'pcs', 'apple', ['inferred-unit']), item('лимон', 1 / 3, 'pcs', 'lemon')],
  },
  {
    id: '26-missing-unit',
    text: 'Овощной соус (3 порции)\nЛук — 3\nСметана — 100 г',
    title: 'Овощной соус', servings: 3,
    items: [item('лук', 3, null, 'onion', ['missing-unit']), item('сметана', 100, 'g', 'sour-cream')],
  },
  {
    id: '27-packaging-not-implied',
    text: 'Молочный суп (2 порции)\nМолоко Простоквашино — 200 мл',
    title: 'Молочный суп', servings: 2,
    items: [{ ...item('молоко', 200, 'ml', 'milk'), brand: 'Простоквашино', productId: 'milk1000' }],
  },
  {
    id: '28-similar-ingredients',
    text: 'Гречневые лепешки (3 порции)\nГречневая мука — 100 г\nМука гречневая — 50 г',
    title: 'Гречневые лепешки', servings: 3,
    items: [
      item('гречневая мука', 100, 'g', 'buckwheat-flour'),
      { name: 'мука гречневая', amount: 50, unit: 'g', match: 'suggested', candidates: ['buckwheat-flour'], issues: ['suggested-ingredient'] },
    ],
  },
  {
    id: '29-spoons',
    text: 'Сливочный соус (2 порции)\nСливок — 2 столовые ложки\nМуки — 1 чайная ложка\nСоль — 1 грамм',
    title: 'Сливочный соус', servings: 2,
    items: [item('сливок', 2, 'tbsp', 'cream', ['measure-volume-required']), item('муки', 1, 'tsp', 'flour', ['measure-volume-required']), item('соль', 1, 'g', 'salt')],
  },
  {
    id: '30-double-amount',
    text: 'Молочный десерт (2 порции)\nМолоко — 3,2% 500 мл\nСахар — 2 г',
    title: 'Молочный десерт', servings: 2,
    items: [{ name: 'молоко 3,2%', amount: 500, unit: 'ml', match: 'unmatched', candidates: [], issues: ['unmatched-ingredient'] }, item('сахар', 2, 'g', 'sugar')],
  },
]

/** Input shared by the two isolated prompt-comparison trials; synthetic, not model output. */
export const PROMPT_COMPARISON_SOURCE = "Тестовые булочки с корицей\nТесто:\nПшеничная мука 580–585 г\nКефир 2,5% 265–270 мл\nЯйцо + желток 1 шт. + 1 шт.\nСахар 65–70 г\nДрожжи ½ ч. л.\nСоль по вкусу\nНачинка:\nКорица 1 1/2 ч. л.\nМасло или маргарин 40 г\nСахар 80 г\nДля смазывания:\nМолоко примерно 20 мл\nЗамесить тесто, оставить на 45 минут. Раскатать и распределить начинку, свернуть и нарезать. Смазать молоком. Выпекать при 180 °C 25 минут. Выход 12 булочек."

/** Actual observed agent outputs on PROMPT_COMPARISON_SOURCE, compacted only. */
export const OBSERVED_PROMPT_V1 = {"schemaVersion":1,"recipes":[{"title":"Тестовые булочки с корицей","servings":null,"category":null,"instructions":"Замесить тесто, оставить на 45 минут. Раскатать и распределить начинку, свернуть и нарезать. Смазать молоком. Выпекать при 180 °C 25 минут. Выход 12 булочек.","items":[{"name":"Пшеничная мука","amount":null,"unit":"g","rawText":"Пшеничная мука 580–585 г"},{"name":"Кефир 2,5%","amount":null,"unit":"ml","rawText":"Кефир 2,5% 265–270 мл"},{"name":"Яйцо","amount":1,"unit":"pcs","rawText":"Яйцо + желток 1 шт. + 1 шт."},{"name":"Желток","amount":1,"unit":"pcs","rawText":"Яйцо + желток 1 шт. + 1 шт."},{"name":"Сахар","amount":null,"unit":"g","rawText":"Сахар 65–70 г"},{"name":"Дрожжи","amount":0.5,"unit":"tsp","rawText":"Дрожжи ½ ч. л."},{"name":"Соль","amount":null,"unit":null,"rawText":"Соль по вкусу"},{"name":"Корица","amount":1.5,"unit":"tsp","rawText":"Корица 1 1/2 ч. л."},{"name":"Масло или маргарин","amount":40,"unit":"g","rawText":"Масло или маргарин 40 г"},{"name":"Сахар","amount":80,"unit":"g","rawText":"Сахар 80 г"},{"name":"Молоко","amount":20,"unit":"ml","rawText":"Молоко примерно 20 мл"}]}]} as const
export const OBSERVED_PROMPT_V2 = {"schemaVersion":2,"recipes":[{"title":"Тестовые булочки с корицей","servings":null,"category":null,"instructions":"Замесить тесто, оставить на 45 минут. Раскатать и распределить начинку, свернуть и нарезать. Смазать молоком. Выпекать при 180 °C 25 минут. Выход 12 булочек.","items":[{"name":"Пшеничная мука","quantity":{"kind":"range","value":null,"min":580,"max":585,"approximate":false},"unit":"g","unitText":"г","rawText":"Пшеничная мука 580–585 г","section":"Тесто","note":null,"sourceLine":1,"componentIndex":0},{"name":"Кефир 2,5%","quantity":{"kind":"range","value":null,"min":265,"max":270,"approximate":false},"unit":"ml","unitText":"мл","rawText":"Кефир 2,5% 265–270 мл","section":"Тесто","note":null,"sourceLine":2,"componentIndex":0},{"name":"Яйцо","quantity":{"kind":"exact","value":1,"min":null,"max":null,"approximate":false},"unit":"pcs","unitText":"шт.","rawText":"Яйцо + желток 1 шт. + 1 шт.","section":"Тесто","note":null,"sourceLine":3,"componentIndex":0},{"name":"Желток","quantity":{"kind":"exact","value":1,"min":null,"max":null,"approximate":false},"unit":"pcs","unitText":"шт.","rawText":"Яйцо + желток 1 шт. + 1 шт.","section":"Тесто","note":null,"sourceLine":3,"componentIndex":1},{"name":"Сахар","quantity":{"kind":"range","value":null,"min":65,"max":70,"approximate":false},"unit":"g","unitText":"г","rawText":"Сахар 65–70 г","section":"Тесто","note":null,"sourceLine":4,"componentIndex":0},{"name":"Дрожжи","quantity":{"kind":"exact","value":0.5,"min":null,"max":null,"approximate":false},"unit":"tsp","unitText":"ч. л.","rawText":"Дрожжи ½ ч. л.","section":"Тесто","note":null,"sourceLine":5,"componentIndex":0},{"name":"Соль","quantity":{"kind":"to_taste","value":null,"min":null,"max":null,"approximate":false},"unit":null,"unitText":null,"rawText":"Соль по вкусу","section":"Тесто","note":null,"sourceLine":6,"componentIndex":0},{"name":"Корица","quantity":{"kind":"exact","value":1.5,"min":null,"max":null,"approximate":false},"unit":"tsp","unitText":"ч. л.","rawText":"Корица 1 1/2 ч. л.","section":"Начинка","note":null,"sourceLine":7,"componentIndex":0},{"name":null,"quantity":{"kind":"exact","value":40,"min":null,"max":null,"approximate":false},"unit":"g","unitText":"г","rawText":"Масло или маргарин 40 г","section":"Начинка","note":null,"sourceLine":8,"componentIndex":0},{"name":"Сахар","quantity":{"kind":"exact","value":80,"min":null,"max":null,"approximate":false},"unit":"g","unitText":"г","rawText":"Сахар 80 г","section":"Начинка","note":null,"sourceLine":9,"componentIndex":0},{"name":"Молоко","quantity":{"kind":"exact","value":20,"min":null,"max":null,"approximate":true},"unit":"ml","unitText":"мл","rawText":"Молоко примерно 20 мл","section":"Для смазывания","note":null,"sourceLine":10,"componentIndex":0}]}]} as const
