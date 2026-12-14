import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { after, before, beforeEach, it } from 'node:test'
import Dexie from 'dexie'
import { createEmptyCard, Rating } from 'ts-fsrs'
import { db, type Review, type Word } from '../src/db'
import {
  addGrammar,
  deleteGrammar,
  grammarKey,
  gradeGrammar,
  uniqueDrafts,
  type GrammarDraft,
} from '../src/grammar'
import { sample } from '../src/lesson'

const now = new Date('2026-01-01T00:00:00Z')
const later = new Date('2026-01-02T00:01:00Z')
const word: Word = {
  key: '駅',
  title: sample.title,
  quote: '海辺の駅で、君に出会った。',
  added: now.getTime(),
  status: 'read',
}
const review: Review = {
  ...createEmptyCard(now),
  id: 'written:待つ',
  key: '待つ',
  kind: 'written',
  added: now.getTime(),
}
const first = { id: 'ep1', title: '猫の家' }
const second = { id: 'ep2', title: '雨の朝' }

function draft(pattern: string, aliases?: string[]): GrammarDraft {
  return {
    pattern,
    aliases,
    formation: '动词て形 + いる',
    meaning: '正在做某事',
    usage: '表示动作正在进行。',
    quote: '誰かを待っているの？',
    quoteRomaji: 'Dareka o matte iru no?',
    translation: '你在等谁吗？',
    level: 'N5',
    example: '私は本を読んでいます。',
    exampleRomaji: 'Watashi wa hon o yonde imasu.',
    exampleZh: '我正在看书。',
  }
}

before(async () => {
  const legacy = new Dexie('NekoYomi')
  legacy.version(1).stores({
    words: 'key,status,added,batch',
    cards: 'id,key,due',
    lookups: 'id',
    lessons: 'id,updated',
  })
  await legacy.table('words').add(word)
  await legacy.table('cards').add(review)
  await legacy.table('lessons').add(sample)
  legacy.close()
  await db.open()
})
beforeEach(async () => {
  await db.grammar.clear()
})
after(() => db.close())

it('upgrades the existing vocabulary and lessons in place, adding separate stores for messages and grammar', async () => {
  assert.equal(db.verno, 3)
  assert.equal(await db.articles.count(), 0)
  assert.deepEqual(await db.words.get(word.key), word)
  assert.deepEqual(await db.cards.get(review.id), review)
  assert.deepEqual(await db.lessons.get(sample.id), sample)
  assert.equal(
    await db.messages.where('[lessonId+created]').between(['ep1', 0], ['ep1', Date.now()]).count(),
    0,
  )
  assert.equal(await db.grammar.count(), 0)
})

it('normalizes alternative Japanese spellings without discarding tense or polarity', () => {
  for (const group of [
    [
      'ている',
      '「～ている」',
      'Ｖて いる',
      '動詞て形＋いる',
      'て形＋いる',
      '〜ている／〜てる',
      '〜て居る',
      '動詞のテ形 + いる',
      '〜て(い)る',
      '…ている。',
      '〜ている（进行）',
      'Ｎ５　〜ている',
      'てる',
    ],
    ['たことがある', '～たことがある', 'Ｖた形 ＋ ことがある', 'た事がある'],
    ['てしまう', 'ちゃう'],
    ['のだ', '～のだ', 'んです'],
    ['の', '～の', '名詞＋の＋名詞'],
  ])
    for (const pattern of group) assert.equal(grammarKey(pattern), group[0], pattern)
  const distinct = [
    'ている',
    'ていた',
    'ていない',
    'ことがある',
    'たことがある',
    'ようになる',
    'ようにする',
    'なくてもいい',
    'てもいい',
  ]
  assert.equal(new Set(distinct.map(grammarKey)).size, distinct.length)
  assert.equal(grammarKey(' ～。。。'), '')
})

it('filters aliases and repeated patterns in the same request and across prior cards', () => {
  const found = uniqueDrafts(
    [
      draft('ていた'),
      draft('てる'),
      draft('Vている'),
      draft('んだ', ['のだ', 'のである']),
      draft('のです'),
      draft('...'),
    ],
    [draft('ている', ['ていた'])],
  )
  assert.deepEqual(
    found.map((card) => card.pattern),
    ['んだ'],
  )
  assert.deepEqual(uniqueDrafts([draft('のである', ['のだ'])], found), [])
  assert.deepEqual(uniqueDrafts([draft('のである')], found), [])
})

