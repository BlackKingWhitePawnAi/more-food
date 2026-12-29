import { expect, it, vi } from 'vitest'
import { scanLiveFrames,scannerRegion } from './live-frames'
import type { ScannerDetection } from './classification'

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

it('drops a second queued wake and a late decode after stop, even when cancel callbacks cannot remove them',async()=>{
  const {vi}=await import('vitest')
  const {scanLiveFrames}=await import('./live-frames')
  vi.useFakeTimers()
  const callbacks:(()=>void)[]=[]
  const canvas={width:0,height:0,getContext:()=>({canvas,drawImage:()=>{},getImageData:()=>({})})}
  vi.stubGlobal('document',{createElement:()=>canvas})
  vi.stubGlobal('window',{setTimeout,clearTimeout,cancelAnimationFrame:()=>{},requestAnimationFrame:(fn:()=>void)=>{callbacks.push(fn);return callbacks.length}})
  let resolve!: (value:{results:[];unsupported:false})=>void
  const decode=vi.fn(()=>new Promise<{results:[];unsupported:false}>(done=>{resolve=done}))
  const detection=vi.fn(),error=vi.fn()
  const video={videoWidth:960,videoHeight:500,readyState:2,requestVideoFrameCallback:(fn:()=>void)=>{callbacks.push(fn);return callbacks.length},cancelVideoFrameCallback:()=>{}} as unknown as HTMLVideoElement
  try{
    const stop=scanLiveFrames({video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection:detection,onError:error})
    const first=callbacks[0]!
    first();first()
    expect(decode).toHaveBeenCalledTimes(1)
    stop()
    resolve({results:[],unsupported:false})
    await Promise.resolve();await Promise.resolve()
    vi.runAllTimers()
    expect(detection).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(decode).toHaveBeenCalledTimes(1)
  }finally{vi.useRealTimers();vi.unstubAllGlobals()}
})

it('requires matching enhanced detections at distinct video times but delivers ordinary hits immediately',async()=>{
  const {vi}=await import('vitest')
  const {scanLiveFrames}=await import('./live-frames')
  vi.useFakeTimers()
  const callbacks:(()=>void)[]=[]
  const canvas={width:0,height:0,getContext:()=>({canvas,drawImage:()=>{},getImageData:()=>({})})}
  vi.stubGlobal('document',{createElement:()=>canvas})
  vi.stubGlobal('window',{setTimeout,clearTimeout,cancelAnimationFrame:()=>{},requestAnimationFrame:(fn:()=>void)=>{callbacks.push(fn);return callbacks.length}})
  const raw={results:[{kind:'product' as const,gtin:'04670167514250'}],unsupported:false}
  const enhanced={...raw,enhanced:true as const}
  const decode=vi.fn().mockResolvedValueOnce(enhanced).mockResolvedValueOnce(enhanced).mockResolvedValueOnce(enhanced).mockResolvedValueOnce(enhanced).mockResolvedValueOnce(enhanced).mockResolvedValueOnce(raw)
  const detection=vi.fn(),error=vi.fn()
  const video={videoWidth:480,videoHeight:320,readyState:2,currentTime:1} as unknown as HTMLVideoElement
  try{
    const stop=scanLiveFrames({video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection:detection,onError:error})
    const frame=async()=>{callbacks.shift()!();await Promise.resolve();await Promise.resolve();await vi.advanceTimersByTimeAsync(110)}
    await frame();expect(detection).not.toHaveBeenCalled()
    await frame();expect(detection).not.toHaveBeenCalled()
    video.currentTime=NaN;await frame();expect(detection).not.toHaveBeenCalled()
    video.currentTime=.9;await frame();expect(detection).not.toHaveBeenCalled()
    video.currentTime=1.1;await frame();expect(detection).toHaveBeenCalledExactlyOnceWith(enhanced)
    video.currentTime=1.2;await frame();expect(detection).toHaveBeenLastCalledWith(raw)
    stop();expect(error).not.toHaveBeenCalled()
  }finally{vi.useRealTimers();vi.unstubAllGlobals()}
})

