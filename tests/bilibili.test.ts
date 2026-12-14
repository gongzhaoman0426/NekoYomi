import assert from 'node:assert/strict'
import { it, type TestContext } from 'node:test'
import { activeVideoKey, controlVideo, extractVideo, videoKey } from '../src/bilibili'

const base = 'https://www.bilibili.com'
const bvid = 'BV1v64y1Q78o'
const watch = base + '/video/' + bvid
const track = (key: string, lan: string, lan_doc = '') => ({
  lan,
  lan_doc,
  subtitle_url: '//aisubtitle.hdslb.com/' + key,
})
const captions = (...subtitles: ReturnType<typeof track>[]) => ({
  code: 0,
  data: { subtitle: { subtitles } },
})
const text = (content: string) => ({ body: [{ from: 0, to: 2.4, content }] })

function page(
  t: TestContext,
  href: string,
  api: (url: URL) => unknown,
  options: {
    site?: object
    document?: object
  } = {},
) {
  const location = { href }
  const urls: URL[] = []
  const executeScript = async (script: {
    world: string
    target: { tabId: number; documentIds?: string[] }
    func: (...args: unknown[]) => unknown
    args?: unknown[]
  }) => {
    assert.equal(script.world, 'MAIN')
    assert.equal(script.target.tabId, 123)
    return [{ documentId: 'doc1', result: await script.func(...(script.args ?? [])) }]
  }
  const globals = {
    location,
    browser: { scripting: { executeScript } },
    document: options.document ?? { title: '看番_哔哩哔哩', querySelector: () => null },
    window: options.site ?? { __INITIAL_STATE__: { videoData: { bvid, aid: 456, cid: 789 } } },
    fetch: async (input: string, init: RequestInit) => {
      const url = new URL(input)
      urls.push(url)
      assert.equal(init.credentials, url.hostname === 'api.bilibili.com' ? 'include' : 'omit')
      const result = api(url)
      return result instanceof Response ? result : Response.json(result)
    },
  }
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  return { urls, location }
}

it('canonicalizes watch links while keeping parts and episodes separate', () => {
  assert.equal(videoKey(watch + '/?spm_id_from=123&t=2#ignored'), bvid + ':1')
  assert.equal(videoKey(watch + '?p=2'), bvid + ':2')
  assert.equal(videoKey('https://m.bilibili.com/video/av212/?p=9'), 'av212:9')
  assert.equal(videoKey(base + '/bangumi/play/ep22/'), 'ep22')
  assert.equal(videoKey(base + '/bangumi/play/ss33?ep_id=44'), 'ep44')
  assert.equal(videoKey(base + '/bangumi/play/ss33'), 'ss33')
  assert.equal(videoKey(base + '/zh-Hans/bangumi/play/ep22'), 'ep22')
  assert.equal(videoKey(base + '/zh-Hant/video/' + bvid), bvid + ':1')
  assert.equal(videoKey(watch.replace('.com', '.com.example')), undefined)
  assert.equal(videoKey(base + '/bangumi/play/ep123bad'), undefined)
  assert.equal(videoKey(base + '/video/BVabc'), undefined)
})

it('fetches official Japanese first and retains an independent simplified Chinese track', async (t) => {
  const { urls } = page(t, watch, (url) =>
    url.hostname === 'api.bilibili.com'
      ? captions(
          track('en', 'en'),
          track('tw', 'zh-Hant'),
          track('jp-ai', 'ai-ja'),
          track('zh', 'zh-CN'),
          track('jp', 'ja-JP'),
        )
      : text(url.pathname),
  )
  const result = await extractVideo(123)
  assert.equal(result.title, '看番')
  assert.equal(result.id, videoKey(result.url))
  assert.equal(result.auto, false)
  assert.equal(result.language, 'ja')
  assert.equal(result.ja[0].text, '/jp')
  assert.equal(result.zh[0].text, '/zh')
  assert.deepEqual(
    urls.map((u) => u.pathname),
    ['/x/player/wbi/v2', '/jp', '/zh'],
  )
})

