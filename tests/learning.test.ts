import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { after, beforeEach, it } from 'node:test'
import { createEmptyCard, Rating } from 'ts-fsrs'
import {
  db,
  deleteSourceWords,
  deleteWord,
  gradeCard,
  learn,
  markKnown,
  markRead,
  nextReview,
  retire,
  undoRead,
  type Gloss,
} from '../src/db'
import { schedule } from '../src/review-queue'
import type { Token } from '../src/japanese'
import type { Lesson } from '../src/lesson'
import { indexWords, wordSourceKey } from '../src/word-sources'

const lesson: Lesson = {
  id: 'ep1',
  source: 'official',
  title: '猫の家',
  updated: 0,
  lines: [
    { start: 1, end: 3, ja: '猫が走る。', zh: '' },
    { start: 3, end: 5, ja: '走った猫！', zh: '' },
  ],
}
const tokens: Token[][] = [
  [{ text: '猫', key: '猫' }, { text: 'が', key: 'が' }, { text: '走る', key: '走る' }, { text: '。' }],
  [{ text: '走っ', key: '走る' }, { text: 'た', key: 'た' }, { text: '猫', key: '猫' }, { text: '！' }],
]
const entry: Gloss = {
  written: '走る',
  kana: 'はしる',
  romaji: 'hashiru',
  pos: '动词',
  level: 'N5',
  meaning: '跑',
  usage: '五段动词',
  quoteRomaji: 'Neko ga hashiru.',
  example: '公園で走る。',
  exampleRomaji: 'Kouen de hashiru.',
  translation: '在公园里跑步。',
}
const created = new Date('2026-01-01T00:00:00Z')
const later = new Date('2026-01-02T00:01:00Z')
const source = { lessonId: lesson.id, title: lesson.title }
const study = (at = created) => learn('走る', entry, lesson.lines[0]!.ja, source, at)

beforeEach(async () => {
  await db.words.clear()
  await db.cards.clear()
})
after(() => db.close())

it('does not save a new card pair from a lookup missing a full reading', async () => {
  await assert.rejects(learn('走る', { ...entry, exampleRomaji: '' }, lesson.lines[0]!.ja, source), /罗马字/)
  assert.equal(await db.words.count(), 0)
  assert.equal(await db.cards.count(), 0)
})

it('marks distinct unseen lemmas, ignores punctuation and leaves previous batches intact', async () => {
  const first = await markRead([[tokens[0]![0]!]], lesson)
  assert.equal(first.count, 1)
  const second = await markRead(tokens, lesson)
  assert.equal(second.count, 3)
  assert.equal((await markRead(tokens, lesson)).count, 0)
  assert.equal(await db.words.count(), 4)
  assert.equal((await db.words.get('走る'))?.quote, '猫が走る。')
  assert.equal(await db.cards.count(), 0)
  assert.equal(await undoRead(second.batch), 3)
  assert.deepEqual(await db.words.toCollection().primaryKeys(), ['猫'])
  assert.equal(await undoRead(first.batch), 1)
})

it('marks a single lemma without a lookup or cards, independently of bulk undo and later study', async () => {
  const quote = lesson.lines[1]!.ja
  assert.equal(await markKnown('走る', quote, source), true)
  await markKnown('走る', lesson.lines[0]!.ja, { lessonId: 'ep2', title: '別の話' })
  const word = await db.words.get('走る')
  assert.equal(word?.quote, quote)
  assert.equal(word?.title, lesson.title)
  assert.equal(word?.status, 'read')
  assert.equal(word?.gloss, undefined)
  assert.equal(word?.batch, undefined)
  assert.equal(await db.cards.count(), 0)
  const batch = await markRead(tokens, lesson)
  assert.equal(batch.count, 3)
  assert.equal(await undoRead(batch.batch), 3)
  assert.deepEqual(await db.words.get('走る'), word)
  await study()
  assert.equal((await db.words.get('走る'))?.status, 'learning')
  assert.equal(await db.cards.count(), 2)
})

it('protects manual marks and existing review cards when readers race', async () => {
  const batch = await markRead(tokens, lesson)
  await markKnown('走る', lesson.lines[0]!.ja, source)
  assert.equal(await undoRead(batch.batch), 3)
  assert.equal((await db.words.get('走る'))?.status, 'read')
  await study()
  const cards = await db.cards.toArray()
  const word = await db.words.get('走る')
  assert.equal(await markKnown('走る', lesson.lines[1]!.ja, source), false)
  assert.deepEqual(await db.words.get('走る'), word)
  assert.deepEqual(await db.cards.toArray(), cards)
})

