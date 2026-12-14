import 'fake-indexeddb/auto'
import { after, beforeEach, it } from 'node:test'
import assert from 'node:assert/strict'
import type { BiliVideo } from '../src/bilibili'
import { db } from '../src/db'
import { fromVideo, type Lesson } from '../src/lesson'
import { saveVideo } from '../src/video-storage'
import { saveVideoTranslation } from '../src/whisper/transcript'
import { canProofread, saveEdition, toggleEdition } from '../src/youtube/editions'

const signal = new AbortController().signal
const video: BiliVideo = {
  id: 'yt:jp_vlog-100',
  url: 'https://www.youtube.com/watch?v=jp_vlog-100',
  title: '散歩',
  auto: true,
  language: 'ja',
  ja: [
    { start: 1, end: 3, text: '今日は', anchors: [{ offset: 2, time: 2.1 }] },
    { start: 3, end: 5, text: '歩きます。' },
  ],
  zh: [],
}
const raw = fromVideo(video)
const joined = [{ start: 1, end: 5, ja: '今日は歩きます。', zh: '' }]
const translate = (base: Lesson, i: number, zh: string) => ({
  ...base,
  lines: base.lines.map((line, index) => (i === index ? { ...line, zh } : line)),
})

beforeEach(async () => {
  await db.lessons.put(raw)
})
after(() => db.close())

it('offers proofreading exclusively for YouTube Japanese automatic captions', () => {
  assert.equal(canProofread(raw), true)
  assert.equal(canProofread({ ...raw, id: 'ep1234' }), false)
  assert.equal(canProofread({ ...raw, lines: [] }), false)
  assert.equal(canProofread({ ...raw, language: 'en' }), false)
  assert.equal(canProofread(fromVideo({ ...video, ja: [], zh: [{ start: 1, end: 2, text: '今天' }] })), false)
  for (const source of ['official', 'import', 'translated', 'whisper', 'community'] as const)
    assert.equal(canProofread({ ...raw, source }), false)
})

it('preserves the raw track, time anchors and independent translations when switching editions', async () => {
  const translated = await saveVideoTranslation(raw, translate(raw, 0, '今天'))
  const corrected = await saveEdition(translated, joined, signal)
  assert.equal(corrected.proofread?.active, true)
  assert.deepEqual(corrected.lines, joined)
  const bilingual = await saveVideoTranslation(corrected, translate(corrected, 0, '今天步行。'))
  const original = await toggleEdition(bilingual)
  assert.equal(original.proofread?.active, false)
  assert.deepEqual(original.lines, translated.lines)
  const again = await toggleEdition(original)
  assert.deepEqual(again.lines, bilingual.lines)
  assert.deepEqual(await db.lessons.get(raw.id), again)
  assert.ok(again.updated > original.updated)
  const replaced = await saveEdition(again, [{ ...joined[0]!, ja: '今日は、歩きます。' }], signal)
  assert.deepEqual(replaced.proofread?.alternate, translated.lines)
})

it('retains both editions across ASR resegmentation, metadata misses and incoming Chinese tracks', async () => {
  const corrected = await saveEdition(raw, joined, signal)
  const other = { ...video, ja: [{ start: 1, end: 5, text: '今日は歩きます' }] }
  const refreshed = await saveVideo(other, corrected, signal)
  assert.deepEqual(refreshed.lines, joined)
  const original = await toggleEdition(refreshed)
  const missing = await saveVideo({ ...video, ja: [] }, original, signal)
  assert.deepEqual(missing.lines, raw.lines)
  const zh = [
    { start: 1, end: 3, text: '今天' },
    { start: 3, end: 5, text: '步行。' },
  ]
  const synced = await saveVideo({ ...other, zh }, missing, signal)
  assert.deepEqual(
    synced.lines.map((line) => line.zh),
    ['今天', '步行。'],
  )
  assert.deepEqual(synced.lines[0]!.anchors, raw.lines[0]!.anchors)
  assert.equal(synced.proofread?.alternate[0]!.zh, '今天 步行。')
  const published = await saveVideo({ ...other, auto: false }, synced, signal)
  assert.equal(published.source, 'official')
  assert.equal(published.proofread, undefined)
  assert.equal(published.lines[0]!.ja, '今日は歩きます')
})

it('rejects aborted or stale edits and preserves manual imports, even in the same millisecond', async () => {
  await assert.rejects(saveEdition(raw, joined, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(saveEdition(raw, [], signal), /为空/)
  await assert.rejects(toggleEdition(raw), /还没有/)
  assert.deepEqual(await db.lessons.get(raw.id), raw)
  const imported: Lesson = { ...raw, source: 'import', lines: [{ ...joined[0]!, ja: '手動字幕。' }] }
  await db.lessons.put(imported)
  await assert.rejects(saveEdition(raw, joined, signal), /已变更/)
  await assert.rejects(saveVideoTranslation(raw, translate(raw, 1, '步行。')), /切换/)
  assert.deepEqual(await db.lessons.get(raw.id), imported)
  assert.deepEqual((await saveVideo(video, imported, signal)).lines, imported.lines)
})

it('merges translation batches but never applies one to a different edition', async () => {
  await saveVideoTranslation(raw, translate(raw, 0, '今天'))
  const translated = await saveVideoTranslation(raw, translate(raw, 1, '步行。'))
  assert.deepEqual(
    translated.lines.map((l) => l.zh),
    ['今天', '步行。'],
  )
  await assert.rejects(saveEdition(raw, joined, signal), /已变更/)
  const corrected = await saveEdition(translated, joined, signal)
  await assert.rejects(saveVideoTranslation(raw, translate(raw, 1, '迟来的译文')), /切换/)
  const restored = await toggleEdition(corrected)
  await assert.rejects(toggleEdition(corrected), /已变更/)
  await assert.rejects(saveVideoTranslation(corrected, translate(corrected, 0, '今天步行。')), /切换/)
  assert.deepEqual(await db.lessons.get(raw.id), restored)
})
