import {message as progressMessage,renderMessage,type MessageDescriptor} from '../../i18n/message'
import {createTranslator} from '../../i18n/translate'
import type {Translate} from '../../i18n/types'
import type { RecognitionMessage } from '../../infrastructure/ocr/recognition-types'

export interface RecognitionProgress {
  label: string
  labelMessage?: MessageDescriptor
  /** Overall recognized image fraction, not an estimate of network/model load. */
  fraction?: number
}
const defaultT=createTranslator('ru')
function progressLabel(labelMessage:MessageDescriptor,t?:Translate):RecognitionProgress{return {label:renderMessage(t??defaultT,labelMessage),...(t?{labelMessage}:{})}}
export const preparingPhotos = (t?:Translate): RecognitionProgress => progressLabel(progressMessage('ocr.progress.preparing'),t)

export function nextRecognitionProgress(previous: RecognitionProgress, message: Extract<RecognitionMessage,{kind:'progress'}>, imageCount: number,t?:Translate): RecognitionProgress {
  if(message.status==='paddle-loading')return previous.fraction===undefined?progressLabel(progressMessage('ocr.progress.paddleLoading'),t):previous
  if(message.status==='paddle-recognizing'||message.status==='paddle-image-done'){
    if(!Number.isInteger(message.imageIndex)||message.imageCount!==imageCount||imageCount<1||message.imageIndex<0||message.imageIndex>=imageCount)return previous
    const fraction=message.status==='paddle-image-done'?(message.imageIndex+1)/imageCount:previous.fraction
    if(previous.fraction!==undefined&&fraction!==undefined&&fraction<previous.fraction)return previous
    return {...progressLabel(progressMessage(message.status==='paddle-image-done'?'ocr.progress.paddleDone':'ocr.progress.paddleRecognizing',{index:message.imageIndex+1,total:imageCount}),t),...(fraction===undefined?{}:{fraction})}
  }
  if (message.status === 'recognizing text' && Number.isFinite(message.progress) &&
      Number.isInteger(message.imageIndex) && message.imageCount === imageCount &&
      imageCount > 0 && message.imageIndex >= 0 && message.imageIndex < imageCount) {
    const fraction = (message.imageIndex + Math.max(0, Math.min(1, message.progress))) / imageCount
    // A delayed or regressing callback must not move the overall display backwards.
    if (previous.fraction !== undefined && fraction < previous.fraction) return previous
    return { ...progressLabel(progressMessage('ocr.progress.recognizing',{index:message.imageIndex+1,total:imageCount}),t), fraction }
  }
  if (previous.fraction !== undefined) return previous
  return progressLabel(progressMessage(message.status === 'loading language traineddata' ? 'ocr.progress.loading' : 'ocr.progress.setup'),t)
}
