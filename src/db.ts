import Dexie, { type Table } from 'dexie'
import { fsrs, type Card, type Grade } from 'ts-fsrs'
import { availableAt, newStudyCard } from './review-queue'
import type { Token } from './japanese'
import { hasReadings, type CardReadings } from './japanese/card-readings'
import type { Lesson } from './lesson'
import type { GrammarCard } from './grammar'
import type { ChatMessage } from './chat'
import type { Article } from './article'
import { wordSourceKey, type WordGroup } from './word-sources'

export type Gloss = CardReadings & {
  written: string
  kana: string
  romaji: string
  level: string
  pos: string
  meaning: string
  usage: string
  example: string
  translation: string
}
export type Word = {
  key: string
  status: 'read' | 'learning'
  gloss?: Gloss
  quote: string
  title: string
  lessonId?: string
  added: number
  batch?: string
}
type WordSource = { title: string; lessonId: string | undefined }
export type Review = Card & { id: string; key: string; kind: 'written' | 'romaji'; added: number }

class Library extends Dexie {
  words!: Table<Word, string>
  cards!: Table<Review, string>
  lookups!: Table<{ id: string; gloss: Gloss }, string>
  lessons!: Table<Lesson, string>
  grammar!: Table<GrammarCard, string>
  messages!: Table<ChatMessage, string>
  articles!: Table<Article, string>
  constructor() {
    super('NekoYomi')
    this.version(1).stores({
      words: 'key,status,added,batch',
      cards: 'id,key,due',
      lookups: 'id',
      lessons: 'id,updated',
    })
    this.version(2).stores({
      grammar: 'id,lessonId,due,added',
      messages: 'id,lessonId,[lessonId+created]',
    })
    this.version(3).stores({ articles: 'id' })
  }
}
export const db = new Library()

export async function markRead(tokens: Token[][], lesson: Lesson) {
  const batch = crypto.randomUUID(),
    added = Date.now()
  const words = new Map<string, Word>()
  tokens.forEach((group, i) =>
    group.forEach(({ key }) => {
      if (key && !words.has(key))
        words.set(key, {
          key,
          status: 'read',
          added,
          batch,
          quote: lesson.lines[i]!.ja,
          title: lesson.title,
          lessonId: lesson.id,
        })
    }),
  )
  return db.transaction('rw', db.words, async () => {
    const existing = await db.words.bulkGet([...words.keys()])
    for (const w of existing) if (w) words.delete(w.key)
    if (words.size) await db.words.bulkAdd([...words.values()])
    return { batch, count: words.size }
  })
}

export async function undoRead(batch: string) {
  return db.words
    .where('batch')
    .equals(batch)
    .filter((w) => w.status === 'read')
    .delete()
}

// A manual "known" mark survives undoing a concurrent mark-all. Never
// demote a word already added to the review deck in another reader.
export function markKnown(key: string, quote: string, { title, lessonId }: WordSource) {
  return db.transaction('rw', db.words, async () => {
    const prior = await db.words.get(key)
    if (prior?.status === 'learning') return false
    if (!prior) await db.words.add({ key, status: 'read', quote, title, lessonId, added: Date.now() })
    else if (prior.batch) await db.words.update(key, { batch: undefined })
    return true
  })
}

export async function learn(
  key: string,
  gloss: Gloss,
  quote: string,
  { title, lessonId }: WordSource,
  now = new Date(),
) {
  if (!hasReadings(gloss)) throw new Error('缺少整句罗马字，请重新查词后加入学习。')
  const added = now.getTime()
  await db.transaction('rw', db.cards, db.words, async () => {
    const prior = await db.words.get(key)
    if (prior?.status === 'learning') return
    await db.words.put({ key, gloss, status: 'learning', quote, title, lessonId, added })
    const kinds = ['written', 'romaji'] as const
    await db.cards.bulkAdd(
      kinds.map((kind) => ({
        ...newStudyCard(added),
        id: kind + ':' + key,
        key,
        kind,
        added,
      })),
    )
  })
}

export async function retire(key: string) {
  await db.transaction('rw', db.cards, db.words, async () => {
    await db.words.update(key, { status: 'read' })
    await db.cards.where('key').equals(key).delete()
  })
}

// A confirmation in another window might refer to an earlier learning session.
function sameRecord(current: Word, expected?: Word) {
  return (
    expected &&
    current.added === expected.added &&
    current.status === expected.status &&
    current.batch === expected.batch &&
    current.lessonId === expected.lessonId &&
    current.title === expected.title
  )
}

export async function deleteWord(word: Word): Promise<boolean> {
  return db.transaction('rw', db.words, db.cards, async () => {
    const current = await db.words.get(word.key)
    if (!current || !sameRecord(current, word)) return false
    await db.cards.where('key').equals(word.key).delete()
    await db.words.delete(word.key)
    return true
  })
}

export async function deleteSourceWords({ key, words }: Pick<WordGroup, 'key' | 'words'>): Promise<boolean> {
  if (!words.length) return false
  const expected = new Map(words.map((word) => [word.key, word]))
  return db.transaction('rw', db.words, db.cards, async () => {
    // Check the entire group in the write transaction. A new word, a move to
    // another lesson or a status change invalidates the original confirmation.
    const current = (await db.words.toArray()).filter((word) => wordSourceKey(word) === key)
    if (current.length !== words.length || current.some((word) => !sameRecord(word, expected.get(word.key))))
      return false
    const keys = [...expected.keys()]
    await db.cards.where('key').anyOf(keys).delete()
    await db.words.bulkDelete(keys)
    return true
  })
}

const scheduler = fsrs()
export function nextReview<T extends Card>(card: T, grade: Grade, now = new Date()): T {
  const next = scheduler.next(card, now, grade).card
  return { ...card, ...next }
}

export async function gradeCard(card: Review, grade: Grade, now = new Date()) {
  return db.transaction('rw', db.cards, async () => {
    const current = await db.cards.get(card.id)
    if (
      !current ||
      current.reps !== card.reps ||
      current.added !== card.added ||
      availableAt(current) > now.getTime()
    )
      return false
    await db.cards.put(nextReview(current, grade, now))
    return true
  })
}
