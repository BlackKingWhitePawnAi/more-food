import {describe,expect,it} from 'vitest'
import {ocrMessage} from './ocrMessage'
import {renderMessage} from './message'
import {createTranslator} from './translate'
describe('known OCR failures have current-locale presentation',()=>{
 it('preserves the legacy wire string and adapts Tesseract and Paddle failures',()=>{
  const ru=createTranslator('ru'),en=createTranslator('en')
  for(const key of ['receipt.ocrStart','receipt.ocrRead','ocr.paddleFailed','ocr.paddleTimeout'] as const){
   const original=ru(key),descriptor=ocrMessage(original)
   expect(renderMessage(ru,descriptor)).toBe(original)
   expect(renderMessage(en,descriptor)).toBe(en(key))
  }
  const alias=ocrMessage('Распознавание недоступно. Введите текст вручную.')
  expect(renderMessage(ru,alias)).toBe(ru('ocr.recognitionFailed'))
  expect(renderMessage(en,alias)).toBe(en('ocr.recognitionFailed'))
  expect(ocrMessage('original unknown payload')).toBe('original unknown payload')
 })
})
