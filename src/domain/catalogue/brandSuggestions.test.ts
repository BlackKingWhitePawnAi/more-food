import {describe,expect,it} from 'vitest'
import {brandSuggestions} from './brandSuggestions'

describe('saved brand suggestions',()=>{
  it('normalizes Russian and Latin search, deduplicates and ranks prefixes before substrings',()=>{
    const brands=[undefined,' ', '  ВкусВилл  ', 'вкусвилл','Супер Вкус','Вкусные продукты','MilKa','milka','MILK HOUSE']
    expect(brandSuggestions(brands,'  ВКУС  ')).toEqual(['ВкусВилл','Вкусные продукты','Супер Вкус'])
    expect(brandSuggestions(brands,'MILK')).toEqual(['MILK HOUSE','MilKa'])
    expect(brandSuggestions(['Ёлка','Молоко'],'елк')).toEqual(['Ёлка'])
  })
  it('uses only saved spelling and allows arbitrary input, empty values and bounded results',()=>{
    expect(brandSuggestions(['  Café A  ','CAFÉ A','Café-B','Café+B'],'café')).toHaveLength(3)
    expect(brandSuggestions(['A','B'],'')).toEqual([])
    expect(brandSuggestions(['A','B'],'!!!')).toEqual([])
    expect(brandSuggestions(['A','B'],'unlisted')).toEqual([])
    expect(brandSuggestions(Array.from({length:20},(_,i)=>'Brand '+i),'brand')).toHaveLength(8)
    expect(brandSuggestions(['A'],'a',0)).toEqual([])
  })
})
