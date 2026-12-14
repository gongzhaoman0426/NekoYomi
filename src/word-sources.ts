import type { Word } from './db'

// Older words only have a title. Never merge them with an identified video,
// even if that video currently has the same title.
export function wordSourceKey(word: Word) {
  return word.lessonId ? 'id:' + word.lessonId : 'title:' + word.title
}

function sourceLabel({ lessonId, title }: Word) {
  const name = title.trim() || '未命名材料'
  if (!lessonId) return '旧记录 · ' + name
  if (lessonId.startsWith('yt:')) return 'YouTube · ' + name
  if (/^(?:BV\w+:\d+|av\d+:\d+|(?:ep|ss)\d+)$/.test(lessonId)) return 'B 站 · ' + name
  if (lessonId === 'demo') return '示例课 · ' + name
  if (lessonId.startsWith('archive:')) return '历史转写 · ' + name
  return (lessonId.startsWith('article:') ? '文章 · ' : '导入字幕 · ') + name
}

export type WordGroup = {
  key: string
  lessonId?: string
  label: string
  words: Word[]
  learning: number
}

export function indexWords(words: Iterable<Word>) {
  const all = [...words].sort((a, b) => b.added - a.added)
  const sources = new Map<string, WordGroup>()
  const labels = new Set<string>()
  const duplicates = new Set<string>()
  for (const word of all) {
    const key = wordSourceKey(word)
    let source = sources.get(key)
    if (!source) {
      const label = sourceLabel(word)
      if (labels.has(label)) duplicates.add(label)
      labels.add(label)
      source = { key, lessonId: word.lessonId, label, words: [], learning: 0 }
      sources.set(key, source)
    }
    source.words.push(word)
    if (word.status === 'learning') source.learning++
  }
  for (const source of sources.values()) {
    if (source.lessonId && duplicates.has(source.label)) source.label += ' · ' + source.lessonId
  }
  return { all, sources }
}