it('a late alias joining two earlier drafts prevents duplicate cards regardless of order', () => {
  const related = [
    draft('なければならない'),
    draft('なきゃならない'),
    draft('なきゃならない', ['なければならない']),
  ]
  const [one, ...others] = uniqueDrafts(related, [])
  assert.ok(one)
  assert.equal(others.length, 0)
  assert.deepEqual(uniqueDrafts([draft('なきゃならない')], [one]), [])
  assert.deepEqual(uniqueDrafts(related, [draft('なければならない')]), [])
  assert.deepEqual(uniqueDrafts([...related].reverse(), [draft('なきゃならない')]), [])
  assert.equal(related[0]!.aliases, undefined)
})

it('keeps drafts missing sentence readings out of the grammar deck', async () => {
  await assert.rejects(addGrammar([{ ...draft('ている'), quoteRomaji: '' }], first, now), /罗马字/)
  assert.equal(await db.grammar.count(), 0)
})

it('saves only one card for competing requests from different lessons, including overlapping aliases', async () => {
  const one = draft('～ている', ['てた'])
  const two = { ...draft('てた', ['ています']), quote: '駅で待ってた。', quoteRomaji: 'Eki de matteta.' }
  const counts = await Promise.all([addGrammar([one, one], first, now), addGrammar([two], second, now)])
  assert.equal(counts[0] + counts[1], 1)
  assert.equal(await db.grammar.count(), 1)
  const [card] = await db.grammar.toArray()
  assert.ok(card)
  assert.equal(card.due.getTime(), new Date(now).setHours(24, 0, 0, 0))
  assert.equal(await gradeGrammar(card, Rating.Easy, now), false)
  assert.equal(card.reps, 0)
  assert.equal(card.quote, card.lessonId === first.id ? one.quote : two.quote)
  assert.equal(card.quoteRomaji, card.lessonId === first.id ? one.quoteRomaji : two.quoteRomaji)
  assert.equal(card.exampleRomaji, one.exampleRomaji)
  assert.equal(await addGrammar([two, one, draft('てみる')], second, now), 1)
  assert.equal(await db.grammar.count(), 2)
})

it('repeated generation preserves grammar review history and leaves the word deck alone', async () => {
  await addGrammar([draft('～ている')], first, now)
  const [card] = await db.grammar.toArray()
  assert.ok(card)
  const changed = await Promise.all([
    gradeGrammar(card, Rating.Good, later),
    gradeGrammar(card, Rating.Easy, later),
  ])
  assert.equal(changed.filter(Boolean).length, 1)
  const saved = await db.grammar.get(card.id)
  assert.ok(saved)
  assert.equal(saved.reps, 1)
  assert.ok(saved.due > later)
  assert.equal(await addGrammar([{ ...draft('動詞て形＋いる'), meaning: '不同释义' }], second, later), 0)
  assert.deepEqual(await db.grammar.get(card.id), saved)
  assert.equal(await db.cards.count(), 1)
  assert.deepEqual(await db.cards.get(review.id), review)
  assert.deepEqual(await db.words.get(word.key), word)
})

it('deletes one grammar pattern with its aliases while keeping drafts, source material and other cards', async () => {
  const item = draft('〜ている', ['ていた'])
  const message = {
    id: 'turn',
    lessonId: sample.id,
    question: '制卡',
    answer: '语法',
    drafts: [item],
    created: 1,
  }
  await db.messages.put(message)
  await addGrammar([item, draft('てみる')], sample, now)
  const card = await db.grammar.get('grammar:ている')
  assert.ok(card)
  assert.equal(await addGrammar([draft('ていた')], second, later), 0)
  assert.equal(await deleteGrammar(card), true)
  assert.equal(await deleteGrammar(card), false)
  assert.deepEqual(await db.grammar.toCollection().primaryKeys(), ['grammar:てみる'])
  assert.deepEqual(await db.messages.get(message.id), message)
  assert.deepEqual(await db.lessons.get(sample.id), sample)
  assert.deepEqual(await db.cards.get(review.id), review)
  assert.equal(await addGrammar([draft('ていた'), draft('てる')], second, later), 2)
  assert.equal(await deleteGrammar(card), false)
  assert.equal(await gradeGrammar(card, Rating.Easy, later), false)
  assert.equal((await db.grammar.get(card.id))?.reps, 0)
})
