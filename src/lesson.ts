import type { BiliVideo, Cue } from './bilibili'
import station from './station.json'

export type Line = {
  start: number
  end: number
  ja: string
  zh: string
  other?: string
  anchors?: Cue['anchors']
}
export type Lesson = {
  id: string
  title: string
  url?: string
  lines: Line[]
  source: 'demo' | 'official' | 'auto' | 'import' | 'article' | 'community' | 'translated' | 'whisper'
  whisperMode?: 'episode' | 'playback'
  // lines is always the edition used by the reader and chat. The other
  // edition keeps its own original timestamps, anchors and translations.
  proofread?: { active: boolean; alternate: Line[] }
  community?: { folder: string; file: string; offset: number; translations?: Record<number, string> }
  // A Chinese track can have a very different number of cues.
  chinese?: Cue[]
  language?: string
  updated: number
}

export const sample: Lesson = {
  id: 'demo',
  title: '海辺の駅で',
  lines: station,
  source: 'demo',
  updated: 0,
}

export function clock(seconds: number) {
  const n = Math.max(0, Math.floor(seconds || 0))
  return [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':')
}

export function align(ja: Cue[], zh: Cue[], fallback: Cue[] = []): Line[] {
  if (!ja.length) {
    if (zh.length) return zh.map(({ start, end, text }) => ({ start, end, ja: '', zh: text }))
    return fallback.map(({ start, end, text }) => ({ start, end, ja: '', zh: '', other: text }))
  }
  const lines = ja.map(({ start, end, text, anchors }) => ({
    start,
    end,
    ja: text,
    zh: '',
    ...(anchors && { anchors }),
  }))
  // Assign each Chinese cue once, preserving order for split sentences.
  let left = 0
  for (const cue of zh) {
    while (left < lines.length && lines[left]!.end <= cue.start - 0.45) left++
    let best = -1,
      overlap = -0.45
    for (let i = left; i < lines.length && lines[i]!.start < cue.end + 0.45; i++) {
      const line = lines[i]!
      const score = Math.min(line.end, cue.end) - Math.max(line.start, cue.start)
      if (score > overlap) {
        best = i
        overlap = score
      }
    }
    if (best >= 0) lines[best]!.zh = [lines[best]!.zh, cue.text].filter(Boolean).join(' ')
  }
  return lines
}

export function fromVideo(video: BiliVideo, cached?: Lesson): Lesson {
  const lines = align(video.ja, video.zh, video.fallback)
  const now = Math.max(Date.now(), cached?.id === video.id ? cached.updated + 1 : 0)
  if (cached?.id === video.id) {
    // A transcript and the player's CC response can have very different
    // boundaries for the same ASR. Only a real Japanese human track replaces
    // a saved pair of editions, even when viewing the original.
    if (
      !lines.length ||
      (cached.proofread && video.auto) ||
      (cached.source === 'import' && cached.lines.some((l) => l.ja)) ||
      (!video.ja.length && cached.lines.some((l) => l.ja) && cached.source !== 'translated') ||
      (video.auto && cached.source === 'official' && cached.lines.some((l) => l.ja))
    ) {
      if (video.zh.length && cached.lines.every((l) => l.ja)) {
        const syncChinese = (rows: Line[]) => {
          const aligned = align(
            rows.map(({ start, end, ja }) => ({ start, end, text: ja })),
            video.zh,
          )
          return rows.map((line, i) => ({ ...line, zh: aligned[i]!.zh || line.zh }))
        }
        const updated = { ...cached, lines: syncChinese(cached.lines), chinese: video.zh, updated: now }
        if (cached.proofread) {
          updated.proofread = { ...cached.proofread, alternate: syncChinese(cached.proofread.alternate) }
        }
        return updated
      }
      return { ...cached, updated: now }
    }
    // Reuse translations only when the source timing and text still match.
    const byTime = new Map(cached.lines.map((line) => [line.start, line]))
    for (const line of lines) {
      const old = byTime.get(line.start)
      if (!old) continue
      if (line.ja && line.ja === old.ja && !line.zh) line.zh = old.zh
      if (line.other && line.other === old.other) {
        line.zh = old.zh
        line.ja = old.ja
        continue
      }
      if (!line.ja && cached.source === 'translated' && line.zh && line.zh === old.zh) {
        line.ja = old.ja
      }
    }
  }
  return {
    id: video.id,
    title: video.title,
    url: video.url,
    lines,
    language: video.language,
    updated: now,
    chinese: video.zh.length ? video.zh : undefined,
    ...(video.community && { community: video.community }),
    source: video.community
      ? 'community'
      : !video.ja.length && lines.some((l) => l.ja)
        ? 'translated'
        : video.auto
          ? 'auto'
          : 'official',
  }
}

function timeValue(raw: string) {
  return raw
    .replace(',', '.')
    .split(':')
    .reduce((v, n) => v * 60 + Number(n), 0)
}

function clean(text: string) {
  return text
    .replace(/<rt\b[^>]*>.*?<\/rt>/gi, '')
    .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim()
}

export function parseCaptions(input: string): Cue[] {
  const raw = input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (!raw) return []
  const result: Cue[] = []
  function add(start: number, end: number, content: string) {
    const text = clean(content)
    if (text && Number.isFinite(start) && start >= 0 && Number.isFinite(end) && end > start)
      result.push({ start, end, text })
  }
  if (raw.startsWith('{')) {
    const list = JSON.parse(raw).body
    if (Array.isArray(list)) for (const c of list) add(Number(c.from), Number(c.to), String(c.content ?? ''))
  } else if (/^Dialogue:/im.test(raw)) {
    for (const line of raw.split('\n')) {
      if (!/^Dialogue:/i.test(line)) continue
      const fields = line.split(',')
      add(timeValue(fields[1] ?? ''), timeValue(fields[2] ?? ''), fields.slice(9).join(','))
    }
  } else if (raw.includes('-->')) {
    const timing = /^\s*((?:\d+:)?\d+:\d+(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d+:\d+(?:[.,]\d+)?)[^\n]*$/
    const rows = raw.split('\n')
    for (let i = 0; i < rows.length; i++) {
      const match = rows[i]!.match(timing)
      if (!match) continue
      const content: string[] = []
      while (
        rows[i + 1]?.trim() &&
        !timing.test(rows[i + 1]!) &&
        !(/^\d+$/.test(rows[i + 1]!) && timing.test(rows[i + 2] ?? ''))
      )
        content.push(rows[++i]!)
      add(timeValue(match[1]!), timeValue(match[2]!), content.join('\n'))
    }
  } else {
    raw
      .split('\n')
      .filter((s) => s.trim())
      .forEach((s, i) => add(i * 4, i * 4 + 4, s))
  }
  return result.sort((a, b) => a.start - b.start)
}

export function currentLine(lines: Line[], time: number) {
  let lo = 0,
    hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid]!.start <= time) lo = mid + 1
    else hi = mid
  }
  return Math.max(0, lo - 1)
}