it('retries failed Japanese URLs with Japanese ASR and cleans malformed cues', async (t) => {
  const { urls } = page(t, watch, (url) => {
    if (url.pathname === '/broken') return new Response('', { status: 404 })
    if (url.pathname === '/auto')
      return {
        body: [
          { from: 4, to: 3, content: ' 次     の\n    セリフ ' },
          { from: '1', to: 3, content: '学校' },
          { from: 1, content: '学校' },
          { from: -1, content: 'NG' },
          { from: 8, content: '' },
          { from: 2, content: 45 },
        ],
      }
    return captions(track('en', 'en'), track('auto', 'AI_ja_JP'), track('broken', 'und', '日本語'))
  })
  const result = await extractVideo(123)
  assert.equal(result.auto, true)
  assert.deepEqual(result.ja, [
    { start: 1, end: 3, text: '学校' },
    { start: 4, end: 6, text: '次 の\nセリフ' },
  ])
  assert.deepEqual(
    urls.map((u) => u.pathname),
    ['/x/player/wbi/v2', '/broken', '/auto'],
  )
})

it('keeps Chinese as Chinese when Japanese is unavailable', async (t) => {
  page(t, watch, (url) =>
    url.pathname === '/zh' ? text('你好') : captions(track('zh', 'ai-zh'), track('en', 'en')),
  )
  const result = await extractVideo(123)
  assert.deepEqual(result.ja, [])
  assert.equal(result.zh[0].text, '你好')
  assert.equal(result.auto, true)
  assert.equal(result.fallback, undefined)
})

it('returns other-language material for translation without labelling it Japanese', async (t) => {
  page(t, watch, (url) => (url.pathname === '/ko' ? text('안녕') : captions(track('ko', 'ko-KR'))))
  const result = await extractVideo(123)
  assert.deepEqual(result.ja, [])
  assert.deepEqual(result.zh, [])
  assert.equal(result.language, 'ko-kr')
  assert.equal(result.fallback?.[0].text, '안녕')
})

it('resolves multipart uploads from metadata after stale SPA state', async (t) => {
  const { urls } = page(t, base + '/video/av555?p=2', (url) => {
    if (url.pathname.endsWith('/view'))
      return {
        code: 0,
        data: {
          title: '剧集',
          aid: 555,
          cid: 1,
          pages: [
            { page: 1, cid: 1 },
            { page: 2, cid: 2, part: '新学期' },
          ],
        },
      }
    return { code: 0, data: { need_login_subtitle: true, subtitle: { subtitles: [] } } }
  })
  const result = await extractVideo(123)
  assert.equal(urls[1].searchParams.get('cid'), '2')
  assert.equal(result.title, '剧集 · P2 新学期')
  assert.match(result.error!, /登录/)
})

it('never substitutes a different part or episode', async (t) => {
  const { urls } = page(t, watch + '?p=3', () => ({ data: { bvid, aid: 456, cid: 789 } }))
  assert.match((await extractVideo(123)).error!, /第 3/)
  assert.equal(urls.length, 1)
})

it('resolves the current bangumi episode from the season including extras after a SPA navigation', async (t) => {
  const { urls } = page(
    t,
    base + '/bangumi/play/ep9',
    (url) => {
      if (url.pathname.endsWith('/season'))
        return {
          code: 0,
          result: {
            season_id: 8,
            title: '新番',
            episodes: [{ id: 3, aid: 22, cid: 33 }],
            section: [{ episodes: [{ id: 9, aid: 44, cid: 55, show_title: '特别篇' }] }],
          },
        }
      return url.pathname === '/JP' ? text('朝') : captions(track('JP', 'jp'))
    },
    { site: { __INITIAL_STATE__: { epInfo: { id: 3, aid: 22, cid: 33 } } } },
  )
  const result = await extractVideo(123)
  assert.equal(result.id, 'ep9')
  assert.equal(result.title, '新番 · 特别篇')
  assert.equal(result.ja[0].text, '朝')
  assert.equal(urls[0].searchParams.get('ep_id'), '9')
  assert.deepEqual(Object.fromEntries(urls[1].searchParams), {
    aid: '44',
    cid: '55',
  })
})

it('uses the actual playing episode on season links and explains absent subtitle tracks', async (t) => {
  const href = base + '/bangumi/play/ss22'
  const { urls } = page(
    t,
    href,
    (url) =>
      url.pathname.endsWith('/season')
        ? {
            result: {
              season_id: 22,
              episodes: [
                { id: 1, aid: 2, cid: 3 },
                { id: 4, aid: 5, cid: 6 },
              ],
            },
          }
        : captions(),
    { site: { player: { getVideoInfo: () => ({ cid: 6 }) } } },
  )
  assert.equal(await activeVideoKey(123, href), 'ep4')
  const result = await extractVideo(123)
  assert.match(result.error!, /独立字幕/)
  assert.equal(result.id, 'ep4')
  assert.equal(result.id, videoKey(result.url))
  assert.deepEqual(Object.fromEntries(urls[1].searchParams), { aid: '5', cid: '6' })
  assert.equal(urls.at(-1)?.searchParams.get('ep_id'), '4')
})

