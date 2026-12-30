import type {MessageKey} from './types'
import {message,type MessageInput} from './message'
import {createTranslator} from './translate'

// Exact legacy domain/infrastructure messages are mapped by the independently
// maintained Russian dictionary, not by text patterns or changed domain values.
const legacyKeys=[
 'ocr.legacy.invalidPhoto',
 'ocr.legacy.imageRead',
 'ocr.legacy.largePhoto',
 'ocr.legacy.invalidDimensions',
 'ocr.legacy.largeCrop',
 'ocr.legacy.photoProcessing',
 'ocr.legacy.previewUnavailable',
 'ocr.legacy.processingUnavailable',
 'ocr.legacy.regionLarge',
 'ocr.legacy.waitCamera',
 'receipt.ocrStart',
 'receipt.ocrRead',
 'ocr.paddleFailed',
 'ocr.paddleTimeout',
 'ocr.legacy.saveFrame',
 'ocr.legacy.busy',
 'ocr.legacy.cancelled',
 'ocr.legacy.imageCount',
 'ocr.legacy.languageCount',
 'ocr.legacy.timeout',
 'ocr.legacy.processResult',
 'ocr.legacy.getText',
 'ocr.legacy.prepareFrame',
 'ocr.legacy.negativeNet',
 'ocr.legacy.approximateNet',
 'ocr.legacy.rangeNet',
 'ocr.legacy.multipack',
 'ocr.legacy.multipleNames',
 'ocr.legacy.guessedName',
 'ocr.legacy.missingName',
 'ocr.legacy.multipleBrands',
 'ocr.legacy.multipleIngredients',
 'ocr.legacy.multipleNet',
 'ocr.legacy.frontNet',
 'ocr.legacy.derivedNet',
 'ocr.legacy.missingNet',
 'ocr.legacy.multipleNutrition',
 'ocr.legacy.missingBasis',
 'ocr.legacy.confirmNet',
 'ocr.legacy.invalidNutrition',
 'ocr.legacy.servingRequired',
 'ocr.legacy.outOfRange',
 'ocr.legacy.highEnergy',
 'ocr.legacy.highMacros',
 'ocr.legacy.energyMismatch',
 'ocr.recognitionFailed',
 'ocr.validation.name',
 'ocr.validation.precision',
 'ocr.validation.basis',
 'ocr.camera.noImage',
] as const satisfies readonly MessageKey[]
const source=createTranslator('ru')
const legacy=new Map<string,typeof legacyKeys[number]>(legacyKeys.map(key=>[source(key),key] as const))
export function ocrMessage(value:string):MessageInput{
 const key=legacy.get(value)
 return key?message(key):value
}
