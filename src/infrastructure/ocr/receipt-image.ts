import { canvasLabelBlob } from './image-preparation'

/** Detect light ink on a consistently dark field without treating every dim
 * photograph as a dark screenshot. Percentiles are robust to a handful of
 * glare pixels, app chrome and image borders. */
export function receiptNeedsInversion(data:Uint8ClampedArray):boolean{
 const histogram=new Uint32Array(256);let count=0,light=0
 for(let i=0;i+3<data.length;i+=4){
   const y=Math.round(.2126*data[i]!+.7152*data[i+1]!+.0722*data[i+2]!)
   histogram[y]=(histogram[y]??0)+1;count++;if(y>=120)light++
 }
 if(!count)return false
 const quantile=(fraction:number)=>{let sum=0;for(let i=0;i<256;i++){sum+=histogram[i]!;if(sum>=count*fraction)return i}return 255}
 const base=quantile(.6),ink=quantile(.98),fraction=light/count
 return base<=80&&ink>=base+55&&fraction>=.02&&fraction<=.45
}

/** Receipt-only preprocessing on already bounded, upright/cropped pixels. */
export async function normalizeReceiptImage(blob:Blob):Promise<Blob>{
 if(typeof createImageBitmap!=='function')return blob
 let bitmap:ImageBitmap
 try{bitmap=await createImageBitmap(blob)}catch{return blob}
 const sample=document.createElement('canvas')
 const frame=document.createElement('canvas')
 try{
  const scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height))
  sample.width=Math.max(1,Math.round(bitmap.width*scale));sample.height=Math.max(1,Math.round(bitmap.height*scale))
  const probe=sample.getContext('2d',{willReadFrequently:true})
  if(!probe)return blob
  probe.drawImage(bitmap,0,0,sample.width,sample.height)
  if(!receiptNeedsInversion(probe.getImageData(0,0,sample.width,sample.height).data))return blob
  frame.width=bitmap.width;frame.height=bitmap.height
  const context=frame.getContext('2d',{willReadFrequently:true})
  if(!context)return blob
  context.drawImage(bitmap,0,0)
  const image=context.getImageData(0,0,frame.width,frame.height)
  for(let i=0;i<image.data.length;i+=4){image.data[i]=255-image.data[i]!;image.data[i+1]=255-image.data[i+1]!;image.data[i+2]=255-image.data[i+2]!}
  context.putImageData(image,0,0)
  const png=await canvasLabelBlob(frame,'image/png')
  if(png.size<=10*1024*1024)return png
  const jpeg=await canvasLabelBlob(frame,'image/jpeg')
  return jpeg.size<=10*1024*1024?jpeg:blob
 }finally{bitmap.close();sample.width=sample.height=frame.width=frame.height=0}
}
