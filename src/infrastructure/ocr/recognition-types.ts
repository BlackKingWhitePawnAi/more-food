import type {RecognitionFailureCode} from './recognitionFailure'
import type { OcrLanguage } from './languages'

export interface RecognitionInput {
  images: Blob[]
  assetBase: string
  languages: OcrLanguage[]
  regions?: boolean[]
}

export interface OcrPoint { x: number; y: number }
export interface OcrBlock {
  id: string
  text: string
  polygon?: OcrPoint[]
  score?: number
}
export type OcrEngine = 'tesseract'|'paddle'

export interface RecognizedImage {
  engine?:OcrEngine
  imageIndex: number
  text: string
  lines: OcrBlock[]
  words: OcrBlock[]
  elapsedMs: number
  initializationMs: number
  modelVersion: string
  engineVersion: string
}

export type RecognitionMessage =
  | { kind: 'progress'; status: string; progress: number; imageIndex: number; imageCount: number }
  | { kind: 'image'; image: RecognizedImage }
  | { kind: 'complete'; texts: string[] }
  | { kind: 'error'; message: string;reason?:RecognitionFailureCode }
