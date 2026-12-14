import type { Card, Grade } from 'ts-fsrs'
import { availableAt, newStudyCard } from './review-queue'
import { toHiragana } from 'wanakana'
import { db, nextReview } from './db'
import type { Lesson } from './lesson'
import { hasReadings, type CardReadings } from './japanese/card-readings'

export type GrammarDraft = CardReadings & {
  pattern: string
  patternRomaji?: string
  meaning: string
  formation: string
  usage: string
  quote: string
  translation: string
  example: string
  exampleZh: string
  level: string
  aliases?: string[]
}

export type GrammarCard = GrammarDraft &
  Card & {
    id: string
    lessonId: string
    title: string
    added: number
  }

// Only collapse known alternate spellings. Related forms such as てもいい,
// てはいけない, and てはならない keep separate entries.
const spellings = new Map([
  ['てる', 'ている'],
  ['てます', 'ている'],
  ['てた', 'ていた'],
  ['ちゃいけない', 'てはいけない'],
  ['じゃいけない', 'ではいけない'],
  ['ています', 'ている'],
  ['ちゃう', 'てしまう'],
  ['じゃう', 'でしまう'],
  ['とく', 'ておく'],
  ['なきゃ', 'なければ'],
  ['なくちゃ', 'なくては'],
  ['んだ', 'のだ'],
  ['んです', 'のだ'],
  ['のです', 'のだ'],
  ['て下さい', 'てください'],
  ['て居る', 'ている'],
  ['て良い', 'ていい'],
  ['ても良い', 'てもいい'],
  ['事がある', 'ことがある'],
  ['た事がある', 'たことがある'],
])

/** Match the construction, not its source quote, formatting or Chinese translation. */
export function grammarKey(pattern: string): string {
  const text = pattern
    .normalize('NFKC')
    .replace(/[\s\u200b\uFEFF]/gu, '')
    .replace(/(?:JLPT)?N[1-5]/gi, '')
    .replace(/[「」『』【】\[\]《》“”‘’"'*~〜…。.・:：_－—-]/gu, '')
    // Strip explanatory titles but preserve kana inside optional parts, e.g. (よ)う.
    .replace(/\([^()]*\p{Script=Han}[^()]*\)$/u, '')
    .replace(/[()]/g, '')
    .replace(/^(?:(?:動詞|动词|V)(?:の)?)?(て|テ|た|タ|ない|ナイ|ます)形(?=.)/i, '$1')
    .replace(/^(?:動詞|动词|V)(?:の)?(?:辞書形|辞书形|原形|普通形|基本形)/i, '')
    .replace(/^(?:動詞|动词|名詞|名词|V|N|A|S)(?=\+|[^a-zA-Z])/i, '')
    .replace(/\+(名詞|名词|動詞|动词|V|N|A|S)$/i, '')
    .replace(/\+/g, '')
  if (!/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text)) return ''
  const key = toHiragana(text, { passRomaji: true, convertLongVowelMark: false })
  const parts = key.split('/').map((form) => spellings.get(form) ?? form)
  return new Set(parts).size === 1 ? parts[0]! : key
}

/**
 * Group connected aliases before picking a card. A final candidate can reveal
 * that two earlier entries are duplicates, including one already in the deck.
 */
export function uniqueDrafts(drafts: GrammarDraft[], existing: GrammarDraft[]): GrammarDraft[] {
  const forms = (draft: GrammarDraft) => [draft.pattern, ...(draft.aliases ?? [])]
  const known = new Set(existing.flatMap(forms).map(grammarKey))
  const byForm = new Map<string, GrammarDraft[]>()
  const valid = drafts.filter((draft) => grammarKey(draft.pattern))
  for (const draft of valid) {
    for (const form of forms(draft)) {
      const key = grammarKey(form)
      if (!key) continue
      const list = byForm.get(key) ?? []
      list.push(draft)
      byForm.set(key, list)
    }
  }

  const seen = new Set<GrammarDraft>()
  const unique: GrammarDraft[] = []
  for (const first of valid) {
    if (seen.has(first)) continue
    const group = new Set([first])
    const variants = new Map<string, string>()
    for (const draft of group) {
      seen.add(draft)
      for (const form of forms(draft)) {
        const key = grammarKey(form)
        if (!key || variants.has(key)) continue
        variants.set(key, form)
        for (const other of byForm.get(key)!) group.add(other)
      }
    }
    if ([...variants.keys()].some((key) => known.has(key))) continue
    for (const form of forms(first)) variants.delete(grammarKey(form))
    unique.push(
      variants.size ? { ...first, aliases: [...(first.aliases ?? []), ...variants.values()] } : first,
    )
  }
  return unique
}

export async function addGrammar(
  drafts: GrammarDraft[],
  lesson: Pick<Lesson, 'id' | 'title'>,
  now = new Date(),
): Promise<number> {
  // Re-check within the write transaction: the side panel and a second window
  // can both have displayed the same drafts before either has saved them.
  return db.transaction('rw', db.grammar, async () => {
    const fresh = uniqueDrafts(drafts, await db.grammar.toArray())
    if (!fresh.length) return 0
    if (!fresh.every(hasReadings)) throw new Error('草稿缺少整句罗马字，请重新生成语法卡。')
    await db.grammar.bulkAdd(
      fresh.map((draft) => ({
        ...draft,
        ...newStudyCard(now.getTime()),
        id: 'grammar:' + grammarKey(draft.pattern),
        lessonId: lesson.id,
        title: lesson.title,
        added: now.getTime(),
      })),
    )
    return fresh.length
  })
}

export async function gradeGrammar(card: GrammarCard, grade: Grade, now = new Date()): Promise<boolean> {
  return db.transaction('rw', db.grammar, async () => {
    const current = await db.grammar.get(card.id)
    if (
      !current ||
      current.reps !== card.reps ||
      current.added !== card.added ||
      availableAt(current) > now.getTime()
    )
      return false
    await db.grammar.put(nextReview(current, grade, now))
    return true
  })
}

export async function deleteGrammar(card: GrammarCard): Promise<boolean> {
  return db.transaction('rw', db.grammar, async () => {
    const current = await db.grammar.get(card.id)
    if (
      !current ||
      current.added !== card.added ||
      current.lessonId !== card.lessonId ||
      current.reps !== card.reps
    )
      return false
    await db.grammar.delete(card.id)
    return true
  })
}