it('uses increasing rVFC frame number and mediaTime; timeout, invalid or repeated metadata cannot confirm an enhanced hit',async()=>{
  const {vi}=await import('vitest')
  const {scanLiveFrames}=await import('./live-frames')
  vi.useFakeTimers()
  const callbacks:VideoFrameRequestCallback[]=[]
  const canvas={width:0,height:0,getContext:()=>({canvas,drawImage:()=>{},getImageData:()=>({})})}
  vi.stubGlobal('document',{createElement:()=>canvas})
  vi.stubGlobal('window',{setTimeout,clearTimeout,cancelAnimationFrame:()=>{},requestAnimationFrame:()=>0})
  const enhanced={results:[{kind:'product' as const,gtin:'04670167514250'}],unsupported:false,enhanced:true as const}
  const decode=vi.fn().mockResolvedValue(enhanced),detection=vi.fn(),error=vi.fn()
  const video={videoWidth:480,videoHeight:320,readyState:2,currentTime:1,
    requestVideoFrameCallback:(fn:VideoFrameRequestCallback)=>{callbacks.push(fn);return callbacks.length},cancelVideoFrameCallback:()=>{}
  } as unknown as HTMLVideoElement
  try{
    const stop=scanLiveFrames({video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection:detection,onError:error})
    const frame=async(presentedFrames:number,mediaTime:number)=>{
      callbacks.shift()!(0,{presentedFrames,mediaTime} as VideoFrameCallbackMetadata)
      await Promise.resolve();await Promise.resolve();await vi.advanceTimersByTimeAsync(110)
    }
    await frame(10,1);expect(detection).not.toHaveBeenCalled()
    video.currentTime=2
    // Force the wake timeout without metadata. A playback clock change is
    // not evidence of another presentation when rVFC is available.
    callbacks.shift();await vi.advanceTimersByTimeAsync(255)
    expect(detection).not.toHaveBeenCalled()
    await frame(10,1);expect(detection).not.toHaveBeenCalled()
    await frame(11,1);expect(detection).not.toHaveBeenCalled()
    await frame(10,2);expect(detection).not.toHaveBeenCalled()
    await frame(12,NaN);expect(detection).not.toHaveBeenCalled()
    await frame(9,.9);expect(detection).not.toHaveBeenCalled()
    await frame(12,2);expect(detection).toHaveBeenCalledExactlyOnceWith(enhanced)
    stop();expect(error).not.toHaveBeenCalled()
  }finally{vi.useRealTimers();vi.unstubAllGlobals()}
})

/** Each draw leaves a different pixel marker on the backing canvas. The
 * decoder can simulate its real transferable-buffer path without altering
 * that backing canvas, so the second read must yield the same marker. */
function cleanFrameHarness(){
  vi.useFakeTimers()
  const callbacks:VideoFrameRequestCallback[]=[]
  let marker=0
  const draw=vi.fn((...args:unknown[])=>{void args;marker++})
  const read=vi.fn((_x:number,_y:number,width:number,height:number)=>({
    width,height,data:new Uint8ClampedArray([marker,0,0,255]),colorSpace:'srgb',
  }) as ImageData)
  const canvas={width:0,height:0,getContext:()=>({canvas,drawImage:draw,getImageData:read})}
  const video={videoWidth:480,videoHeight:320,readyState:2,currentTime:0,
    getBoundingClientRect:()=>rect(0,0,480,320),
    requestVideoFrameCallback:(fn:VideoFrameRequestCallback)=>{callbacks.push(fn);return callbacks.length},cancelVideoFrameCallback:()=>{},
  } as unknown as HTMLVideoElement
  vi.stubGlobal('document',{createElement:()=>canvas})
  vi.stubGlobal('window',{setTimeout,clearTimeout,cancelAnimationFrame:()=>{},requestAnimationFrame:()=>0})
  async function frame(number:number,time=number){
    callbacks.shift()!(0,{presentedFrames:number,mediaTime:time} as VideoFrameCallbackMetadata)
    await Promise.resolve();await Promise.resolve();await vi.advanceTimersByTimeAsync(110)
  }
  async function timeout(){callbacks.shift();await vi.advanceTimersByTimeAsync(255)}
  function restore(){vi.useRealTimers();vi.unstubAllGlobals()}
  return {video,draw,read,frame,timeout,restore,callbacks}
}
const clearDetection:ScannerDetection={results:[],unsupported:false}

