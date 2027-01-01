import {PhotoFailure} from '../ocr/photoFailure'
import { inspectLabelPhoto } from '../ocr/image-preparation'
import { scannerResultKey,type ScannerDetection } from './classification'
import type { ScannerDecoder } from './live-decoder'

type PixelRect = { x:number; y:number; width:number; height:number }

const fullArea = (width: number, height: number): PixelRect => ({ x:0, y:0, width, height })

/** Convert the on-screen guide through the video's centered object-fit, including the square cropped preview. */
export function scannerRegion(video: DOMRectReadOnly, guide: DOMRectReadOnly, width: number, height: number, fit: 'contain'|'cover' = 'contain'): PixelRect {
  const scale = (fit==='cover'?Math.max:Math.min)(video.width / width, video.height / height)
  if (!(scale > 0)) return fullArea(width, height)
  const left = video.left + (video.width - width * scale) / 2
  const top = video.top + (video.height - height * scale) / 2
  const x = Math.max(0, Math.floor((guide.left - left) / scale))
  const y = Math.max(0, Math.floor((guide.top - top) / scale))
  const right = Math.min(width, Math.ceil((guide.right - left) / scale))
  const bottom = Math.min(height, Math.ceil((guide.bottom - top) / scale))
  return right > x && bottom > y ? { x, y, width:right-x, height:bottom-y } : fullArea(width,height)
}

/** Never inspect clipped pixels, even when a stale or empty reticle falls back
 * to the full sensor area during a resize. */
function clipToVisible(area:PixelRect,visible:PixelRect):PixelRect {
  const x=Math.max(area.x,visible.x),y=Math.max(area.y,visible.y)
  const right=Math.min(area.x+area.width,visible.x+visible.width),bottom=Math.min(area.y+area.height,visible.y+visible.height)
  return right>x&&bottom>y?{x,y,width:right-x,height:bottom-y}:visible
}

function drawPixels(
  context: CanvasRenderingContext2D, source: CanvasImageSource, area: PixelRect, maxSide: number,
): ImageData {
  const scale = Math.min(1, maxSide / Math.max(area.width, area.height))
  const width = Math.max(1, Math.round(area.width * scale)), height = Math.max(1, Math.round(area.height * scale))
  const { canvas } = context
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  context.drawImage(source, area.x, area.y, area.width, area.height, 0, 0, width, height)
  return context.getImageData(0, 0, width, height)
}

export async function readScannerPhoto(file: File): Promise<ImageData> {
  await inspectLabelPhoto(file)
  const url = URL.createObjectURL(file)
  const image = new Image()
  const canvas = document.createElement('canvas')
  try {
    image.src = url
    await image.decode()
    const context = canvas.getContext('2d', { willReadFrequently:true })
    if (!context || !image.naturalWidth || !image.naturalHeight) throw new PhotoFailure('imageRead','Не удалось открыть фото.')
    return drawPixels(context, image, fullArea(image.naturalWidth,image.naturalHeight), 2400)
  } finally {
    canvas.width = canvas.height = 0
    URL.revokeObjectURL(url)
  }
}

type FrameIdentity={kind:'presented';number:number;time:number}|{kind:'clock';time:number}
function frameIdentity(video:HTMLVideoElement,metadata?:VideoFrameCallbackMetadata):FrameIdentity|undefined{
  if(metadata){
    if(Number.isSafeInteger(metadata.presentedFrames)&&metadata.presentedFrames>=0&&Number.isFinite(metadata.mediaTime)&&metadata.mediaTime>=0)
      return {kind:'presented',number:metadata.presentedFrames,time:metadata.mediaTime}
    return
  }
  // A timeout can decode raw pixels, but must not claim a new presented
  // frame when the browser supports rVFC and did not deliver metadata.
  if(typeof video.requestVideoFrameCallback!=='function'&&Number.isFinite(video.currentTime)&&video.currentTime>=0)
    return {kind:'clock',time:video.currentTime}
}
function newerFrame(previous:FrameIdentity,next:FrameIdentity):boolean{
  if(previous.kind==='presented'&&next.kind==='presented')
    return next.number>previous.number&&next.time>previous.time
  return previous.kind==='clock'&&next.kind==='clock'&&next.time>previous.time
}

interface FrameLoop {
  video: HTMLVideoElement
  guide(): HTMLElement | null
  /** CSS object-fit of the preview supplied by its owner. */
  fit?: 'contain'|'cover'
  decoder: ScannerDecoder
  isCurrent(): boolean
  onDetection(detection: ScannerDetection): void
  onError(): void
  /** Optional downstream visual recognition. The consumer can decline the
   * frame without allocating another full-sized image buffer. */
  wantsClearFrame?(): boolean
  /** A fresh, full visible frame that has already passed code detection. */
  onClearFrame?(pixels: ImageData): void
  /** Even a first, unconfirmed enhanced hit takes priority over visual
   * recognition. This does not change the barcode acceptance contract. */
  onCodeEvidence?(): void
}

