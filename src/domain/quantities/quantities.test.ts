import { describe, expect, it } from 'vitest'
import {
  convertQuantity,
  normalizeQuantity,
  quantityInUnit,
  scaleQuantity,
  type QuantityInput,
} from './index'

describe('quantity normalization', () => {
  it('distinguishes physical units from fractions and percentages of a package', () => {
    const packageBasis = { productId: 'chicken500', quantity: { milli: 500_000, unit: 'g' as const } }
    expect(normalizeQuantity({ amount: 50, unit: 'percent' }, { baseUnit: 'g', packageBasis }))
      .toEqual({ ok: true, value: { milli: 250_000, unit: 'g' } })
    expect(normalizeQuantity({ amount: '0,5', unit: 'kg' }, { baseUnit: 'g', packageBasis }))
      .toEqual({ ok: true, value: { milli: 500_000, unit: 'g' } })
    expect(normalizeQuantity({ amount: '1 / 2', unit: 'package' }, {
      baseUnit: 'g',
      packageBasis: { productId: 'buckwheat800', quantity: { milli: 800_000, unit: 'g' } },
    })).toEqual({ ok: true, value: { milli: 400_000, unit: 'g' } })
  })

  it('converts density and piece weight only when explicitly supplied', () => {
    expect(normalizeQuantity({ amount: 100, unit: 'ml' }, { baseUnit: 'g', densityGPerMl: 0.8 }))
      .toEqual({ ok: true, value: { milli: 80_000, unit: 'g' } })
    expect(normalizeQuantity({ amount: 2, unit: 'pcs' }, { baseUnit: 'g', pieceWeightG: 50 }))
      .toEqual({ ok: true, value: { milli: 100_000, unit: 'g' } })
    expect(normalizeQuantity({ amount: 0.5, unit: 'l' }, { baseUnit: 'ml' }))
      .toEqual({ ok: true, value: { milli: 500_000, unit: 'ml' } })
    expect(normalizeQuantity({ amount: 1, unit: 'pcs' }, {
      baseUnit: 'ml', densityGPerMl: 0.8, pieceWeightG: 50,
    })).toEqual({ ok: true, value: { milli: 62_500, unit: 'ml' } })
    expect(normalizeQuantity({ amount: 100, unit: 'ml' }, { baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'MISSING_CONVERSION' } })
  })

  it('uses exact decimal ratios and rounds once to thousandths, including ties', () => {
    expect(normalizeQuantity({ amount: '0,3335', unit: 'g' }, { baseUnit: 'g' }))
      .toEqual({ ok: true, value: { milli: 334, unit: 'g' } })
    expect(normalizeQuantity({ amount: '1/3', unit: 'g' }, { baseUnit: 'g' }))
      .toEqual({ ok: true, value: { milli: 333, unit: 'g' } })
    expect(normalizeQuantity({ amount: '1/3', unit: 'kg' }, { baseUnit: 'g' }))
      .toEqual({ ok: true, value: { milli: 333_333, unit: 'g' } })
    expect(convertQuantity({ milli: 500_000, unit: 'ml' }, 'g', { densityGPerMl: 0.92 }))
      .toEqual({ ok: true, value: { milli: 460_000, unit: 'g' } })
    expect(scaleQuantity({ milli: 80_000, unit: 'g' }, 2, 3))
      .toEqual({ ok: true, value: { milli: 120_000, unit: 'g' } })
    expect(scaleQuantity({ milli: 1, unit: 'g' }, 2, 1))
      .toEqual({ ok: true, value: { milli: 1, unit: 'g' } })
    expect(quantityInUnit({ milli: 1, unit: 'pcs' }, 'g', { pieceWeightG: 0.1 }))
      .toEqual({ ok: true, value: 0.0001 })
  })

  it('rejects invalid amounts and missing/invalid package snapshots', () => {
    for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY, '-1', '1/0', 'abc', '1/2/3', '2 g']) {
      expect(normalizeQuantity({ amount, unit: 'g' }, { baseUnit: 'g' })).toMatchObject({ ok: false })
    }
    expect(normalizeQuantity({ amount: 0, unit: 'g' }, { baseUnit: 'g' }))
      .toEqual({ ok: true, value: { milli: 0, unit: 'g' } })
    expect(normalizeQuantity({ amount: 0.5, unit: 'package' }, { baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'MISSING_PACKAGE' } })
    expect(normalizeQuantity({ amount: 0.5, unit: 'package' }, {
      baseUnit: 'g', packageBasis: { productId: 'invalid', quantity: { milli: 0, unit: 'g' } },
    })).toMatchObject({ ok: false, error: { code: 'INVALID_PACKAGE' } })
    expect(normalizeQuantity({ amount: 1, unit: 'oz' } as unknown as QuantityInput, { baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_UNIT' } })
  })

  it('rejects unsafe integer results, sub-resolution values, invalid factors, and zero servings', () => {
    expect(normalizeQuantity({ amount: '9007199254740.991', unit: 'g' }, { baseUnit: 'g' }))
      .toEqual({ ok: true, value: { milli: Number.MAX_SAFE_INTEGER, unit: 'g' } })
    expect(normalizeQuantity({ amount: '9007199254740.992', unit: 'g' }, { baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'OVERFLOW' } })
    expect(normalizeQuantity({ amount: '0.0001', unit: 'g' }, { baseUnit: 'g' }))
      .toMatchObject({ ok: false, error: { code: 'INVALID_QUANTITY' } })
    for (const densityGPerMl of [0, -1, Infinity, NaN]) {
      expect(normalizeQuantity({ amount: 1, unit: 'ml' }, { baseUnit: 'g', densityGPerMl }))
        .toMatchObject({ ok: false, error: { code: 'INVALID_FACTOR' } })
    }
    expect(convertQuantity({ milli: Number.MAX_SAFE_INTEGER + 1, unit: 'g' }, 'g'))
      .toMatchObject({ ok: false, error: { code: 'INVALID_QUANTITY' } })
    expect(scaleQuantity({ milli: 5, unit: 'g' }, 0, 3))
      .toMatchObject({ ok: false, error: { code: 'INVALID_SERVINGS' } })
  })
})
