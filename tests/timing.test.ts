import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { after, it } from 'node:test'
import { db } from '../src/db'
import { currentLine, type Lesson } from '../src/lesson'
import { retime, saveTiming, saveTranslations } from '../src/timing'

const base: Lesson = {
  id: 'ep18',
  title: '駅',
  updated: 10,
  source: 'community',
  community: { folder: '駅', file: '駅 01.srt', offset: 0 },
  lines: [
    { start: 0.125, end: 1.125, ja: 'ここだよ。', zh: '这里。' },
    { start: 3.125, end: 4.125, ja: '行こう。', zh: '' },
  ],
  chinese: [{ start: 0.125, end: 1.125, text: '这里。' }],
}
after(() => db.close())

it('uses an absolute offset, preserves negative cues and round-trips millisecond timing', () => {
  const lesson: Lesson = { ...base, chinese: undefined }
  const early = retime(lesson, -0.5)
  assert.equal(early.lines[0]!.start, -0.375)
  assert.equal(early.lines[0]!.end, 0.625)
  assert.equal(early.lines[0]!.zh, '这里。')
  assert.equal(currentLine(early.lines, 2.7), 1)
  const late = retime(early, 1.234)
  assert.equal(late.lines[0]!.start, 1.359)
  assert.equal(late.community?.offset, 1.234)
  assert.deepEqual(retime(late, 0).lines, base.lines)
  assert.throws(() => retime(base, Infinity))
  assert.throws(() => retime({ ...base, source: 'official' }, 1))
})

it('keeps the original Chinese track fixed and restores generated translations after overlap', () => {
  const filled = { ...base, lines: [base.lines[0]!, { ...base.lines[1]!, zh: '走吧。' }] }
  const shifted = retime(filled, -3)
  assert.deepEqual(
    shifted.lines.map((l) => l.zh),
    ['', '这里。'],
  )
  assert.deepEqual(shifted.community?.translations, { 1: '走吧。' })
  assert.deepEqual(shifted.chinese, base.chinese)
  assert.deepEqual(retime(shifted, 0).lines, filled.lines)
})

it('merges ongoing translations with timing edits and refuses to overwrite a replacement track', async () => {
  await db.lessons.put(base)
  const next = { ...base, lines: [base.lines[0]!, { ...base.lines[1]!, zh: '走吧。' }] }
  await saveTiming(base, -3)
  await saveTranslations(base, next)
  const shifted = await db.lessons.get(base.id)
  assert.equal(shifted?.community?.offset, -3)
  assert.equal(shifted?.lines[1]?.zh, '这里。')
  const reset = await saveTiming(base, 0)
  assert.deepEqual(reset.lines, next.lines)
  assert.ok(reset.updated > shifted!.updated)
  const other = { ...base, community: { ...base.community!, file: '另一个文件.srt' } }
  await db.lessons.put(other)
  await assert.rejects(saveTiming(base, 3), /字幕已切换/)
  assert.deepEqual(await db.lessons.get(base.id), other)
})
