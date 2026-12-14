import assert from 'node:assert/strict'
import { it, type TestContext } from 'node:test'
import { extractYouTube, youtubeKey } from '../src/youtube'
import { parseTimedText, rankTracks, readTracks, type Track } from '../src/youtube/captions'

const id = 'JP-vlog_123'
const key = 'yt:' + id
const url = 'https://www.youtube.com/watch?v=' + id
const track = (languageCode: string, params = '') => ({
  baseUrl: '/api/timedtext?v=' + id + '&lang=' + languageCode + params,
  languageCode,
})
const json3 = (text: string) =>
  JSON.stringify({ events: [{ tStartMs: 1200, dDurationMs: 2500, segs: [{ utf8: text }] }] })

it('canonicalises watch, Shorts, live replay and share URLs, ignoring playlists and timestamps', () => {
  for (const link of [
    url + '&list=1&t=8',
    'https://m.youtube.com/watch?v=' + id,
    'https://youtube.com/shorts/' + id + '?feature=share',
    'https://www.youtube.com/live/' + id + '/',
    'https://youtu.be/' + id + '?si=shareToken',
  ])
    assert.equal(youtubeKey(link), key)
  for (const link of [
    'not a URL',
    url.replace('www.', 'not'),
    url.replace('.com/', '.com.bad/'),
    url + 'X',
    url.replace('/watch?', '/results?'),
    'https://www.youtube.com/@channel',
    'https://youtu.be/foo/' + id,
    'http://youtube.com/watch?v=' + id,
  ])
    assert.equal(youtubeKey(link), undefined)
})

it('parses individual timed JSON3 events and VTT, skips empty ASR windows and malformed responses', () => {
  const data = {
    events: [
      { tStartMs: 0, dDurationMs: 0, segs: [] },
      { tStartMs: 1200, dDurationMs: 2500, segs: [{ utf8: '今日' }, { utf8: 'は。' }] },
      { tStartMs: 2800, dDurationMs: 100, segs: [{ utf8: '\n' }] },
      { tStartMs: 3000, segs: [{ utf8: '駅まで。' }] },
      { tStartMs: -1, segs: [{ utf8: '無効' }] },
    ],
  }
  assert.deepEqual(parseTimedText(JSON.stringify(data)), [
    { start: 1.2, end: 3.7, text: '今日は。' },
    { start: 3, end: 5, text: '駅まで。' },
  ])
  assert.deepEqual(parseTimedText('WEBVTT\n\n00:10.000 --> 00:11.500\n駅まで。'), [
    { start: 10, end: 11.5, text: '駅まで。' },
  ])
  for (const value of ['{}', '{invalid', 'error', '', '<!DOCTYPE html><title>Not available</title>'])
    assert.deepEqual(parseTimedText(value), [])
})

it('uses the creator’s own Japanese and simplified Chinese tracks over ASR, ignores auto-translations, other videos and untrusted hosts', async () => {
  const tracks = rankTracks(
    [
      { languageCode: 'ja', kind: 'asr', body: json3('自動') },
      track('ja', '&tlang=zh'),
      track('en', '&tlang=ja'),
      { ...track('zh'), baseUrl: 'https://example.org/api/timedtext?lang=zh' },
      { ...track('ja'), baseUrl: '/api/timedtext?v=wrong&lang=ja' },
      { ...track('ja'), baseUrl: 'https://www.youtube.com/watch?v=' + id },
      track('zh-TW'),
      track('ja-JP'),
      track('zh-Hans'),
      track('en'),
    ],
    id,
  )
  const calls: string[] = []
  const result = await readTracks(tracks, async (addr) => {
    const language = new URL(addr).searchParams.get('lang')!
    calls.push(language)
    return json3(language)
  })
  assert.equal(tracks.length, 5)
  assert.deepEqual(calls.sort(), ['ja-JP', 'zh-Hans'])
  assert.equal(result.ja[0].text, 'ja-JP')
  assert.equal(result.zh[0].text, 'zh-Hans')
  assert.equal(result.auto, false)
})

