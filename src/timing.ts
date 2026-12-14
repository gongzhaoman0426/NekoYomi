import { db } from './db'
import { align, type Lesson } from './lesson'

function seconds(n: number) {
  const ms = Math.round(n * 1000)
  if (!Number.isSafeInteger(ms)) throw new Error('请输入有效的秒数。')
  return ms / 1000
}

// Japanese lines already include the saved offset. Keeping negative starts
// lets a reset recover the beginning of the first cue without clipping it.
export function retime(lesson: Lesson, offset: number): Lesson {
  const info = lesson.community
  if (lesson.source !== 'community' || !info) throw new Error('当前字幕不支持时间校正。')
  offset = seconds(offset)
  const delta = offset - info.offset
  const lines = lesson.lines.map((line) => ({
    ...line,
    start: seconds(line.start + delta),
    end: seconds(line.end + delta),
  }))
  const community = { ...info, offset }
  if (lesson.chinese?.length) {
    const cues = (rows: Lesson['lines']) => rows.map(({ start, end, ja }) => ({ start, end, text: ja }))
    const before = align(cues(lesson.lines), lesson.chinese)
    const after = align(cues(lines), lesson.chinese)
    const translations = { ...info.translations }
    lines.forEach((line, i) => {
      // A generated translation belongs to its Japanese line. The independent
      // Chinese track stays on the video clock, even when the two overlap.
      if (line.zh && line.zh !== before[i]?.zh) translations[i] = line.zh
      line.zh = after[i]?.zh || translations[i] || ''
    })
    community.translations = translations
  }
  return { ...lesson, lines, community, updated: Math.max(Date.now(), lesson.updated + 1) }
}

// Another reader can finish a translation or change the offset while this
// one is open. Only edit the same track, using the most recent persisted copy.
function editTrack(base: Lesson, edit: (lesson: Lesson) => Lesson) {
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(base.id)
    if (
      !current?.community ||
      current.source !== 'community' ||
      current.community.file !== base.community?.file ||
      current.community.folder !== base.community.folder ||
      current.lines.length !== base.lines.length ||
      current.lines.some((line, i) => line.ja !== base.lines[i]!.ja)
    )
      throw new Error('字幕已切换，请在当前字幕上重试。')
    const saved = edit(current)
    await db.lessons.put(saved)
    return saved
  })
}

export function saveTiming(lesson: Lesson, offset: number) {
  return editTrack(lesson, (current) => retime(current, offset))
}

export function saveTranslations(base: Lesson, next: Lesson) {
  return editTrack(base, (current) => {
    const info = current.community!
    const translations = { ...info.translations }
    const lines = current.lines.map((line, i) => {
      const zh = next.lines[i]?.zh
      if (!zh || base.lines[i]?.zh) return line
      if (current.chinese?.length) translations[i] = zh
      return line.zh ? line : { ...line, zh }
    })
    return {
      ...current,
      lines,
      community: { ...info, translations },
      updated: Math.max(Date.now(), current.updated + 1),
    }
  })
}