it('offers only a clean full frame, re-reading the exact canvas pixels after decode transferred its buffer',async()=>{
  const h=cleanFrameHarness(),decoded:number[]=[]
  const decode=vi.fn(async(image:ImageData)=>{
    decoded.push(image.data[0]!)
    const bytes=image.data.buffer as ArrayBuffer
    structuredClone(bytes,{transfer:[bytes]})
    expect(bytes.byteLength).toBe(0)
    return clearDetection
  })
  const samples:ImageData[]=[],onDetection=vi.fn(),onError=vi.fn(),wantsClearFrame=vi.fn().mockReturnValueOnce(true).mockReturnValue(false)
  try{
    const stop=scanLiveFrames({video:h.video,
      guide:()=>({getBoundingClientRect:()=>rect(120,80,240,160)}) as HTMLElement,
      decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection,onError,wantsClearFrame,onClearFrame:pixels=>samples.push(pixels)})
    await h.frame(1);await h.frame(2)
    expect(samples).toHaveLength(0);expect(wantsClearFrame).not.toHaveBeenCalled()
    expect(h.read).toHaveBeenCalledTimes(2)
    await h.frame(3)
    expect(samples).toHaveLength(1)
    expect(samples[0]).toMatchObject({width:480,height:320})
    expect(samples[0]!.data[0]).toBe(decoded[2])
    expect(samples[0]!.data.byteLength).toBe(4)
    expect(h.draw).toHaveBeenCalledTimes(3) // No later video draw.
    expect(h.read).toHaveBeenCalledTimes(4)
    await h.frame(4);await h.frame(5);await h.frame(6)
    expect(wantsClearFrame).toHaveBeenCalledTimes(2)
    expect(samples).toHaveLength(1)
    expect(h.read).toHaveBeenCalledTimes(7) // declined full frame made no copy
    expect(onDetection).toHaveBeenCalledTimes(6)
    stop();expect(onError).not.toHaveBeenCalled()
  }finally{h.restore()}
})

it('gives any code evidence priority, and resumes only on a fresh full presentation without codes',async()=>{
  const h=cleanFrameHarness(),enhanced:ScannerDetection={results:[{kind:'product',gtin:'04670167514250'}],unsupported:false,enhanced:true}
  const ordinary:ScannerDetection={results:enhanced.results,unsupported:false}
  const decode=vi.fn().mockResolvedValueOnce(clearDetection).mockResolvedValueOnce(clearDetection)
    .mockResolvedValueOnce(enhanced).mockResolvedValueOnce(clearDetection).mockResolvedValueOnce(clearDetection)
    .mockResolvedValueOnce({results:[],unsupported:true}).mockResolvedValueOnce(clearDetection)
    .mockResolvedValueOnce(clearDetection).mockResolvedValueOnce(ordinary)
  const onDetection=vi.fn(),onError=vi.fn(),onClearFrame=vi.fn(),onCodeEvidence=vi.fn()
  try{
    const stop=scanLiveFrames({video:h.video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection,onError,onClearFrame,onCodeEvidence})
    await h.frame(1);expect(onClearFrame).toHaveBeenCalledTimes(1)
    await h.frame(1);expect(onClearFrame).toHaveBeenCalledTimes(1) // repeated presentation
    await h.frame(2);expect(onCodeEvidence).toHaveBeenCalledTimes(1)
    expect(onDetection).not.toHaveBeenCalledWith(enhanced) // still unconfirmed
    await h.frame(2);expect(onClearFrame).toHaveBeenCalledTimes(1) // stale clean cannot clear evidence
    await h.timeout();expect(onClearFrame).toHaveBeenCalledTimes(1) // no rVFC metadata
    await h.frame(3);expect(onCodeEvidence).toHaveBeenCalledTimes(2)
    expect(onClearFrame).toHaveBeenCalledTimes(1) // unsupported
    await h.frame(4,NaN);expect(onClearFrame).toHaveBeenCalledTimes(1) // invalid metadata
    await h.frame(4);expect(onClearFrame).toHaveBeenCalledTimes(2)
    await h.frame(5);expect(onCodeEvidence).toHaveBeenCalledTimes(3)
    expect(onDetection).toHaveBeenLastCalledWith(ordinary)
    expect(onClearFrame).toHaveBeenCalledTimes(2)
    stop();expect(onError).not.toHaveBeenCalled()
  }finally{h.restore()}
})

