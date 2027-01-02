import {RecognitionAbort,RecognitionFailure,RecognitionRejection} from '../infrastructure/ocr/recognitionFailure'
import {LabelReviewFailure,type LabelIssueCode} from '../domain/label/issues'
import {PhotoFailure} from '../infrastructure/ocr/photoFailure'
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
// The raw worker sentinel remains the established recognition failure text.
legacy.set('Распознавание недоступно. Введите текст вручную.','ocr.recognitionFailed')
export function ocrMessage(value:string):MessageInput{
 const key=legacy.get(value)
 return key?message(key):value
}

/** Typed photo failures and known OCR messages; raw errors never enter user interface. */
export function ocrFailureMessage(error:unknown,fallback:MessageInput):MessageInput {
 if(error instanceof RecognitionAbort||error instanceof RecognitionFailure||error instanceof RecognitionRejection)return message(`recipeIntegration.recognition.${error.reason}`)
 if(error instanceof LabelReviewFailure)return message(`recipeIntegration.labelError.${error.reason}`)
 if(error instanceof PhotoFailure)return message(`ocr.legacy.${error.reason}`)
 if(error instanceof Error){const key=legacy.get(error.message);if(key)return message(key)}
 return fallback
}

export function labelIssueMessage(code:LabelIssueCode|undefined,legacy:string):MessageInput{return code?message(`recipeIntegration.labelIssue.${code}`):ocrMessage(legacy)}
