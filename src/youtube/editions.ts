import { db } from '../db'
import type { Lesson, Line } from '../lesson'

export function canProofread(lesson: Lesson) {
  return (
    lesson.id.startsWith('yt:') &&
    lesson.source === 'auto' &&
    (!lesson.language || /^ja(?:[-_]|$)/i.test(lesson.language)) &&
    lesson.lines.length > 0 &&
    lesson.lines.every((line) => line.ja.trim())
  )
}

// A request can finish after another view imported captions, applied a
// translation, or switched editions. Commit only the preview the reader saw.
function editEdition(base: Lesson, change: (current: Lesson) => Lesson, signal?: AbortSignal) {
  return db.transaction('rw', db.lessons, async () => {
    const current = await db.lessons.get(base.id)
    signal?.throwIfAborted()
    if (
      !current ||
      !canProofread(current) ||
      current.source !== base.source ||
      current.updated !== base.updated ||
      JSON.stringify(current.lines) !== JSON.stringify(base.lines) ||
      JSON.stringify(current.proofread) !== JSON.stringify(base.proofread)
    )
      throw new Error('字幕已变更，请在当前版本上重试。')
    const next = change(current)
    next.updated = Math.max(Date.now(), current.updated + 1)
    await db.lessons.put(next)
    signal?.throwIfAborted()
    return next
  })
}

export function saveEdition(base: Lesson, lines: Line[], signal: AbortSignal) {
  return editEdition(
    base,
    (current) => {
      if (!lines.length || lines.some((line) => !line.ja.trim()))
        throw new Error('校对结果为空，已保留原字幕。')
      const original = current.proofread?.active ? current.proofread.alternate : current.lines
      return { ...current, lines, proofread: { active: true, alternate: original } }
    },
    signal,
  )
}

export function toggleEdition(base: Lesson) {
  return editEdition(base, (current) => {
    const other = current.proofread
    if (!other?.alternate.length) throw new Error('还没有可切换的校对版。')
    return {
      ...current,
      lines: other.alternate,
      proofread: { active: !other.active, alternate: current.lines },
    }
  })
}
