import { describe, expect, it } from 'vitest'
import {
  initialTransform, inspectLabelPhoto, labelFrameGeometry, mapFramePointToSource,
  mapLabelSourcePointToFrame, type PictureTransform,
} from './image-preparation'
import { analyzeLabelQuality } from './image-quality'

function pngHeader(width: number, height: number) {
  const bytes = new DataView(new ArrayBuffer(24))
  bytes.setUint32(0, 0x89504e47)
  bytes.setUint32(4, 0x0d0a1a0a)
  bytes.setUint32(8, 13)
  bytes.setUint32(12, 0x49484452)
  bytes.setUint32(16, width)
  bytes.setUint32(20, height)
  return new File([bytes.buffer], 'label.png', { type: 'image/png' })
}

function pixels(width: number, height: number, gray: (x: number, y: number) => number): ImageData {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      data.fill(gray(x, y), offset, offset + 3)
      data[offset + 3] = 255
    }
  }
  return { data, width, height, colorSpace: 'srgb' }
}

describe('label photo limits', () => {
  it('accepts supported header dimensions and rejects huge or disguised inputs prior to decode', async () => {
    await expect(inspectLabelPhoto(pngHeader(4032, 3024))).resolves.toEqual({ width: 4032, height: 3024 })
    await expect(inspectLabelPhoto(pngHeader(8000, 8000))).rejects.toThrow('Слишком большое разрешение')
    await expect(inspectLabelPhoto(new File(['not a picture'], 'fake.png', { type: 'image/png' }))).rejects.toThrow('Не удалось прочитать фото')
  })

  it('reads progressive JPEG dimensions before browser EXIF correction', async () => {
    const bytes = [0xff, 0xd8, 0xff, 0xe1, 0, 4, 8, 8, 0xff, 0xc2, 0, 8, 8, 7, 0x80, 10, 0, 3]
    await expect(inspectLabelPhoto(new File([Uint8Array.from(bytes)], 'label.jpg', { type: 'image/jpeg' }))).resolves.toEqual({ width: 2560, height: 1920 })
    bytes[15] = 0x40
    await expect(inspectLabelPhoto(new File([Uint8Array.from(bytes)], 'label.jpg', { type: 'image/jpeg' }))).rejects.toThrow('Слишком большое разрешение')
  })

  it('reads a lossless WebP canvas header', async () => {
    const bytes = new DataView(new ArrayBuffer(25))
    bytes.setUint32(0, 0x52494646)
    bytes.setUint32(8, 0x57454250)
    bytes.setUint32(12, 0x5650384c)
    bytes.setUint8(20, 0x2f)
    bytes.setUint32(21, 2000 + (1000 << 14), true)
    await expect(inspectLabelPhoto(new File([bytes.buffer], 'label.webp', { type: 'image/webp' }))).resolves.toEqual({ width: 2001, height: 1001 })
  })
})

describe('label ROI geometry', () => {
  const crop = { left: .1, right: .2, top: .25, bottom: .1 }
  const corner = { x: 400, y: 750 }
  const rotations: Array<{ rotate: PictureTransform['rotate']; x: number; y: number }> = [
    { rotate: 0, x: 0, y: 0 },
    { rotate: 90, x: 1, y: 0 },
    { rotate: 180, x: 1, y: 1 },
    { rotate: 270, x: 0, y: 1 },
  ]
  it.each(rotations)('maps and inverts the translated and scaled ROI at $rotate°', ({ rotate, x, y }) => {
    const geometry = labelFrameGeometry(4000, 3000, { rotate, crop })
    expect(Math.max(geometry.frameWidth, geometry.frameHeight)).toBe(2400)
    const frame = mapLabelSourcePointToFrame(corner, geometry)
    expect(frame).toEqual({ x: geometry.frameWidth * x, y: geometry.frameHeight * y })
    expect(mapFramePointToSource(frame, geometry)).toEqual(corner)
    const fraction = { x: 974.5, y: 1523.8 }
    const restored = mapFramePointToSource(mapLabelSourcePointToFrame(fraction, geometry), geometry)
    expect(restored.x).toBeCloseTo(fraction.x, 8)
    expect(restored.y).toBeCloseTo(fraction.y, 8)
  })

  it('leaves a small original unscaled and rejects invalid crop bounds', () => {
    expect(labelFrameGeometry(32, 71, initialTransform())).toMatchObject({ frameWidth: 32, frameHeight: 71 })
    expect(() => labelFrameGeometry(32, 71, { rotate: 0, crop: { ...crop, left: .8 } })).toThrow('Слишком большое кадрирование')
  })

  it('allows a small offset label panel on an edge', () => {
    const geometry = labelFrameGeometry(1200, 900, { rotate: 90, crop: { left: .75, right: .15, top: .7, bottom: .1 } })
    expect(geometry).toMatchObject({ frameWidth: 180, frameHeight: 120 })
  })
})

describe('label quality guidance', () => {
  it('flags underexposure, overexposure and low available image detail', () => {
    expect(analyzeLabelQuality(pixels(32, 32, () => 10), 80).warnings).toEqual(['dark', 'small-detail'])
    expect(analyzeLabelQuality(pixels(32, 32, () => 255), 2200).warnings).toEqual(['overexposed'])
    expect(analyzeLabelQuality(pixels(32, 32, () => 130), 2200).warnings).toEqual(['blur'])
  })

  it('distinguishes a bright patch from a non-saturated high-contrast frame', () => {
    const contrast = (x: number, y: number) => (Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 110 : 170
    expect(analyzeLabelQuality(pixels(64, 64, contrast), 1240).warnings).toEqual([])
    expect(analyzeLabelQuality(pixels(64, 64, (x, y) => x < 32 && y < 16 ? 255 : contrast(x, y)), 1240).warnings).toEqual(['glare'])
  })

  it('does not flag a white label with visible dark lettering as overexposed', () => {
    const page = pixels(128, 128, (x, y) => x > 10 && x < 100 && y % 16 < 5 && x % 6 < 2 ? 18 : 255)
    expect(analyzeLabelQuality(page, 1240).warnings).toEqual([])
  })
})
