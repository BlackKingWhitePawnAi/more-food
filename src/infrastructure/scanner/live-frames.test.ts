import { expect, it } from 'vitest'
import { scannerRegion } from './live-frames'

function rect(x:number,y:number,width:number,height:number): DOMRectReadOnly {
  return { x,y,width,height,left:x,top:y,right:x+width,bottom:y+height,toJSON:()=>({}) }
}

it('maps a portrait guide from a letterboxed preview to unscaled source pixels',()=>{
  const video=rect(12,26,300,200)
  const guide=rect(80,56,160,120)
  expect(scannerRegion(video,guide,1080,1920)).toEqual({x:0,y:288,width:1080,height:1152})
})

it('clamps to the contained landscape video and ignores an unavailable guide',()=>{
  const video=rect(20,10,400,250)
  expect(scannerRegion(video,rect(120,100,200,50),1920,1080)).toEqual({x:480,y:372,width:960,height:240})
  expect(scannerRegion(video,rect(0,0,0,0),1920,1080)).toEqual({x:0,y:0,width:1920,height:1080})
})
