import { describe, expect, it } from 'vitest'
import { adjacentSection, swipeDirection } from './sectionSwipe'

describe('section swipe direction',()=>{
  it('navigates in section order without wrapping',()=>{
    expect(adjacentSection('meal-plan',-1)).toBeUndefined()
    expect(adjacentSection('meal-plan',1)).toBe('shopping')
    expect(adjacentSection('shopping',1)).toBe('recipes')
    expect(adjacentSection('recipes',1)).toBe('products')
    expect(adjacentSection('products',1)).toBe('analytics')
    expect(adjacentSection('analytics',1)).toBeUndefined()
    expect(adjacentSection('analytics',-1)).toBe('products')
    expect(adjacentSection('products',-1)).toBe('recipes')
  })
  it('requires sufficient horizontal distance, dominance and duration',()=>{
    expect(swipeDirection(-72,48,650)).toBe(1)
    expect(swipeDirection(100,0,50)).toBe(-1)
    expect(swipeDirection(-71,0,100)).toBeUndefined()
    expect(swipeDirection(-90,61,100)).toBeUndefined()
    expect(swipeDirection(0,200,100)).toBeUndefined()
    expect(swipeDirection(200,0,651)).toBeUndefined()
    expect(swipeDirection(200,0,-1)).toBeUndefined()
    expect(swipeDirection(NaN,0,100)).toBeUndefined()
  })
})
