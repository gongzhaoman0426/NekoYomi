import { it } from 'node:test'
import assert from 'node:assert/strict'
import { fromVideo, type Lesson } from '../src/lesson'
import { parseTimedText, rankTracks, readTracks } from '../src/youtube/captions'
import { proofread, applyProof } from '../src/youtube/proofread'

const data: Lesson = {
  id: 'yt:jp_video_01',
  title: 'test',
  source: 'auto',
  updated: 0,
  lines: [
    { start: 1, end: 2, ja: '京都に', zh: '去京都' },
    { start: 2, end: 5, ja: '行きます。切符を飼います', zh: '要买票。', anchors: [{ offset: 5, time: 3.8 }] },
  ],
}
const answer = {
  sentences: ['京都に行きます。', '切符を飼います。'],
  fixes: [
    { index: 1, from: '飼います', to: '買います' },
    { from: '飼', to: '買' },
    { index: 7, from: '京都', to: '東京' },
    { from: '京都', to: '123' },
    { from: 'ます', to: 'ますね' },
  ],
}
const signal = new AbortController().signal
it('keeps exact JSON3 word boundaries from extraction through reflow', async () => {
  const body = JSON.stringify({
    events: [
      {
        tStartMs: 5000,
        dDurationMs: 8000,
        segs: [{ utf8: '  晴れです。' }, { utf8: '明日は', tOffsetMs: 5440 }, { utf8: '雨です。' }],
      },
    ],
  })
  const cue = parseTimedText(body)[0]!
  assert.deepEqual(cue.anchors, [{ offset: 5, time: 10.44 }])
  const track = await readTracks(rankTracks([{ languageCode: 'ja', kind: 'asr', body }], 'jp_video_01'))
  const lesson = fromVideo({
    id: data.id,
    title: '天気',
    url: 'https://www.youtube.com/watch?v=jp_video_01',
    ...track,
  })
  const result = await proofread(
    async () => JSON.stringify({ sentences: ['晴れです。', '明日は雨です。'] }),
    lesson,
    signal,
    () => {},
  )
  assert.deepEqual(
    result.lines.map((l) => [l.start, l.end]),
    [
      [5, 10.44],
      [10.44, 13],
    ],
  )
})
it('keeps optional fixes distinct from boundaries, rejects ambiguous or overlapping replacements and realigns Chinese', async () => {
  const saved = structuredClone(data)
  const proof = await proofread(
    async (p) => {
      assert.ok(p.includes('切符を飼います'))
      assert.doesNotMatch(p, /要买票|https?:/)
      return JSON.stringify(answer)
    },
    data,
    signal,
    () => {},
  )
  assert.equal(proof.fixes.length, 1)
  const revised = applyProof(data, proof, new Set())
  assert.deepEqual(
    revised.map((l) => l.ja),
    ['京都に行きます。', '切符を買います。'],
  )
  assert.deepEqual(
    revised.map((l) => l.zh),
    ['', ''],
  )
  assert.equal(applyProof(data, proof, new Set([0]))[1]?.ja, '切符を飼います。')
  assert.deepEqual(data, saved)
  const withTrack = applyProof({ ...data, chinese: [{ start: 4, end: 5, text: '买票。' }] }, proof, new Set())
  assert.equal(withTrack[1]?.zh, '买票。')
})
it('never sends manual, imported, or Bilibili captions for YouTube ASR correction', async () => {
  for (const item of [
    { ...data, id: 'ep123' },
    { ...data, source: 'official' as const },
    { ...data, source: 'import' as const },
  ]) {
    await assert.rejects(
      proofread(
        async () => assert.fail(),
        item,
        signal,
        () => {},
      ),
      /仅支持/,
    )
  }
})
it('ignores late results after cancellation and refuses invented lines', async () => {
  const controller = new AbortController()
  await assert.rejects(
    proofread(
      async () => {
        controller.abort()
        return JSON.stringify(answer)
      },
      data,
      controller.signal,
      () => {},
    ),
    /abort/i,
  )
  await assert.rejects(
    proofread(
      async () => JSON.stringify({ sentences: ['違う文章です。'] }),
      data,
      signal,
      () => {},
    ),
    /对不上/,
  )
})

it('keeps the decision optional when the response applied its declared fix too early', async () => {
  const premature = { sentences: ['京都に行きます。', '切符を買います。'], fixes: [answer.fixes[0]] }
  const proof = await proofread(
    async () => JSON.stringify(premature),
    data,
    signal,
    () => {},
  )
  assert.equal(proof.fixes.length, 1)
  assert.equal(proof.lines[1]?.ja, '切符を飼います。')
  assert.equal(applyProof(data, proof, new Set())[1]?.ja, '切符を買います。')
})
