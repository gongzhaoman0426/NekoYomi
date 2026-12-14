import 'fake-indexeddb/auto'
import { after, it } from 'node:test'
import assert from 'node:assert/strict'
import { db } from '../src/db'
import { fromVideo } from '../src/lesson'
import { saveTiming } from '../src/timing'
import { saveVideo } from '../src/video-storage'
import type { BiliVideo } from '../src/bilibili'
import { noTracks } from '../src/bili/captions'
import { activeVideoKey, resolveSubtitles, videoKey } from '../src/video'

after(() => db.close())
const signal = new AbortController().signal
const original: BiliVideo = {
  id: 'ep401',
  title: '物語',
  url: 'https://www.bilibili.com/bangumi/play/ep401',
  ja: [],
  zh: [{ start: 3, end: 4, text: '再见。' }],
  episode: { mediaId: 123, number: 1 },
}
const community = {
  ja: [
    { start: 3, end: 4, text: 'またね。' },
    { start: 8, end: 9, text: 'さようなら。' },
  ],
  community: { folder: 'Story', file: 'Story 01.ja.srt', offset: 0 },
}
const found: BiliVideo = { ...original, ...community, language: 'ja' }
const noSearch = () => assert.fail('Unexpected external search')

it('shares a YouTube ID across watch and short links, keeping Bilibili keys independent', async () => {
  assert.equal(videoKey(original.url), 'ep401')
  assert.equal(await activeVideoKey(1, 'https://youtu.be/abcD1234efg?t=3'), 'yt:abcD1234efg')
  assert.equal(videoKey('https://www.youtube.com/watch?v=abcD1234efg&list=z'), 'yt:abcD1234efg')
  assert.equal(videoKey('https://www.youtube.com/@jp-vlog'), undefined)
})

it('only searches for a verified Bilibili episode without native or manually attached Japanese', async () => {
  for (const video of [
    { ...original, ja: community.ja },
    { ...original, ja: community.ja, auto: true },
    { ...original, episode: undefined },
    { ...original, id: 'BV0123456789:2' },
    { ...original, id: 'yt:abcD1234efg' },
  ])
    assert.equal(await resolveSubtitles(video, undefined, true, signal, noSearch), video)
  for (const source of ['official', 'auto', 'import', 'community'] as const) {
    const cached = { ...fromVideo(found), source }
    const result = await resolveSubtitles({ ...original, error: noTracks }, cached, false, signal, noSearch)
    assert.equal(result.error, undefined)
    assert.equal(fromVideo(result, cached).source, source)
  }
  const result = await resolveSubtitles(
    { ...original, error: noTracks },
    undefined,
    false,
    signal,
    () => {},
    async (episode) => {
      assert.deepEqual(episode, original.episode)
      return community
    },
  )
  assert.equal(result.error, undefined)
  assert.deepEqual(fromVideo(result).lines[0], { start: 3, end: 4, ja: 'またね。', zh: '再见。' })
  assert.equal(fromVideo(result).source, 'community')
})

it('keeps Chinese subtitles on a miss or provider failure, and cancels stale searches', async () => {
  const limited = await resolveSubtitles(
    original,
    undefined,
    true,
    signal,
    () => {},
    async () => {
      throw new Error('访问限制')
    },
  )
  assert.match(limited.error!, /访问限制/)
  assert.deepEqual(limited.zh, original.zh)
  const empty = await resolveSubtitles(
    original,
    undefined,
    true,
    signal,
    () => {},
    async () => undefined,
  )
  assert.match(empty.error!, /未匹配/)
  assert.deepEqual(empty.zh, original.zh)
  const controller = new AbortController()
  await assert.rejects(
    resolveSubtitles(
      original,
      undefined,
      true,
      controller.signal,
      () => {},
      async () => {
        controller.abort()
        return community
      },
    ),
    { name: 'AbortError' },
  )
})

it('preserves a manual offset and translations on refresh and prefers a new native Japanese track', async () => {
  const before = await saveVideo(found, undefined, signal)
  before.lines[1]!.zh = '回头见。'
  await db.lessons.put(before)
  const edited = await saveTiming(before, -0.5)
  const next = await saveVideo(found, edited, signal)
  assert.equal(next.community?.offset, -0.5)
  assert.deepEqual(next.lines, edited.lines)
  const native = await saveVideo({ ...original, ja: community.ja, auto: true }, next, signal)
  assert.equal(native.source, 'auto')
  assert.equal(native.community, undefined)
  assert.equal(native.lines[0]?.start, 3)
})

it('keeps previously edited transcripts in history, and does not overwrite a concurrent import', async () => {
  const id = 'ep402'
  const old = {
    ...fromVideo({ ...original, id, ja: [{ start: 1, end: 2, text: '手動の修正' }] }),
    source: 'whisper' as const,
  }
  await db.lessons.put(old)
  const missing = await saveVideo({ ...original, id, zh: [] }, old, signal)
  assert.equal(missing.lines.length, 0)
  assert.deepEqual(await db.lessons.get(id), old)
  const next = await saveVideo({ ...found, id }, old, signal)
  assert.equal(next.source, 'community')
  assert.deepEqual((await db.lessons.get('archive:' + id))?.lines, old.lines)
  const imported = { ...next, source: 'import' as const, updated: next.updated + 20 }
  await db.lessons.put(imported)
  assert.deepEqual(await saveVideo({ ...found, id }, next, signal), imported)
  await assert.rejects(saveVideo({ ...found, id }, imported, AbortSignal.abort()), { name: 'AbortError' })
})
