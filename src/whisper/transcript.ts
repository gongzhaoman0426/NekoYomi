import { align, type Lesson, type Line } from '../lesson'
import type { Cue } from '../bilibili'
import { db } from '../db'
import { canProofread } from '../youtube/editions'
import type { AudioRange } from '../native'
import { repetitionRanges } from './repetition.mjs'

export function canTranscribe(lesson: Lesson) {
  return (
    lesson.source === 'translated' ||
    (lesson.source === 'whisper' && lesson.whisperMode === 'playback') ||
    !lesson.lines.some((line) => line.ja.trim())
  )
}

// At faster playback speeds a second of tab audio can span several video seconds.
export function videoCues(cues: Cue[], chunk: { pcm: string; start: number; end: number }): Cue[] {
  const { start, end, pcm } = chunk
  const bytes = (pcm.length / 4) * 3 - (pcm.endsWith('==') ? 2 : pcm.endsWith('=') ? 1 : 0)
  if (!bytes || start < 0 || !(end > start) || !Number.isFinite(end)) return []
  const scale = ((end - start) * 32000) / bytes
  const stamp = (value: number) => Math.round(Math.min(end, start + value * scale) * 1000) / 1000
  return cues
    .map((c) => ({ start: stamp(c.start), end: stamp(c.end), text: c.text }))
    .filter((c) => c.end > c.start)
}

const key = (line: Line) => JSON.stringify([line.start, line.end, line.ja])

// Expand a loop to nearby complete utterances so there is context to recover
// missing speech, without changing the rest of the episode.
export function repairRanges(lesson: Lesson): AudioRange[] {
  if (lesson.source !== 'whisper') return []
  const lines = lesson.lines
  const loops = repetitionRanges(lines.map(({ start, end, ja }) => ({ start, end, text: ja })))
  const selected: AudioRange[] = []
  for (const loop of loops) {
    const affected = lines.filter((line) => line.end > loop.start - 8 && line.start < loop.end + 10)
    if (!affected.length) continue
    const start = affected[0]!.start
    const end = affected.at(-1)!.end
    const prev = selected.at(-1)
    if (prev && start <= prev.end) prev.end = Math.max(prev.end, end)
    else selected.push({ start, end })
  }
  return selected
}

// Replaying a sentence should neither duplicate it nor discard its translation.
// Keep previously recognized spans and insert new material in chronological order.
function mergeClips(existing: Line[], incoming: Cue[]) {
  const rows = existing.map(({ start, end, ja }) => ({ start, end, text: ja }))
  for (const cue of incoming) {
    if (
      rows.some((prev) => {
        const overlap = Math.min(prev.end, cue.end) - Math.max(prev.start, cue.start)
        return (
          overlap > 0 &&
          (prev.text === cue.text || overlap >= 0.5 * Math.min(prev.end - prev.start, cue.end - cue.start))
        )
      })
    )
      continue
    rows.push(cue)
  }
  return rows.sort((a, b) => a.start - b.start)
}

export function withTranscript(
  lesson: Lesson,
  cues: Cue[],
  mode: 'episode' | 'playback',
  replacement?: AudioRange[] | 'all',
): Lesson {
  const replace = replacement && mode === 'episode' && lesson.source === 'whisper'
  if (!replace && !canTranscribe(lesson)) throw new Error('本集已有日语字幕，已保留现有内容。')
  if (!cues.length) throw new Error('没有识别到日语台词，请确认正在播放日语原声。')
  const prior = lesson.source === 'whisper' ? lesson.lines : []
  const repair = replace && Array.isArray(replacement)
  let track = mode === 'episode' ? cues : mergeClips(prior, cues)
  if (repair) {
    const inside = (cue: Cue, r: AudioRange) => cue.start >= r.start && cue.end <= r.end
    if (
      !replacement.length ||
      cues.some((cue) => !replacement.some((r) => inside(cue, r))) ||
      replacement.some((r) => !cues.some((cue) => inside(cue, r))) ||
      repetitionRanges(cues).length
    ) {
      throw new Error('未能可靠地修复重复片段，已保留原字幕。可尝试重新转写整集。')
    }
    const keep = prior.filter((line) => !replacement.some((r) => line.end > r.start && line.start < r.end))
    track = [...cues, ...keep.map(({ start, end, ja }) => ({ start, end, text: ja }))].sort(
      (a, b) => a.start - b.start,
    )
  }
  const translations = new Map(prior.map((line) => [key(line), line.zh]))
  const lines = align(track, lesson.chinese ?? [])
  for (const line of lines) line.zh ||= translations.get(key(line)) ?? ''
  return {
    ...lesson,
    lines,
    source: 'whisper',
    whisperMode: repair ? lesson.whisperMode : mode,
    language: 'ja',
    updated: Math.max(Date.now(), lesson.updated + 1),
  }
}