it('uses native ASR if human captions are unavailable, preserves separate starts for seeking', async () => {
  const data = await readTracks(
    rankTracks(
      [
        track('ja'),
        {
          languageCode: 'ja',
          vssId: 'a.ja',
          cues: [
            { start: 0, end: 5, text: '今日は。' },
            { start: 0, end: 5, text: '今日は。' },
            { start: 3, end: 7, text: '駅まで。' },
          ],
        },
      ],
      id,
    ),
    async () => '',
  )
  assert.deepEqual(data.ja, [
    { start: 0, end: 3, text: '今日は。' },
    { start: 3, end: 7, text: '駅まで。' },
  ])
  assert.equal(data.auto, true)
  const english = await readTracks(rankTracks([{ languageCode: 'en', body: json3('Only English') }], id))
  assert.deepEqual(english.ja, [])
  assert.equal(english.fallback?.[0].text, 'Only English')
})

function page(t: TestContext, tracks: Track[], controls?: unknown, watch?: unknown) {
  const playerInfo = {
    videoDetails: { videoId: id, title: '散歩の一日' },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: tracks } },
  }
  const captured: Track[] = []
  const player = {
    getPlayerResponse: () => playerInfo,
    querySelector: (s: string) => (s === '.ytp-subtitles-button' ? controls : null),
  }
  const location = new URL(url)
  const document = {
    scripts: [],
    title: 'My channel',
    querySelector: (s: string) =>
      s === '#movie_player' ? player : s.startsWith('ytd-watch-flexy') ? watch : null,
  }
  const browser = {
    scripting: {
      executeScript: async ({ func, args }: { func: (...a: unknown[]) => unknown; args: unknown[] }) => [
        { documentId: 'document', result: await func(...args) },
      ],
    },
  }
  const window = {
    ytInitialPlayerResponse: { videoDetails: { videoId: 'abcdefghijk', title: 'Previous page' } },
    __nekoYomiCaptions: Object.assign(() => captured, { version: 2 }),
  }
  for (const [name, value] of Object.entries({ window, location, document, browser })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  return { captured, location, player, playerInfo, document }
}

it('waits for the active audio track and reads its runtime URL ahead of the initial page URL', async (t) => {
  const { player } = page(t, [track('ja', '&kind=asr')])
  let reads = 0
  Object.assign(player, {
    getVideoData: () => ({ video_id: id }),
    getAudioTrack: () => ({
      captionTracks:
        ++reads < 2
          ? []
          : [
              {
                url: track('ja', '&kind=asr&runtime=1').baseUrl,
                languageCode: 'ja',
                kind: 'asr',
              },
            ],
    }),
  })
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (address: string) => {
    urls.push(address)
    return new Response(address.includes('runtime=1') ? json3('今日は日曜日です。') : '')
  })
  const result = await extractYouTube(1, key)
  assert.deepEqual(
    result.ja.map((c) => c.text),
    ['今日は日曜日です。'],
  )
  assert.equal(result.auto, true)
  assert.equal(urls.length, 1)
})

