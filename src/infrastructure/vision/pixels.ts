import {VisionFailure} from './pureFailures'
/** Shortest edge 256, centre crop 224, retaining aspect ratio. Canvas
 * interpolation is a browser approximation to the training resize. */
export function foodPixels(source:CanvasImageSource,width:number,height:number):ImageData{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw new VisionFailure('frameUnavailable','Кадр недоступен.')
  const canvas=document.createElement('canvas');canvas.width=canvas.height=224
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx)throw new VisionFailure('imageProcessingUnavailable','Обработка изображения недоступна.')
  const edge=Math.min(width,height)*224/256
  try{ctx.drawImage(source,(width-edge)/2,(height-edge)/2,edge,edge,0,0,224,224);return ctx.getImageData(0,0,224,224)}
  finally{canvas.width=canvas.height=0}
}

/** SSD expects a full RGB frame, resized to 300×300 by the model.
 * Use identical bounded resize in browser; code recognition still runs on
 * the original frame before this detector may see a cropped/resized image. */
export function productPixels(source:CanvasImageSource,width:number,height:number):ImageData{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw new VisionFailure('frameUnavailable','Кадр недоступен.')
  const canvas=document.createElement('canvas');canvas.width=canvas.height=300
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!ctx)throw new VisionFailure('imageProcessingUnavailable','Обработка изображения недоступна.')
  try{ctx.drawImage(source,0,0,width,height,0,0,300,300);return ctx.getImageData(0,0,300,300)}
  finally{canvas.width=canvas.height=0}
}
