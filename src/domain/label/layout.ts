/** OCR coordinates are in pixels of the oriented original photo. */
export interface LabelBlock {
  id: string
  text: string
  polygon?: { x: number; y: number }[]
  score?: number
}

export interface LabelFrame {
  id: string
  kind: 'front' | 'nutrition' | 'composition' | 'other'
  text: string
  blocks?: LabelBlock[]
  lines?: LabelBlock[]
}

interface Box { left: number; right: number; top: number; bottom: number }
interface PositionedBlock extends Box { block: LabelBlock }
interface Span extends PositionedBlock { start: number; end: number }

export interface LabelRow {
  text: string
  rawText: string
  blockIds: string[]
  spans: Span[]
}

export function normalizeLabelText(text: string): string {
  return text.normalize('NFKC').replace(/\r\n?/g, '\n').replace(/[\u00a0\u202f]/g, ' ')
}

function position(block: LabelBlock): PositionedBlock | null {
  const polygon = block.polygon
  if (!polygon || polygon.length < 3 || polygon.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return null
  const x = polygon.map(point => point.x)
  const y = polygon.map(point => point.y)
  const box = {left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y)}
  return box.left < box.right && box.top < box.bottom ? {block, ...box} : null
}

function centerY(box: Box) { return (box.top + box.bottom) / 2 }

function geometricalRows(words: PositionedBlock[]): LabelRow[] {
  const groups: { center: number; height: number; words: PositionedBlock[] }[] = []
  for (const word of words.sort((a, b) => centerY(a) - centerY(b) || a.left - b.left)) {
    const center = centerY(word)
    const height = word.bottom - word.top
    const group = groups.at(-1)
    if (group && Math.abs(center - group.center) <= Math.min(height, group.height) * 0.6) {
      group.words.push(word)
    } else {
      groups.push({center, height, words: [word]})
    }
  }
  return groups.map(group => {
    const ordered = group.words.sort((a, b) => a.left - b.left)
    const parts: string[] = []
    const spans: Span[] = []
    let offset = 0
    for (const word of ordered) {
      const part = normalizeLabelText(word.block.text).trim()
      spans.push({...word, start: offset, end: offset + part.length})
      parts.push(part)
      offset += part.length + 1
    }
    return {
      text: parts.join(' '),
      rawText: ordered.map(word => word.block.text.trim()).join(' '),
      blockIds: ordered.map(word => word.block.id),
      spans,
    }
  })
}

export function labelRows(frame: LabelFrame): LabelRow[] {
  const blocks = frame.blocks?.filter(block => block.text.trim()) ?? []
  const positions = blocks.map(position)
  if (positions.length && positions.every(box => box !== null)) return geometricalRows(positions)

  const lines = frame.lines ?? blocks
  return frame.text.replace(/\r\n?/g, '\n').split('\n').flatMap(rawText => {
    const text = normalizeLabelText(rawText).trim()
    if (!text) return []
    const blockIds = lines.filter(line => normalizeLabelText(line.text).trim() === text).map(line => line.id)
    return [{text, rawText: rawText.trim(), blockIds, spans: []}]
  })
}

/** Interpolate within a text block to estimate a token's horizontal position. */
export function horizontalCenter(row: LabelRow, start: number, end: number): number | undefined {
  const spans = row.spans.filter(span => span.end > start && span.start < end)
  if (!spans.length) return undefined
  const first = spans[0]!
  const last = spans[spans.length - 1]!
  const at = (span: Span, index: number) => span.left +
    (Math.max(span.start, Math.min(span.end, index)) - span.start) / (span.end - span.start) * (span.right - span.left)
  return (at(first, start) + at(last, end)) / 2
}

export function rowEvidence(rows: LabelRow[]) {
  return {
    rawText: [...new Set(rows)].map(row => row.rawText).join('\n'),
    blockIds: [...new Set(rows.flatMap(row => row.blockIds))],
  }
}
