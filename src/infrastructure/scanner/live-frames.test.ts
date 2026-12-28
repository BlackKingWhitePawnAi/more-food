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