export function saveTranscript(
  base: Lesson,
  cues: Cue[],
  mode: 'episode' | 'playback',
  signal: AbortSignal,
  replacement?: AudioRange[] | 'all',
) {
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(base.id)
    signal.throwIfAborted()
    if (
      replacement &&
      (base.source !== 'whisper' ||
        current?.source !== 'whisper' ||
        current.lines.length !== base.lines.length ||
        current.lines.some((line, i) => key(line) !== key(base.lines[i]!)))
    ) {
      throw new Error('转写期间字幕已变更，未覆盖现在的字幕。')
    }
    const next = withTranscript(current ?? base, cues, mode, replacement)
    await db.lessons.put(next)
    return next
  })
}

// Translation and recognition may complete in different extension documents.
// A delayed translation only owns the lines that were sent to ChatGPT.
export function saveVideoTranslation(base: Lesson, next: Lesson) {
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(base.id)
    if (canProofread(base) || current?.proofread) {
      // Each batch is based on the initial lesson. Keep translations from
      // earlier batches and never write a stale copy of the other edition.
      if (
        !current ||
        current.source !== base.source ||
        current.proofread?.active !== base.proofread?.active ||
        current.lines.length !== base.lines.length ||
        current.lines.some((line, i) => key(line) !== key(base.lines[i]!))
      )
        throw new Error('字幕版本已切换，请重新翻译。')
      const lines = current.lines.map((line, i) => {
        const translated = next.lines[i]
        if (line.zh || !translated?.zh || key(translated) !== key(line)) return line
        return { ...line, zh: translated.zh }
      })
      const saved = { ...current, lines, updated: Math.max(Date.now(), current.updated + 1) }
      await db.lessons.put(saved)
      return saved
    }
    if (!current || current.source !== 'whisper') {
      if (base.source === 'whisper') throw new Error('本集字幕已更新，请重新翻译。')
      await db.lessons.put(next)
      return next
    }
    if (base.source !== 'whisper') throw new Error('已切换到 Whisper 字幕，请重新翻译。')
    const amendments = new Map(next.lines.map((line) => [key(line), line.zh]))
    const lines = current.lines.map((line) => ({ ...line, zh: line.zh || amendments.get(key(line)) || '' }))
    const saved = { ...current, lines, updated: Math.max(Date.now(), current.updated + 1) }
    await db.lessons.put(saved)
    return saved
  })
}

// A correction applies to the exact sentence the reader opened. Keep an
// independent Chinese cue, but invalidate an AI translation of the old words.
export async function correctTranscript(id: string, original: Line, text: string) {
  const ja = text.trim()
  if (!ja || ja.length > 1000) throw new Error('请输入 1 到 1000 字的日语台词。')
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(id)
    if (current?.source !== 'whisper') throw new Error('当前字幕已切换，未修改。')
    const index = current.lines.findIndex((line) => key(line) === key(original))
    if (index < 0) throw new Error('这句字幕已经变更，请重新打开后再修改。')
    const lines = current.lines.slice()
    const translated = align(
      lines.map(({ start, end, ja }) => ({ start, end, text: ja })),
      current.chinese ?? [],
    )
    lines[index] = { ...lines[index]!, ja, zh: translated[index]?.zh ?? '' }
    const saved = { ...current, lines, updated: Math.max(Date.now(), current.updated + 1) }
    await db.lessons.put(saved)
    return saved
  })
}
