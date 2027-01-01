import {createTranslator} from '../../i18n/translate'
import type {Translate} from '../../i18n/types'
export interface CameraChoice {
  deviceId: string
  label: string
}

/** Localize only documented generic label wording. Numbers are the actual
 * label's numbers, not device IDs or guessed focal lengths. Unknown vendor
 * descriptions stay unchanged so the user can recognize their own device. */
export function cameraChoiceLabels(choices: readonly CameraChoice[],t:Translate=createTranslator('ru')): string[] {
  const labels=choices.map((choice,index)=>{
    const original=choice.label.trim()
    const generic=/^camera(?:2)?\s+(\d+)\s*,?\s*facing\s+(front|back)$/i.exec(original)
    if(generic)return t(generic[2]!.toLowerCase()==='front'?'ocr.camera.frontNumber':'ocr.camera.rearNumber',{number:generic[1]!})
    const numbered=/^camera\s+(\d+)$/i.exec(original)
    if(numbered)return t('ocr.camera.number',{number:numbered[1]!})
    if(/^front camera$/i.test(original))return t('ocr.camera.front')
    if(/^(?:back|rear) camera$/i.test(original))return t('ocr.camera.rear')
    return original||t('ocr.camera.option',{count:index+1})
  })
  return labels.map((label,index)=>labels.filter(other=>other===label).length===1
    ? label : t('ocr.camera.duplicate',{label,count:index+1}))
}

/** Only explicit, unambiguous rear-main labels outrank browser selection.
 * Never infer focal length from device IDs, enumeration order or resolution. */
export function rearMainRank(label: string): number {
  const text = label.toLowerCase().replace(/[_–—-]/g, ' ')
  // A stated magnification other than 1x is explicit evidence that this
  // label is not a standard view, regardless of other words in the label.
  const magnifications = [...text.matchAll(/(?:^|[^\d.,])(\d+(?:[.,]\d+)?)\s*[xх×](?![\p{L}\d])/gu)]
  if (magnifications.some(match => Number(match[1]!.replace(',', '.')) !== 1)) return 0
  if (/(?:ultra|super|extra)\s*wide|(?:ultra|super|extra)weit|ультра|сверхшир|сверх\s*широк|fisheye|fish\s*eye|рыбий глаз|\b0[.,]5\s*[xх×]?\b|\btele|телеоб|\bmacro|макро|\bfront|\bselfie|\buser\b|фронт|передн|\bdual\b|\btriple\b|\bvirtual\b|двойн|тройн|виртуальн/.test(text)) return 0
  if (!/\b(back|rear|environment)\b|задн|тылов/.test(text)) return 0
  if (/\b(main|standard|primary)\b|основн|стандартн|\b1[.,]0\s*[xх×]|\b1\s*[xх×]/.test(text)) return 2
  if (/\bwide\b|широкоугольн/.test(text)) return 1
  return 0
}

export function preferredRearCamera(
  choices: readonly CameraChoice[], currentId: string, currentLabel: string,
): string | undefined {
  const currentRank = rearMainRank(currentLabel || choices.find(choice => choice.deviceId === currentId)?.label || '')
  const ranked = choices.map(choice => ({ ...choice, rank: rearMainRank(choice.label) }))
  const highest = Math.max(0, ...ranked.map(choice => choice.rank))
  const best = ranked.filter(choice => choice.rank === highest)
  if (highest <= currentRank || best.length !== 1 || best[0]!.deviceId === currentId) return undefined
  // Missing device ID is common on privacy-restricted browsers. If the label
  // is equal, avoid reopening what may already be the same camera.
  if (!currentId && currentLabel === best[0]!.label) return undefined
  return best[0]!.deviceId
}

export async function listCameras(mediaDevices: MediaDevices): Promise<CameraChoice[]> {
  try {
    const devices = await mediaDevices.enumerateDevices()
    const unique = new Map<string, CameraChoice>()
    for (const device of devices) {
      if (device.kind === 'videoinput' && device.deviceId && !unique.has(device.deviceId)) {
        unique.set(device.deviceId, { deviceId:device.deviceId, label:device.label })
      }
    }
    return [...unique.values()]
  } catch { return [] }
}

/** Optional browser control, not proof of a particular physical lens. */
export async function requestOneX(track: MediaStreamTrack): Promise<void> {
  try {
    const caps = track.getCapabilities?.() as (MediaTrackCapabilities & {zoom?: {min:number;max:number}}) | undefined
    const zoom = caps?.zoom
    if (!zoom || !Number.isFinite(zoom.min) || !Number.isFinite(zoom.max) || zoom.min > 1 || zoom.max < 1) return
    const settings = track.getSettings?.() as (MediaTrackSettings & {zoom?:number}) | undefined
    if (settings?.zoom === 1) return
    const constraint: MediaTrackConstraintSet & {zoom:number} = {zoom:1}
    await track.applyConstraints({advanced:[constraint]})
  } catch { /* A browser may expose zoom but refuse the optional request. */ }
}

type ScannerTrackControls = MediaTrackCapabilities & {
  torch?: boolean
  focusMode?: string[]
  zoom?: { min:number; max:number; step:number }
}

export function getScannerTrackControls(track: MediaStreamTrack): ScannerTrackControls {
  try { return (track.getCapabilities?.() ?? {}) as ScannerTrackControls }
  catch { return {} }
}

export function applyScannerTrackControls(
  track: MediaStreamTrack, changes: { torch?:boolean; zoom?:number; focusMode?:string },
): Promise<void> {
  const constraint: MediaTrackConstraintSet & typeof changes = changes
  return track.applyConstraints({ advanced:[constraint] })
}
