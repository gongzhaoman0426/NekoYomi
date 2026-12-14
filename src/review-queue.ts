import { createEmptyCard } from 'ts-fsrs'
import type { Review } from './db'

type Scheduled = Pick<Review, 'id' | 'added' | 'due' | 'reps'>
export type ReviewPlan<T> = { due: T[]; newToday: number; next?: Date }

function localDay(now: Date) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

function nextMidnight(addedAt: number) {
  const added = new Date(addedAt)
  added.setHours(24, 0, 0, 0)
  return added
}

export function newStudyCard(addedAt: number) {
  return createEmptyCard(nextMidnight(addedAt))
}

// Older versions stored new cards as immediately due. Apply the same
// calendar boundary to those cards without changing existing FSRS intervals.
export function availableAt(card: Scheduled) {
  if (card.reps) return card.due.getTime()
  return Math.max(nextMidnight(card.added).getTime(), card.due.getTime())
}

export function schedule<T extends Scheduled>(cards: T[], now: Date): ReviewPlan<T> {
  const due: T[] = []
  let newToday = 0
  let next = Infinity
  const day = localDay(now)
  for (const card of cards) {
    if (!card.reps && card.added >= day && card.added <= now.getTime()) newToday++
    const time = card.added < day ? card.due.getTime() : availableAt(card)
    if (time <= now.getTime()) due.push(card)
    else next = Math.min(next, time)
  }
  return { due, newToday, next: Number.isFinite(next) ? new Date(next) : undefined }
}

// A deterministic daily permutation keeps query refreshes, clock ticks and
// re-opening the page from reshuffling an answer in progress.
function rank(id: string, day: number) {
  let hash = 2166136261 ^ day
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d)
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b)
  return (hash ^ (hash >>> 16)) >>> 0
}

export function dailyShuffle<T extends { id: string }>(cards: T[], now: Date) {
  const day = localDay(now)
  return cards
    .map((card) => ({ card, rank: rank(card.id, day) }))
    .sort((a, b) => a.rank - b.rank || a.card.id.localeCompare(b.card.id))
    .map(({ card }) => card)
}

const siblingPause = 5 * 60_000

// Deal one side of each pair, then singles, then the other sides in the
// same word order. One pair plus one single therefore always becomes A B A.
// Shuffling before grouping randomizes both the words and which side leads.
export function orderWords(due: Review[], cards: Review[], now: Date) {
  const day = localDay(now)
  const seen = new Map<string, number>()
  let last: { key: string; kind: Review['kind']; at: number } | undefined
  for (const card of cards) {
    const at = card.last_review?.getTime()
    if (at === undefined) continue
    if (!last || at > last.at) last = { key: card.key, kind: card.kind, at }
    if (at >= day) seen.set(card.key, Math.max(seen.get(card.key) ?? 0, at))
  }
  const recent = last && last.at + siblingPause > now.getTime() ? last : undefined
  const groups = new Map<string, [Review, Review?]>()
  for (const card of dailyShuffle(due, now)) {
    const group = groups.get(card.key)
    if (group) group[1] = card
    else groups.set(card.key, [card])
  }
  const first: Review[] = []
  const singles: Review[] = []
  const second: Review[] = []
  for (const [a, b] of groups.values()) {
    if (!b) singles.push(a)
    else if (a.key === recent?.key && a.kind !== recent.kind) {
      // A failed card may already be due again alongside its other side.
      first.push(b)
      second.push(a)
    } else {
      first.push(a)
      second.push(b)
    }
  }
  // Grading a card turns its partner into a single. Keep those behind
  // unseen singles, oldest exposure first, even when resuming in a new tab.
  singles.sort((a, b) => (seen.get(a.key) ?? 0) - (seen.get(b.key) ?? 0))
  const next = singles[0]
  if (!first.length && recent && next?.key === recent.key && next.kind !== recent.kind) {
    // A pause never writes to FSRS or consumes a review.
    if (singles.length === 1) return { queue: [], heldUntil: new Date(recent.at + siblingPause) }
    singles.shift()
    singles.push(next)
  }
  return { queue: [...first, ...singles, ...second] }
}
