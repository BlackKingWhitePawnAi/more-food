import { expect, it } from 'vitest'
import { nextRecognitionProgress, preparingPhotos } from './recognitionProgress'

it('preparation is indeterminate, real per-image callbacks drive monotonic overall progress',()=>{
  let previous=preparingPhotos()
  expect(previous).toEqual({label:'Подготовка фото'})
  previous=nextRecognitionProgress(previous,{kind:'progress',status:'loading language traineddata',progress:.9,imageIndex:0,imageCount:2},2)
  expect(previous.fraction).toBeUndefined()
  previous=nextRecognitionProgress(previous,{kind:'progress',status:'recognizing text',progress:.7,imageIndex:0,imageCount:2},2)
  expect(previous).toEqual({label:'Распознаём текст · 1 из 2',fraction:.35})
  expect(nextRecognitionProgress(previous,{kind:'progress',status:'recognizing text',progress:.3,imageIndex:0,imageCount:2},2)).toEqual(previous)
  expect(nextRecognitionProgress(previous,{kind:'progress',status:'loading tesseract core',progress:.9,imageIndex:0,imageCount:2},2)).toEqual(previous)
  previous=nextRecognitionProgress(previous,{kind:'progress',status:'recognizing text',progress:.2,imageIndex:1,imageCount:2},2)
  expect(previous).toEqual({label:'Распознаём текст · 2 из 2',fraction:.6})
  expect(nextRecognitionProgress(previous,{kind:'progress',status:'recognizing text',progress:1,imageIndex:1,imageCount:2},2).fraction).toBe(1)
})

it('malformed image metadata does not produce a determinate or fabricated percent',()=>{
  for (const [progress,index,count] of [[NaN,0,2],[.5,-1,2],[.5,2,2],[.5,0,3],[.5,.5,2]] as const) {
    expect(nextRecognitionProgress(preparingPhotos(),{kind:'progress',status:'recognizing text',progress,imageIndex:index,imageCount:count},2).fraction).toBeUndefined()
  }
})