it('reads current SSR episode metadata and notices canonical changes on the same season URL', async (t) => {
  const href = base + '/zh-Hans/bangumi/play/ss33'
  const canonical = { href: base + '/zh-Hans/bangumi/play/ep22' }
  const { urls } = page(t, href, () => captions(), {
    site: {
      __playinfo__: {
        result: {
          arc: { aid: 444, cid: 555 },
          supplement: {
            ogv_episode_info: { episode_id: 22, index_title: '1', long_title: '约定' },
            ogv_season_info: { season_id: 33 },
          },
        },
      },
    },
    document: { title: '故事-番剧-高清独家在线观看-bilibili-哔哩哔哩', querySelector: () => canonical },
  })
  assert.equal(await activeVideoKey(123, href), 'ep22')
  const result = await extractVideo(123)
  assert.equal(result.id, 'ep22')
  assert.equal(result.title, '故事 · 1 约定')
  assert.equal(urls[0].searchParams.get('ep_id'), '22')
  assert.equal(urls[1].searchParams.get('cid'), '555')
  canonical.href = base + '/zh-Hans/bangumi/play/ep23'
  assert.equal(await activeVideoKey(123, href), 'ep23')
})

it('never falls back to the first episode on an unresolved season page', async (t) => {
  const { urls } = page(t, base + '/bangumi/play/ss33', () => captions())
  assert.match((await extractVideo(123)).error!, /选择.*单集/)
  assert.equal(urls.length, 0)
})

it('discards a download that finishes after switching to another part', async (t) => {
  const { location } = page(t, watch, (url) => {
    if (url.pathname !== '/JP') return captions(track('JP', 'ja'))
    location.href = watch + '?p=2'
    return text('前の動画')
  })
  await assert.rejects(extractVideo(123), /切换/)
})

it('controls BWP media in the player instead of a page preview', async (t) => {
  const video = {
    paused: true,
    currentTime: 20,
    duration: 42,
    querySelector: () => null,
    play() {
      this.paused = false
    },
    pause() {
      this.paused = true
    },
  }
  const stage = { querySelector: (selector: string) => (selector === 'bwp-video' ? video : null) }
  page(t, watch, () => null, { document: { querySelector: () => stage } })
  assert.deepEqual(await controlVideo(123, 'state'), { time: 20, duration: 42, playing: false })
  assert.equal((await controlVideo(123, 'play')).playing, true)
  assert.equal((await controlVideo(123, 'seek', 12)).time, 12)
  assert.equal((await controlVideo(123, 'toggle')).playing, false)
})

it('supports an opaque player through the Bilibili API', async (t) => {
  let playing = true,
    time = 1
  const playerRaw = {
    getCurrentTime: () => time,
    getState: () => (playing ? 'PLAYING' : 'PAUSED'),
    pause() {
      playing = false
    },
    seek(value: number) {
      time = value
    },
  }
  page(t, watch, () => null, { document: { querySelector: () => null }, site: { playerRaw } })
  assert.equal((await controlVideo(123, 'pause')).playing, false)
  assert.equal((await controlVideo(123, 'seek', 11)).time, 11)
})