export function scanLiveFrames({ video, guide, fit='contain', decoder, isCurrent, onDetection, onError, wantsClearFrame, onClearFrame, onCodeEvidence }: FrameLoop): () => void {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { willReadFrequently:true })
  if (!context) throw new Error('Canvas unavailable')
  let stopped = false
  let wakeGeneration=0
  let running=false
  let attempt = 0
  let enhancedEvidence:{key:string;frame:FrameIdentity}|undefined
  let lastCheckedFrame:FrameIdentity|undefined
  let lastPlaybackSample:{frames:number;time:number}|undefined
  // Some mobile browsers expose requestVideoFrameCallback but intermittently
  // omit callbacks. A timeout may supply food only with independent proof
  // that a new presented frame and media clock have both advanced.
  function playbackAdvanced():boolean{
    try{
      const quality=video.getVideoPlaybackQuality?.()
      const frames=quality===undefined?NaN:quality.totalVideoFrames-quality.droppedVideoFrames
      const time=video.currentTime
      if(!Number.isSafeInteger(frames)||frames<0||!Number.isFinite(time)||time<0)return false
      const previous=lastPlaybackSample
      if(!previous||frames>=previous.frames&&time>=previous.time)lastPlaybackSample={frames,time}
      return Boolean(previous&&frames>previous.frames&&time>previous.time)
    }catch{return false}
  }
  let delayTimer: number | undefined
  let wakeTimer: number | undefined
  let videoFrame: number | undefined
  let animationFrame: number | undefined

  function clearWake() {
    if (videoFrame !== undefined) video.cancelVideoFrameCallback?.(videoFrame)
    if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame)
    if (wakeTimer !== undefined) window.clearTimeout(wakeTimer)
    videoFrame = animationFrame = wakeTimer = undefined
  }

  function expectFrame() {
    if (stopped || running || !isCurrent()) return
    const token=++wakeGeneration
    const callback=()=>wake(token)
    if (typeof video.requestVideoFrameCallback === 'function') videoFrame = video.requestVideoFrameCallback((_now,metadata)=>wake(token,metadata))
    else animationFrame = window.requestAnimationFrame(callback)
    // A static or stalled stream need not emit another frame callback.
    wakeTimer = window.setTimeout(callback, 145)
  }

  function wake(token:number,metadata?:VideoFrameCallbackMetadata) {
    if(stopped||running||token!==wakeGeneration||!isCurrent())return
    ++wakeGeneration
    clearWake()
    void decode(metadata)
  }

  async function decode(metadata?:VideoFrameCallbackMetadata) {
    if (stopped || running || !isCurrent() || !context) return
    running=true
    const started = performance.now()
    try {
      const width = video.videoWidth, height = video.videoHeight
      // Cover crops the sensor. A periodic full scan must cover the entire
      // visible preview, not the invisible strips on either side of it.
      const preview=fit==='cover'?video.getBoundingClientRect():undefined
      const previewVisible=!preview||(Number.isFinite(preview.width)&&Number.isFinite(preview.height)&&preview.width>0&&preview.height>0)
      if (video.readyState >= 2 && width && height && previewVisible) {
        const reticle = guide()
        const full = attempt % 3 === 2 || !reticle
        const visible=preview?scannerRegion(preview,preview,width,height,fit):fullArea(width,height)
        const region = full ? visible : clipToVisible(scannerRegion(preview??video.getBoundingClientRect(),reticle.getBoundingClientRect(),width,height,fit),visible)
        const maxSide = full && attempt % 6 === 2 ? 1280 : 1920
        attempt++
        const frame=frameIdentity(video,metadata)
        // A timeout without metadata, a repeated presentation, or a clock
        // that has moved backwards cannot establish a new clean frame.
        const fresh=Boolean(frame&&(!lastCheckedFrame||newerFrame(lastCheckedFrame,frame)))
        if(fresh)lastCheckedFrame=frame
        const advanced=playbackAdvanced()
        const freshFood=fresh||(!metadata&&advanced)
        const detected = await decoder.decode(drawPixels(context, video, region, maxSide))
        if (!stopped && isCurrent()) {
          if(detected.results.length||detected.unsupported){
            // Notify the optional background consumer even when an enhanced
            // candidate still needs a second presentation for acceptance.
            try{void Promise.resolve(onCodeEvidence?.()).catch(()=>{})}catch{/* Keep the code loop running. */}
          }
          if(stopped||!isCurrent())return
          if(detected.enhanced&&detected.results.length){
            const key=detected.results.map(scannerResultKey).sort().join('|')
            if(enhancedEvidence?.key!==key)enhancedEvidence=undefined
            if(frame){
              if(!enhancedEvidence)enhancedEvidence={key,frame}
              else if(newerFrame(enhancedEvidence.frame,frame)){
                enhancedEvidence={key,frame}
                onDetection(detected)
              }
            }
          }else{
            enhancedEvidence=undefined
            onDetection(detected)
            if(full&&freshFood&&!detected.results.length&&!detected.unsupported&&!detected.enhanced&&onClearFrame&&!stopped&&isCurrent()){
              // decode() transfers the first ImageData buffer to its worker.
              // The canvas still contains exactly those pixels, and no other
              // draw can run until this iteration completes. Re-read it only
              // when the consumer can use a sample; never capture a later
              // video frame, and never wait for downstream inference.
              try{
                if((wantsClearFrame?.()??true)&&!stopped&&isCurrent()){
                  const pixels=context.getImageData(0,0,canvas.width,canvas.height)
                  void Promise.resolve(onClearFrame(pixels)).catch(()=>{})
                }
              }catch{/* Optional food inference must not interrupt decoding. */}
            }
          }
        }
      }
    } catch {
      if (!stopped && isCurrent()) onError()
      return
    } finally {running=false}
    if (!stopped && isCurrent()) {
      const elapsed = performance.now() - started
      // All work for this frame has finished before scheduling the next one.
      delayTimer = window.setTimeout(expectFrame, Math.max(0, Math.min(240, Math.max(105, elapsed*1.2))-elapsed))
    }
  }

  expectFrame()
  return () => {
    stopped = true
    ++wakeGeneration
    if (delayTimer !== undefined) window.clearTimeout(delayTimer)
    clearWake()
    canvas.width = canvas.height = 0
  }
}
