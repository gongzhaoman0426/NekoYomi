import assert from 'node:assert/strict'
import { it } from 'node:test'
import { createEmptyCard } from 'ts-fsrs'
import type { Review } from '../src/db'
import { availableAt, dailyShuffle, newStudyCard, orderWords, schedule } from '../src/review-queue'

const now = new Date(2026, 0, 13, 12)
const yesterday = new Date(2026, 0, 12, 23, 59, 59, 999)
const midnight = new Date(2026, 0, 13)
const tomorrow = new Date(2026, 0, 14)
const pair = (key: string, created = yesterday): Review[] =>
  (['written', 'romaji'] as const).map((kind) => ({
    ...newStudyCard(created.getTime()),
    id: kind + ':' + key,
    key,
    kind,
    added: created.getTime(),
  }))
const ids = (cards: Review[]) => cards.map((card) => card.id)

it('unlocks new cards at the next local midnight, including pre-update cards stored as due immediately', () => {
  const fresh = pair('空')
  const legacy = { ...fresh[0]!, ...createEmptyCard(yesterday), id: 'written:古', key: '古' }
  const cards = [...fresh, legacy]
  assert.equal(availableAt(legacy), midnight.getTime())
  assert.deepEqual(schedule(cards, yesterday), { due: [], newToday: 3, next: midnight })
  assert.deepEqual(schedule(cards, midnight).due, cards)
  assert.equal(schedule(cards, midnight).newToday, 0)
  assert.deepEqual(newStudyCard(midnight.getTime()).due, tomorrow)
})

it('mixes earlier missed days, keeps same-day learning steps eligible, and excludes future and newly added cards', () => {
  const recent = { ...pair('青')[0]!, reps: 1, last_review: new Date(now.getTime() - 60_000), due: now }
  const future = { ...pair('明')[1]!, reps: 3, due: new Date(now.getTime() + 1) }
  const older = pair('朝', new Date(2025, 11, 4))
  const cards = [...pair('夜', now), recent, future, ...older]
  assert.deepEqual(schedule(cards, now), { due: [recent, ...older], newToday: 2, next: future.due })
  assert.equal(availableAt(recent), now.getTime())
  assert.deepEqual(schedule(cards, future.due).due, [recent, future, ...older])
})

it('uses a stable daily shuffle for grammar and both word faces without mutating stored order', () => {
  const cards = Array.from({ length: 22 }, (_, i) => pair('単語' + i)).flat()
  const original = ids(cards)
  const reversed = [...cards].reverse()
  const { queue } = orderWords(cards, cards, now)
  const result = ids(queue)
  assert.deepEqual(result, ids(orderWords(reversed, reversed, midnight).queue))
  assert.notDeepEqual(result, original)
  assert.notDeepEqual(result, ids(orderWords(cards, cards, tomorrow).queue))
  assert.ok(new Set(queue.slice(0, 22).map((card) => card.kind)).size === 2)
  assert.equal(new Set(queue.slice(0, 22).map((card) => card.key)).size, 22)
  assert.equal(new Set(result).size, cards.length)
  const grammar = cards.map(({ id }) => ({ id: 'grammar:' + id }))
  assert.deepEqual(dailyShuffle(grammar, now), dailyShuffle([...grammar].reverse(), midnight))
  assert.notDeepEqual(dailyShuffle(grammar, now), dailyShuffle(grammar, tomorrow))
  assert.deepEqual(ids(cards), original)
})

it('separates all pairs while consuming live queues, even with one pair and one single', () => {
  for (let pairs = 1; pairs <= 8; pairs++) {
    for (let singles = pairs === 1 ? 1 : 0; singles <= 6; singles++) {
      let cards = Array.from({ length: pairs + singles }, (_, i) =>
        pair('語' + i).slice(0, i < pairs ? 2 : 1),
      ).flat()
      const graded = new Set<string>()
      let previous = ''
      for (let i = 0; i < cards.length; i++) {
        const time = new Date(now.getTime() + i * 1000)
        const { due } = schedule(cards, time)
        const { queue, heldUntil } = orderWords(due, cards, time)
        assert.equal(heldUntil, undefined)
        assert.equal(queue.length, cards.length - i)
        const front = queue[0]!
        assert.notEqual(front.key, previous)
        assert.equal(graded.has(front.id), false)
        graded.add(front.id)
        previous = front.key
        cards = cards.map((card) =>
          card === front ? { ...card, reps: 1, last_review: time, due: tomorrow } : card,
        )
      }
      assert.equal(graded.size, cards.length)
    }
  }
})

it('holds the only remaining sibling across reloads and filters until another word or five minutes have passed', () => {
  const [front, other] = pair('猫')
  const graded = { ...front!, due: tomorrow, last_review: now, reps: 1 }
  const cards = [graded, other!]
  const release = new Date(now.getTime() + 300_000)
  const before = new Date(release.getTime() - 1)
  const copy = structuredClone(cards)
  assert.deepEqual(orderWords([other!], copy, before), { queue: [], heldUntil: release })
  assert.deepEqual(orderWords([other!], copy, release).queue, [other])
  const next = { ...pair('犬')[0]!, due: tomorrow, last_review: before, reps: 1 }
  assert.deepEqual(orderWords([other!], [...copy, next], before).queue, [other])
  assert.deepEqual(cards, copy)
})