it('selects Japanese ASR while auto-translate to Simplified Chinese is on, then restores it', async (t) => {
  const { player, captured } = page(t, [track('ja', '&kind=asr')])
  const source = { languageCode: 'ja', kind: 'asr', vss_id: 'a.ja' }
  const translated = { ...source, translationLanguage: { languageCode: 'zh-Hans' } }
  let selected: typeof source | typeof translated = translated
  const changes: unknown[] = []
  Object.assign(player, {
    getOption: (_module: string, option: string) => (option === 'tracklist' ? [source] : selected),
    setOption: (_module: string, option: string, next: typeof selected) => {
      assert.equal(option, 'track')
      changes.push(next)
      selected = next
      if (!('translationLanguage' in next) && next.kind === 'asr')
        captured.push({ languageCode: 'ja', kind: 'asr', body: json3('日本語を勉強します。') })
    },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(''))
  const result = await extractYouTube(1, key)
  assert.equal(result.ja[0]?.text, '日本語を勉強します。')
  assert.equal(result.auto, true)
  assert.equal(changes.length, 2)
  assert.deepEqual(selected, translated)
})

it('tries another format on 204, empty events or a non-caption page', async (t) => {
  page(t, [track('ja')])
  let initial: Response
  t.mock.method(globalThis, 'fetch', async (url: string) =>
    url.includes('fmt=json3') ? new Response(json3('日本語の字幕')) : initial,
  )
  for (initial of [
    new Response(null, { status: 204 }),
    new Response('{"events":[]}'),
    new Response('<html>Try again</html>'),
  ]) {
    assert.equal((await extractYouTube(1, key)).ja[0]?.text, '日本語の字幕')
  }
})

it('rechecks captured responses even if CC controls are hidden', async (t) => {
  const { captured } = page(t, [track('ja')])
  t.mock.method(globalThis, 'fetch', async () => {
    captured.push({ languageCode: 'ja', body: json3('聞こえますか。') })
    return new Response('')
  })
  assert.equal((await extractYouTube(1, key)).ja[0]?.text, '聞こえますか。')
})

it('waits when the title arrives before any caption track', async (t) => {
  const { player, playerInfo } = page(t, [])
  let reads = 0
  player.getPlayerResponse = () => {
    if (++reads === 2) playerInfo.captions.playerCaptionsTracklistRenderer.captionTracks.push(track('ja'))
    return playerInfo
  }
  t.mock.method(globalThis, 'fetch', async () => new Response(json3('準備ができました。')))
  assert.equal((await extractYouTube(1, key)).ja[0]?.text, '準備ができました。')
})

it('loads a runtime URL discovered after an empty response without repeating failed requests', async (t) => {
  const { player } = page(t, [track('ja')])
  const seen = new Set<string>()
  t.mock.method(globalThis, 'fetch', async (address: string) => {
    if (seen.has(address)) return new Response(json3('重複リクエスト'))
    seen.add(address)
    Object.assign(player, {
      getAudioTrack: () => ({
        captionTracks: [{ languageCode: 'ja', url: track('ja', '&runtime=late').baseUrl }],
      }),
    })
    return new Response(address.includes('runtime=late') ? json3('新しい字幕です。') : '')
  })
  const result = await extractYouTube(1, key)
  assert.equal(result.ja[0]?.text, '新しい字幕です。')
})

it('does not touch the previous SPA player, even when it has a matching language', async (t) => {
  const { player } = page(t, [track('ja')])
  let toggles = 0
  Object.assign(player, {
    getVideoData: () => ({ video_id: 'AAAAAAAAAAA' }),
    getAudioTrack: () => ({ captionTracks: [{ languageCode: 'ja', url: track('ja', '&old=1').baseUrl }] }),
    getOption: () => ({ languageCode: 'en' }),
    setOption: () => {
      toggles++
    },
  })
  t.mock.method(
    globalThis,
    'fetch',
    async (address: string) => new Response(address.includes('old=1') ? json3('前の動画') : ''),
  )
  const result = await extractYouTube(1, key)
  assert.equal(result.ja.length, 0)
  assert.match(result.error!, /日语轨/)
  assert.equal(toggles, 0)
})

it('restores the original CC state after reading the player’s native response', async (t) => {
  let enabled = false
  const cc = {
    isConnected: true,
    getAttribute: (name: string) => (name === 'aria-pressed' ? String(enabled) : null),
    click() {
      enabled = !enabled
      if (enabled) captured.push({ languageCode: 'ja', kind: 'asr', body: json3('散歩しましょう。') })
    },
  }
  const { captured } = page(t, [track('ja', '&kind=asr')], cc)
  t.mock.method(globalThis, 'fetch', async () => new Response(''))
  const result = await extractYouTube(1, key)
  assert.equal(result.id, key)
  assert.equal(result.title, '散歩の一日')
  assert.equal(result.ja[0].text, '散歩しましょう。')
  assert.equal(result.auto, true)
  assert.equal(enabled, false)
})

it('can read the opened transcript on a matching watch page when a direct request is empty', async (t) => {
  const watch = {
    querySelectorAll: () =>
      [
        ['0:01', '散歩です。'],
        ['0:05', '行こう。'],
      ].map(([time, text]) => ({
        getClientRects: () => [{}],
        querySelector: (s: string) => ({ textContent: s.includes('timestamp') ? time : text }),
      })),
  }
  page(t, [track('ja')], undefined, watch)
  t.mock.method(globalThis, 'fetch', async () => new Response(''))
  const result = await extractYouTube(1, key)
  assert.deepEqual(result.ja, [
    { start: 1, end: 5, text: '散歩です。' },
    { start: 5, end: 8, text: '行こう。' },
  ])
})

it('discards an in-flight caption response if the viewer has switched videos', async (t) => {
  const { location } = page(t, [track('ja')])
  t.mock.method(globalThis, 'fetch', async () => {
    location.search = '?v=abcdefghijk'
    return new Response(json3('前の動画'))
  })
  await assert.rejects(extractYouTube(1, key), /视频已切换/)
})
