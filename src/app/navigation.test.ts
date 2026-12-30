import { describe, expect, it } from 'vitest'
import { defaultSection, getSection, sections } from './navigation'

describe('main navigation', () => {
  it('uses the meal plan as default and has the five planned sections', () => {
    expect(defaultSection).toBe('meal-plan')
    expect(sections.map(({ id }) => id)).toEqual(['meal-plan', 'shopping', 'recipes', 'products', 'analytics'])
    expect(new Set(sections.map(({ labelKey }) => labelKey)).size).toBe(5)
  })

  it('resolves known IDs without silently accepting unknown sections', () => {
    for (const { id } of sections) expect(getSection(id).id).toBe(id)
    expect(getSection('settings').id).toBe('meal-plan')
    expect(getSection(null).id).toBe('meal-plan')
  })
})
