import type { Line } from '../lesson'

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })
type Glyph = { offset: number; raw: string; key: string }
type Timed = Glyph & { start: number; end: number }

function invalid(): never {
  throw new Error('断句结果与原字幕或时间轴不匹配。')
}

// Offsets from YouTube are UTF-16 positions. Count graphemes for timing so
// that, for instance, a half-width kana and its voicing mark stay together.
function glyphs(text: string): Glyph[] {
  const result: Glyph[] = []
  for (const { index, segment } of segmenter.segment(text)) {
    const key = segment.normalize('NFKC')
    // Keep numeric separators (3.14, 12:30) and the Japanese long vowel mark.
    const numeric =
      /^[.,:]$/.test(key) &&
      /[0-9０-９]/.test(text[index - 1] ?? '') &&
      /[0-9０-９]/.test(text[index + segment.length] ?? '')
    if (!numeric && /^[\s\u200b。、「」『』“”‘’"()!?.,:;]+$/u.test(key)) continue
    result.push({ offset: index, raw: segment, key })
  }
  return result
}

// Interpolate only inside one original cue, between reliable word boundaries.
// End and start are separate so splitting at a cue gap preserves its silence.
function timed(line: Line): Timed[] {
  const parts = glyphs(line.ja)
  const times = [line.start]
  function fill(to: number, time: number) {
    const from = times.length - 1
    const start = times[from]!
    if (to <= from || time <= start) return
    for (let i = from + 1; i < to; i++) times.push(start + ((time - start) * (i - from)) / (to - from))
    times.push(time)
  }
  let at = 0
  for (const { offset, time } of line.anchors ?? []) {
    if (
      !Number.isInteger(offset) ||
      offset <= 0 ||
      offset >= line.ja.length ||
      !Number.isFinite(time) ||
      !(time > times.at(-1)! && time < line.end)
    )
      continue
    while (at < parts.length && parts[at]!.offset < offset) at++
    if (at > 0 && at < parts.length && parts[at - 1]!.offset + parts[at - 1]!.raw.length <= offset)
      fill(at, time)
  }
  fill(parts.length, line.end)
  return parts.map((part, i) => ({ ...part, start: times[i]!, end: times[i + 1]! }))
}

// If a long batch loses a hesitation, put it back verbatim. Do not skip
// arbitrary mismatches, even when an edit-distance score would be high.
function hesitation(source: Timed[], cursor: number, next: string) {
  let token = ''
  for (let i = cursor; i < cursor + 4 && source[i]; i++) {
    token += source[i]!.key
    if (source[i + 1]?.key === next && /^(?:えー+と?|えっと|あのー+|あー+|うーん|まあ)$/.test(token))
      return i + 1
  }
  return invalid()
}

// The model supplies only punctuation, whitespace and sentence boundaries.
// Always take the spoken characters and all timings from the original track.
export function reflow(input: Line[], sentences: string[]): Line[] {
  if (!input.length || !sentences.length) invalid()
  const source: Timed[] = []
  let previous = 0
  for (const line of input) {
    if (
      !Number.isFinite(line.start) ||
      !Number.isFinite(line.end) ||
      !(line.start >= previous && line.end > line.start)
    )
      invalid()
    source.push(...timed(line))
    previous = line.end
  }
  if (sentences.length > source.length) invalid()
  let cursor = 0,
    restored = 0
  const lines = sentences.map((sentence) => {
    const text = sentence.trim().replace(/\s+/g, ' ')
    const parts = glyphs(text)
    if (!parts.length || text.length > parts.length * 4 + 4) invalid()
    const first = cursor
    let ja = '',
      after = 0
    for (const part of parts) {
      ja += text.slice(after, part.offset)
      if (source[cursor]?.key !== part.key) {
        const match = hesitation(source, cursor, part.key)
        restored += match - cursor
        if (restored > source.length * 0.03) invalid()
        while (cursor < match) ja += source[cursor++]!.raw
        ja += '、'
      }
      ja += source[cursor++]!.raw
      after = part.offset + part.raw.length
    }
    for (let i = first + 1; i < cursor; i++) {
      if (source[i]!.start - source[i - 1]!.end > 2) invalid()
    }
    const start = source[first]!.start
    const end = source[cursor - 1]!.end
    if (!(end > start)) invalid()
    return { start, end, ja: ja + text.slice(after), zh: '' }
  })
  if (cursor !== source.length) invalid()
  // A punctuation-only cue can precede the first word or follow the last one.
  if (source[0]!.start - input[0]!.start > 2 || input.at(-1)!.end - source.at(-1)!.end > 2) invalid()
  lines[0]!.start = input[0]!.start
  lines.at(-1)!.end = input.at(-1)!.end
  return lines
}
