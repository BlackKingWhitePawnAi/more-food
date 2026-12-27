export interface RecognitionInput {
  images: Blob[]
  assetBase: string
}
export type RecognitionMessage =
  | { kind: 'progress'; status: string; progress: number; imageIndex: number; imageCount: number }
  | { kind: 'complete'; texts: string[] }
  | { kind: 'error'; message: string }