it('never clears learning words on mark-all or undo, including words promoted after marking', async () => {
  const before = await markRead(tokens, lesson)
  await Promise.all([study(), study()])
  assert.equal(await undoRead(before.batch), 3)
  const after = await markRead(tokens, { ...lesson, title: '別の話' })
  assert.equal(after.count, 3)
  const word = await db.words.get('走る')
  assert.equal(word?.status, 'learning')
  assert.equal(word?.title, lesson.title)
  assert.deepEqual(word?.gloss, entry)
  assert.equal(word?.batch, undefined)
  assert.equal(await db.cards.where('key').equals('走る').count(), 2)
})

it('rolls back the word and both card writes if one card cannot be added', async () => {
  await markRead(tokens, lesson)
  const original = await db.words.get('走る')
  await db.cards.add({
    ...createEmptyCard(created),
    id: 'romaji:走る',
    key: '走る',
    kind: 'romaji',
    added: created.getTime(),
  })
  await assert.rejects(study(), { name: 'BulkError' })
  assert.deepEqual(await db.words.get('走る'), original)
  assert.deepEqual(await db.cards.toCollection().primaryKeys(), ['romaji:走る'])
})

it('schedules written and listening cards independently and ignores duplicate grades', async () => {
  await study()
  const cards = await db.cards.toArray()
  const tomorrow = new Date(created.getTime() + 86400000)
  assert.equal(schedule(cards, created).due.length, 0)
  const { due } = schedule(cards, tomorrow)
  assert.equal(due.length, 2)
  const written = due.find((c) => c.kind === 'written')
  const listening = due.find((c) => c.kind === 'romaji')
  assert.ok(written && listening)
  assert.equal(written.due.getTime(), new Date(created).setHours(24, 0, 0, 0))
  assert.equal(await gradeCard(written, Rating.Good, created), false)
  const preview = nextReview(written, Rating.Good, tomorrow)
  assert.equal(written.reps, 0)
  assert.ok(preview.due > tomorrow)
  await Promise.all([gradeCard(written, Rating.Good, tomorrow), gradeCard(written, Rating.Good, tomorrow)])
  const saved = await db.cards.get(written.id)
  assert.equal(saved?.reps, 1)
  assert.equal(saved?.due.getTime(), preview.due.getTime())
  assert.deepEqual(await db.cards.get(listening.id), listening)
  assert.deepEqual(schedule(await db.cards.toArray(), tomorrow).due, [listening])
  await gradeCard(listening, Rating.Again, tomorrow)
  assert.equal((await db.cards.get(listening.id))?.reps, 1)
  assert.deepEqual(await db.cards.get(written.id), saved)
  assert.deepEqual(schedule(await db.cards.toArray(), tomorrow).due, [])
})

it('retirement removes both cards and stale grades cannot resurrect or reschedule them', async () => {
  await study()
  const card = await db.cards.get('written:走る')
  assert.ok(card)
  await retire('走る')
  assert.equal((await db.words.get('走る'))?.status, 'read')
  await gradeCard(card, Rating.Good, later)
  assert.equal(await db.cards.count(), 0)
  await study(later)
  await gradeCard(card, Rating.Easy, later)
  const fresh = await db.cards.toArray()
  assert.equal(fresh.length, 2)
  assert.ok(fresh.every((c) => c.reps === 0 && c.added === later.getTime()))
})

it('deletes one word with both cards, including scheduled cards, and allows learning from scratch', async () => {
  await study()
  await learn('猫', { ...entry, written: '猫' }, lesson.lines[0]!.ja, source, created)
  const old = await db.words.get('走る')
  const card = await db.cards.get('written:走る')
  assert.ok(old && card)
  await gradeCard(card, Rating.Good, later)
  assert.equal(await deleteWord(old), true)
  assert.equal(await db.words.get('走る'), undefined)
  assert.deepEqual(await db.cards.toCollection().primaryKeys(), ['romaji:猫', 'written:猫'])
  assert.equal(await deleteWord(old), false)
  await study(later)
  assert.equal(await deleteWord(old), false)
  await gradeCard(card, Rating.Again, later)
  const fresh = await db.cards.where('key').equals('走る').toArray()
  assert.equal(fresh.length, 2)
  assert.ok(fresh.every((c) => c.reps === 0 && c.added === later.getTime()))
})

it('removes an individual read mark and refuses to delete a word after its status changed elsewhere', async () => {
  const first = await markRead(tokens, lesson)
  const read = await db.words.get('走る')
  assert.ok(read)
  assert.equal(await deleteWord(read), true)
  assert.equal((await markRead(tokens, lesson)).count, 1)
  assert.equal(await deleteWord(read), false)
  assert.equal(await undoRead(first.batch), 3)
  await study()
  const learned = await db.words.get('走る')
  assert.ok(learned)
  await retire('走る')
  assert.equal(await deleteWord(learned), false)
  assert.equal((await db.words.get('走る'))?.status, 'read')
})