const ep9 = base + '/bangumi/play/ep9'
const seasonData = {
  code: 0,
  result: {
    title: '校园',
    season_id: 5,
    type: 1,
    episodes: [
      { id: 8, aid: 3, cid: 4, title: '1' },
      { id: 9, aid: 44, cid: 55, title: '2', long_title: '新学期' },
    ],
  },
}
it('follows yt-dlp episode selection and sends only aid and cid even with a stale matching SSR id', async (t) => {
  const { urls } = page(
    t,
    ep9,
    (url) => {
      if (url.pathname.endsWith('/season')) return seasonData
      if (url.pathname.endsWith('/wbi/v2')) return captions(track('jp?auth_key=signed', 'ja'))
      return text('元気？')
    },
    { site: { __INITIAL_STATE__: { epInfo: { id: 9, aid: 99, cid: 100 } } } },
  )
  const result = await extractVideo(123)
  assert.equal(result.title, '校园 · 2 新学期')
  assert.equal(result.ja[0]?.text, '元気？')
  assert.deepEqual(
    urls.map((u) => u.href),
    [
      'https://api.bilibili.com/pgc/view/web/season?ep_id=9',
      'https://api.bilibili.com/x/player/wbi/v2?aid=44&cid=55',
      'https://aisubtitle.hdslb.com/jp?auth_key=signed',
    ],
  )
})
it('accepts the confirmed empty protobuf, checks the legacy listing and never treats danmaku as dialogue', async (t) => {
  const { urls } = page(t, ep9, (url) => {
    if (url.pathname.endsWith('/season')) return seasonData
    if (url.pathname.endsWith('/web/view')) return new Response(Uint8Array.of(10, 0))
    return captions()
  })
  const result = await extractVideo(123)
  assert.deepEqual(
    urls.map((u) => u.pathname),
    ['/pgc/view/web/season', '/x/player/wbi/v2', '/x/v2/subtitle/web/view', '/x/player/v2'],
  )
  assert.deepEqual(Object.fromEntries(urls[2]!.searchParams), {
    oid: '55',
    pid: '44',
    type: '1',
    context_ext: '{"video_type":2,"season_type":1}',
  })
  assert.match(result.error!, /没有可读取的独立字幕轨/)
  assert.deepEqual(result.ja, [])
})
it('retries missing Japanese against the new JSON envelope, keeping earlier Chinese and skipping duplicate downloads', async (t) => {
  const { urls } = page(t, ep9, (url) => {
    if (url.pathname.endsWith('/season')) return seasonData
    if (url.pathname.endsWith('/wbi/v2')) return captions(track('ch', 'zh-Hans'), track('not-found', 'ja'))
    if (url.pathname.endsWith('/web/view'))
      return captions(track('ch', 'zh-Hans'), track('tokyo', 'ja'), track('machine', 'ai-ja'))
    if (url.pathname === '/not-found') return new Response('', { status: 404 })
    return text(url.pathname)
  })
  const result = await extractVideo(123)
  assert.equal(result.ja[0]?.text, '/tokyo')
  assert.equal(result.zh[0]?.text, '/ch')
  assert.deepEqual(
    urls.filter((u) => u.hostname.endsWith('hdslb.com')).map((u) => u.pathname),
    ['/not-found', '/ch', '/tokyo'],
  )
})
it('accepts usable subtitle tracks on the legacy endpoint after two failed calls', async (t) => {
  page(t, ep9, (url) => {
    if (url.pathname.endsWith('/season')) return seasonData
    if (url.pathname.endsWith('/wbi/v2')) return { code: -404 }
    if (url.pathname.endsWith('/web/view')) return new Response('bad response')
    if (url.pathname === '/x/player/v2') return captions(track('ja', 'ja'))
    return text('空')
  })
  assert.equal((await extractVideo(123)).ja[0]?.text, '空')
})
it('distinguishes unexpected data from an empty catalog', async (t) => {
  page(t, ep9, (url) => {
    if (url.pathname.endsWith('/season')) return seasonData
    if (url.pathname.endsWith('/web/view')) return new Response('<html>Not a catalog</html>')
    return captions()
  })
  assert.match((await extractVideo(123)).error!, /未能读取/)
})
it('ends extraction at an explicit login requirement without probing secondary endpoints', async (t) => {
  const { urls } = page(t, ep9, (url) =>
    url.pathname.endsWith('/season')
      ? seasonData
      : { code: 0, data: { need_login_subtitle: true, subtitle: { subtitles: [] } } },
  )
  assert.match((await extractVideo(123)).error!, /登录/)
  assert.equal(urls.length, 2)
})
it('does not reuse a stale episode when the official catalog is missing that episode', async (t) => {
  const { urls } = page(t, base + '/bangumi/play/ep22', () => seasonData, {
    site: { __INITIAL_STATE__: { epInfo: { id: 22, aid: 99, cid: 100 } } },
  })
  assert.match((await extractVideo(123)).error!, /未找到当前剧集/)
  assert.equal(urls.length, 1)
})
it('rejects tracks served for the wrong cid', async (t) => {
  const { urls } = page(t, ep9, (url) =>
    url.pathname.endsWith('/season')
      ? seasonData
      : { code: 0, data: { cid: 4, subtitle: { subtitles: [track('j', 'ja')] } } },
  )
  assert.match((await extractVideo(123)).error!, /不匹配/)
  assert.equal(urls.length, 2)
})
it('reports a regional restriction without trying subtitle requests', async (t) => {
  const { urls } = page(t, ep9, () => ({
    code: 0,
    result: { episodes: [{ id: 9, cid: 44, aid: 55, rights: { area_limit: 1 } }] },
  }))
  assert.match((await extractVideo(123)).error!, /地区/)
  assert.equal(urls.length, 1)
})
