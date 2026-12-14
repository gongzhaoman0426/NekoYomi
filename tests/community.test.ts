import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it, type TestContext } from 'node:test'
import { findCommunity } from '../src/bili/community'
import { folderSeason, rankSubtitles } from '../src/bili/subtitle-files'

const git = 'https://api.github.com/repos/Ajatt-Tools/kitsunekko-mirror/git/'
const tree = (folder: string) => git + 'trees/main:subtitles/anime_tv/' + encodeURIComponent(folder)
const object = (id: string) => git + 'blobs/' + id.repeat(40)
const file = (path: string, id: string) => ({ path, type: 'blob', mode: '100644', sha: id.repeat(40) })
const meta = file('.kitsuinfo.json', '1')
const blob = (value: string | Buffer) =>
  Response.json({
    encoding: 'base64',
    content: Buffer.from(value).toString('base64').replace(/.{40}/g, '$&\n'),
  })
const info = (anilist_id: number) => blob(JSON.stringify({ entry_type: 'anime_tv', anilist_id }))
const sample = '1\n00:00:00,800 --> 00:00:02,000\nあのね。\n\n2\n00:00:14,000 --> 00:00:16,200\nここだよ。'
const episode = { mediaId: 21087073, number: 1, duration: 18 }

function mock(t: TestContext, answer: (url: string) => Response) {
  const requests: string[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'browser')
  Object.defineProperty(globalThis, 'browser', {
    value: { runtime: { getURL: (p: string) => 'chrome-extension://test' + p } },
    configurable: true,
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'browser', previous)
    else Reflect.deleteProperty(globalThis, 'browser')
  })
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('chrome-extension://test/'))
      return new Response(readFileSync('public' + new URL(url).pathname))
    requests.push(url)
    assert.ok(url.startsWith(git))
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    return answer(url)
  })
  return requests
}

it('makes no external requests for an unknown series or a non-regular episode', async (t) => {
  const requests = mock(t, () => assert.fail())
  assert.equal(await findCommunity({ ...episode, number: 1.5 }), undefined)
  assert.equal(await findCommunity({ ...episode, mediaId: 999999999 }), undefined)
  assert.deepEqual(requests, [])
})

it('honors an explicit season folder and distinguishes romanized titles from language tags', () => {
  const selected = 'Dandadan 2nd Season - 01.ja.srt'
  assert.deepEqual(
    rankSubtitles([selected, 'Dandadan.S01E01.ja.srt'], 1, folderSeason('Dandadan 2nd Season')),
    [selected],
  )
  const title = 'Kobayashi-san Chi no Maid Dragon - 01.ja.srt'
  assert.deepEqual(rankSubtitles([title, 'Show - 01.chi.srt', 'Show - 01.ko.srt', '[en] Show - 01.srt'], 1), [
    title,
  ])
})

it('requires an exact AniList match, refuses symlinks, and never follows remote file URLs', async (t) => {
  const requests = mock(t, (url) =>
    url === object('1')
      ? info(123)
      : Response.json({
          tree: [
            meta,
            { ...file('Show - 01.ja.srt', '2'), url: 'https://invalid.example/file' },
            { ...file('.kitsuinfo.json', '3'), mode: '120000' },
            { ...file('.kitsuinfo.json', '4'), sha: '../../other' },
          ],
        }),
  )
  assert.equal(await findCommunity(episode), undefined)
  assert.deepEqual(requests, [tree('Sousou no Frieren'), object('1')])
})

it('loads only one Japanese release for the matching episode and reuses the verified directory', async (t) => {
  const filename = '[Studio] Show - 01.ja.srt'
  const requests = mock(t, (url) => {
    if (url === object('1')) return info(154587)
    if (url === object('2') || url === object('3')) return blob(sample)
    return Response.json({
      tree: [
        meta,
        file('Show - 01-04.ja.srt', '4'),
        file('Show - 10.ja.srt', '5'),
        { ...file(filename, '2'), url: 'https://invalid.example/' },
        file('Show - 02.ja.srt', '3'),
      ],
    })
  })
  const first = await findCommunity(episode)
  assert.deepEqual(first?.community, { folder: 'Sousou no Frieren', file: filename, offset: 0 })
  assert.deepEqual(first?.ja, [
    { start: 0.8, end: 2, text: 'あのね。' },
    { start: 14, end: 16.2, text: 'ここだよ。' },
  ])
  const second = await findCommunity({ ...episode, number: 2 })
  assert.equal(second?.community.file, 'Show - 02.ja.srt')
  assert.equal(await findCommunity({ ...episode, number: 3 }), undefined)
  assert.deepEqual(requests, [tree('Sousou no Frieren'), object('1'), object('2'), object('3')])
})

it('skips foreign text and mismatched running times before trying another version', async (t) => {
  const requests = mock(t, (url) => {
    if (url === object('1')) return info(140960)
    if (url === object('2')) return blob(sample.replace(/あのね。|ここだよ。/g, 'Hello!'))
    if (url === object('3')) return blob(sample.replace('00:00:16', '00:20:16'))
    if (url === object('4')) return blob(Buffer.from('\ufeff' + sample, 'utf16le'))
    return Response.json({
      tree: [meta, file('A - 01.ja.srt', '2'), file('B - 01.ja.srt', '3'), file('C - 01.ja.srt', '4')],
    })
  })
  const result = await findCommunity({ ...episode, mediaId: 28237119 })
  assert.equal(result?.community.file, 'C - 01.ja.srt')
  assert.equal(result?.ja.at(-1)?.text, 'ここだよ。')
  assert.deepEqual(requests, [tree('SPY×FAMILY'), object('1'), object('2'), object('3'), object('4')])
})

it('refuses untimed articles, incomplete tracks and oversized objects', async (t) => {
  const requests = mock(t, (url) => {
    if (url === object('1')) return info(130003)
    if (url === object('3')) return blob('今ここだよ。\nさようなら。')
    if (url === object('4')) return blob(sample)
    return Response.json({
      tree: [
        meta,
        { ...file('A - 01.ja.srt', '2'), size: 1024 * 1024 + 1 },
        file('B - 01.ja.srt', '3'),
        file('C - 01.ja.srt', '4'),
      ],
    })
  })
  assert.equal(await findCommunity({ ...episode, mediaId: 28339735, duration: 1400 }), undefined)
  assert.deepEqual(requests, [tree('Bocchi the Rock!'), object('1'), object('3'), object('4')])
})

it('distinguishes missing entries from rate limits, network failure and cancellation', async (t) => {
  const current = { ...episode, mediaId: 22718131 }
  let status = 404
  const controller = new AbortController()
  const requests = mock(t, () => {
    if (status === 0) controller.abort()
    if (status === -1) throw new Error('secret')
    return new Response(null, {
      status: status || 500,
      headers: { 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 600) },
    })
  })
  assert.equal(await findCommunity(current), undefined)
  status = 429
  await assert.rejects(findCommunity(current), /访问限制.*\d+:\d\d:\d\d/)
  status = -1
  await assert.rejects(findCommunity(current), /暂时无法读取 AJATT/)
  status = 0
  await assert.rejects(findCommunity(current, controller.signal), { name: 'AbortError' })
  await assert.rejects(findCommunity(current, controller.signal), { name: 'AbortError' })
  assert.equal(requests.length, 4)
})