async function groupFor(key: string) {
  const word = await db.words.get(key)
  assert.ok(word)
  const group = indexWords(await db.words.toArray()).sources.get(wordSourceKey(word))
  assert.ok(group)
  return group
}

it('deletes the entire selected episode, keeping same-title episodes and shared words from elsewhere', async () => {
  const other = { ...source, lessonId: 'ep2' }
  await learn('猫', { ...entry, written: '猫' }, '猫です。', other, created)
  await markKnown('た', '寝た。', other)
  await study()
  await gradeCard((await db.cards.get('written:走る'))!, Rating.Good, later)
  await markKnown('犬', '犬です。', source)
  // Seeing 猫 and た again in this transcript does not move them to this video.
  assert.equal((await markRead(tokens, lesson)).count, 1)
  const group = await groupFor('走る')
  assert.equal(group.lessonId, lesson.id)
  assert.notEqual(group.label, (await groupFor('猫')).label)
  assert.equal(group.learning, 1)
  assert.deepEqual(group.words.map((word) => word.key).sort(), ['が', '犬', '走る'])
  assert.equal(await deleteSourceWords(group), true)
  assert.deepEqual(await db.words.toCollection().primaryKeys(), ['た', '猫'])
  assert.deepEqual(await db.cards.toCollection().primaryKeys(), ['romaji:猫', 'written:猫'])
  assert.equal(await deleteSourceWords(group), false)
  await study(later)
  assert.equal((await db.cards.get('written:走る'))?.reps, 0)
})

it('groups a renamed video by ID and isolates title-only legacy words', async () => {
  const youtube = { title: lesson.title, lessonId: 'yt:BhvVbhwThcM' }
  await markKnown('朝', '朝。', youtube)
  await markKnown('夜', '夜。', { ...youtube, title: '改名後' })
  await db.words.bulkAdd([
    { key: '古', title: lesson.title, status: 'read', quote: '古い。', added: 1 },
    { key: '昔', title: lesson.title, status: 'read', quote: '昔々。', added: 2 },
    { key: '東', title: '別の話', status: 'read', quote: '東。', added: 3 },
  ])
  const group = await groupFor('夜')
  assert.equal(group.words.length, 2)
  assert.match(group.label, /YouTube/)
  const old = await groupFor('古')
  assert.match(old.label, /旧记录/)
  assert.equal(old.words.length, 2)
  assert.equal(await deleteSourceWords(old), true)
  assert.equal(await deleteSourceWords(group), true)
  assert.deepEqual(await db.words.toCollection().primaryKeys(), ['東'])
})

it('refuses partial, empty or stale groups without removing words or either card', async () => {
  await study()
  const initial = await groupFor('走る')
  await markKnown('山', '山だ。', source)
  assert.equal(await deleteSourceWords(initial), false)
  const group = await groupFor('山')
  assert.equal(await deleteSourceWords({ key: group.key, words: [] }), false)
  await retire('走る')
  assert.equal(await deleteSourceWords(group), false)
  await study(later)
  assert.equal(await deleteSourceWords(group), false)
  const beforeMove = await groupFor('走る')
  await learn('山', { ...entry, written: '山' }, '山です。', { ...source, lessonId: 'ep2' })
  assert.equal(await deleteSourceWords(beforeMove), false)
  assert.equal(await db.words.count(), 2)
  assert.equal(await db.cards.count(), 4)
  assert.equal((await groupFor('山')).lessonId, 'ep2')
})

it('rolls back the card removal if deletion of a source fails partway through', async () => {
  await study()
  await markKnown('山', '山だ。', source)
  const group = await groupFor('走る')
  function rejectDelete() {
    throw new Error('interrupted')
  }
  db.words.hook('deleting', rejectDelete)
  try {
    await assert.rejects(deleteSourceWords(group), /interrupted/)
  } finally {
    db.words.hook('deleting').unsubscribe(rejectDelete)
  }
  assert.equal(await db.words.count(), 2)
  assert.equal(await db.cards.count(), 2)
})

it('removes words beyond the first page while keeping a different Bilibili part', async () => {
  const video = { ...lesson, id: 'BV1234567890:2' }
  const many = Array.from({ length: 240 }, (_, i) => ({ key: '語' + i, text: '語' + i }))
  await markRead([many], video)
  await markKnown('猫', '猫だ。', { lessonId: 'BV1234567890:1', title: video.title })
  const group = await groupFor('語0')
  assert.match(group.label, /B 站.*BV1234567890:2/)
  assert.equal(group.words.length, many.length)
  assert.equal(await deleteSourceWords(group), true)
  assert.deepEqual(await db.words.toCollection().primaryKeys(), ['猫'])
})
