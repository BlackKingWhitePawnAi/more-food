import {PhotoFailure} from './photoFailure'
import { canvasLabelBlob, inspectLabelPhoto, validateLabelDimensions } from './image-preparation'

type OptionalTrackConstraints = MediaTrackConstraintSet & { focusMode?: string; torch?: boolean }
type OptionalTrackCapabilities = MediaTrackCapabilities & { focusMode?: string[]; torch?: boolean }

interface NativeImageCapture {
  takePhoto(): Promise<Blob>
}

function nativeImageCapture(): (new (track: MediaStreamTrack) => NativeImageCapture) | undefined {
  return (globalThis as typeof globalThis & { ImageCapture?: new (track: MediaStreamTrack) => NativeImageCapture }).ImageCapture
}

export function labelCameraConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: false,
    video: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  }
}

export function labelTorchAvailable(track: MediaStreamTrack): boolean {
  try {
    return (track.getCapabilities?.() as OptionalTrackCapabilities | undefined)?.torch === true
  } catch {
    return false
  }
}

export async function setLabelTorch(track: MediaStreamTrack, torch: boolean): Promise<void> {
  const constraint: OptionalTrackConstraints = { torch }
  await track.applyConstraints({ advanced: [constraint] })
}

export async function requestLabelContinuousFocus(track: MediaStreamTrack): Promise<void> {
  try {
    const caps = track.getCapabilities?.() as OptionalTrackCapabilities | undefined
    if (!caps?.focusMode?.includes('continuous')) return
    const constraint: OptionalTrackConstraints = { focusMode: 'continuous' }
    await track.applyConstraints({ advanced: [constraint] })
  } catch {
    // Optional on a device even when advertised.
  }
}

async function nativePhoto(track: MediaStreamTrack): Promise<Blob | undefined> {
  const ImageCapture = nativeImageCapture()
  if (!ImageCapture) return
  let timer: number | undefined
  try {
    const photo = await Promise.race([
      new ImageCapture(track).takePhoto(),
      new Promise<undefined>(resolve => { timer = window.setTimeout(resolve, 2200) }),
    ])
    if (photo?.size && ['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) return photo
  } catch {
    // Browser may expose ImageCapture while a particular camera rejects it.
  } finally {
    window.clearTimeout(timer)
  }
}

export async function takeLabelPhoto(
  track: MediaStreamTrack, video: HTMLVideoElement, current: () => boolean,
): Promise<File | undefined> {
  const native = await nativePhoto(track)
  if (!current()) return
  if (native) {
    const extension = native.type === 'image/png' ? 'png' : native.type === 'image/webp' ? 'webp' : 'jpg'
    const file = new File([native], 'Этикетка.' + extension, { type: native.type })
    try {
      await inspectLabelPhoto(file)
      return current() ? file : undefined
    } catch {
      // Some sensors return a still larger than the photo limit. Use the actual video frame.
    }
  }
  if (!current()) return
  const { videoWidth: width, videoHeight: height } = video
  if (video.readyState < 2 || !width || !height) throw new PhotoFailure('waitCamera','Подождите, пока появится изображение с камеры.')
  validateLabelDimensions(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const context = canvas.getContext('2d')
    if (!context) throw new PhotoFailure('saveFrame','Камера не смогла сохранить кадр. Снимите фото через системную камеру.')
    context.drawImage(video, 0, 0, width, height)
    const blob = await canvasLabelBlob(canvas, 'image/jpeg')
    return current() ? new File([blob], 'Этикетка.jpg', { type: blob.type }) : undefined
  } finally {
    canvas.width = canvas.height = 0
  }
}