it('food may use a timeout only when both presented playback count and media clock prove advance; code precedence stays intact',async()=>{
  const h=cleanFrameHarness(),onClearFrame=vi.fn(),onError=vi.fn(),onCodeEvidence=vi.fn()
  let presented=10,time=1
  Object.defineProperty(h.video,'currentTime',{get:()=>time})
  Object.defineProperty(h.video,'getVideoPlaybackQuality',{value:()=>({totalVideoFrames:presented+2,droppedVideoFrames:2})})
  const decode=vi.fn().mockResolvedValue(clearDetection)
  try{
    const stop=scanLiveFrames({video:h.video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection:()=>{},onError,onClearFrame,onCodeEvidence})
    await h.timeout();expect(onClearFrame).not.toHaveBeenCalled() // baseline only
    presented++;await h.timeout();expect(onClearFrame).not.toHaveBeenCalled() // clock stalled
    time++;await h.timeout();expect(onClearFrame).not.toHaveBeenCalled() // no new frame
    presented++;time++;await h.timeout();expect(onClearFrame).toHaveBeenCalledTimes(1)
    await h.timeout();expect(onClearFrame).toHaveBeenCalledTimes(1)
    presented++;time++;decode.mockResolvedValueOnce({results:[],unsupported:true})
    await h.timeout();expect(onCodeEvidence).toHaveBeenCalledTimes(1);expect(onClearFrame).toHaveBeenCalledTimes(1)
    presented++;time++;await h.timeout();expect(onClearFrame).toHaveBeenCalledTimes(2)
    stop();expect(onError).not.toHaveBeenCalled()
  }finally{h.restore()}
})

it('does not copy or deliver a food sample after cancellation during decode or the code callback',async()=>{
  const h=cleanFrameHarness(),onClearFrame=vi.fn(),onError=vi.fn(),wantsClearFrame=vi.fn().mockReturnValue(true)
  let resolve!:(value:ScannerDetection)=>void,current=true
  const decode=vi.fn(()=>new Promise<ScannerDetection>(done=>{resolve=done}))
  try{
    const stop=scanLiveFrames({video:h.video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>current,onDetection:()=>{},onError,onClearFrame,wantsClearFrame})
    h.callbacks.shift()!(0,{presentedFrames:1,mediaTime:1} as VideoFrameCallbackMetadata)
    current=false;resolve(clearDetection)
    await Promise.resolve();await Promise.resolve();await vi.advanceTimersByTimeAsync(110)
    expect(h.read).toHaveBeenCalledTimes(1)
    expect(wantsClearFrame).not.toHaveBeenCalled();expect(onClearFrame).not.toHaveBeenCalled();expect(onError).not.toHaveBeenCalled()
    stop()
    current=true;decode.mockResolvedValue(clearDetection)
    const stopSecond=scanLiveFrames({video:h.video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>current,onDetection:()=>{current=false},onError,onClearFrame,wantsClearFrame})
    await h.frame(2)
    expect(h.read).toHaveBeenCalledTimes(2)
    expect(wantsClearFrame).not.toHaveBeenCalled();expect(onClearFrame).not.toHaveBeenCalled()
    stopSecond()
  }finally{h.restore()}
})

it('optional visual callback failures cannot stop or block the barcode loop',async()=>{
  const h=cleanFrameHarness(),decode=vi.fn().mockResolvedValue(clearDetection),onDetection=vi.fn(),onError=vi.fn()
  const wantsClearFrame=vi.fn().mockImplementationOnce(()=>{throw Error('consumer unavailable')}).mockReturnValue(true)
  const onClearFrame=vi.fn().mockImplementationOnce(()=>{throw Error('consumer unavailable')}).mockRejectedValueOnce(Error('async failure')).mockImplementationOnce(()=>new Promise(()=>{})).mockReturnValue(undefined)
  try{
    const stop=scanLiveFrames({video:h.video,guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection,onError,wantsClearFrame,onClearFrame})
    for(let i=1;i<=5;i++)await h.frame(i)
    expect(decode).toHaveBeenCalledTimes(5);expect(onDetection).toHaveBeenCalledTimes(5)
    expect(onClearFrame).toHaveBeenCalledTimes(4);expect(onError).not.toHaveBeenCalled()
    stop()
  }finally{h.restore()}
})

it('maps a square cover preview to the centered underlying landscape frame',()=>{
 const video=rect(0,0,300,300),guide=rect(30,30,240,240)
 expect(scannerRegion(video,guide,1920,1080,'cover')).toEqual({x:528,y:108,width:864,height:864})
})

it('cover fallback and food sampling inspect only the visible square, never an offscreen barcode',async()=>{
  const h=cleanFrameHarness()
  Object.defineProperty(h.video,'getBoundingClientRect',{value:()=>rect(0,0,320,320)})
  // The 480x320 sensor contains a barcode at x=35, outside the
  // centered square x=80..400. Simulate a decoder hit if any draw covers it.
  const offscreen:ScannerDetection={results:[{kind:'product',gtin:'04670167514250'}],unsupported:false}
  const decode=vi.fn(async()=>{
    const [,x,,width]=h.draw.mock.lastCall as [unknown,number,number,number]
    return x<=35&&x+width>35?offscreen:clearDetection
  })
  const onDetection=vi.fn(),onCodeEvidence=vi.fn(),onClearFrame=vi.fn(),onError=vi.fn()
  try{
    const stop=scanLiveFrames({video:h.video,fit:'cover',
      guide:()=>({getBoundingClientRect:()=>rect(32,32,256,256)}) as HTMLElement,
      decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection,onError,onCodeEvidence,onClearFrame})
    await h.frame(1);await h.frame(2);await h.frame(3)
    expect(h.draw.mock.calls[2]).toEqual([h.video,80,0,320,320,0,0,320,320])
    expect(onCodeEvidence).not.toHaveBeenCalled()
    expect(onDetection).toHaveBeenCalledTimes(3);expect(onDetection).toHaveBeenLastCalledWith(clearDetection)
    expect(onClearFrame).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({width:320,height:320}))
    stop();expect(onError).not.toHaveBeenCalled()
  }finally{h.restore()}
})

it('does not decode the sensor while a cover preview has no visible area',async()=>{
  const h=cleanFrameHarness(),decode=vi.fn().mockResolvedValue(clearDetection),onError=vi.fn()
  let visible=false
  Object.defineProperty(h.video,'getBoundingClientRect',{value:()=>visible?rect(0,0,320,320):rect(0,0,0,0)})
  try{
    const stop=scanLiveFrames({video:h.video,fit:'cover',guide:()=>null,decoder:{decode,close:()=>{}},isCurrent:()=>true,onDetection:()=>{},onError})
    await h.frame(1);expect(decode).not.toHaveBeenCalled()
    visible=true;await h.frame(2);expect(decode).toHaveBeenCalledTimes(1)
    stop();expect(onError).not.toHaveBeenCalled()
  }finally{h.restore()}
})
