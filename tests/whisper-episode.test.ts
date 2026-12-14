import assert from 'node:assert/strict'
import { it, type TestContext } from 'node:test'
import { episodeAudio } from '../src/whisper/episode'

const base = 'https://www.bilibili.com/bangumi/play/'
const cdn = 'https://a.bilivideo.com/'
const track = (file = 'aac', bandwidth = 64000) => ({
  base_url: cdn + file + '.m4s?token=sensitive',
  mime_type: 'audio/mp4',
  codecs: 'mp4a.40.2',
  bandwidth,
  size: 0,
  is_drm: false,
})

function setup(t: TestContext, response: (signal: AbortSignal) => Response | Promise<Response>) {
  const controller = new AbortController()
  const current = { cid: 44, epid: 22 }
  const location = { href: base + 'ep22' }
  const canonical = { href: base + 'ep22' }
  const video = { is_drm: false, is_preview: false, dash: { audio: [track()] } }
  const play = {
    play_video_type: 'whole',
    play_check: { play_detail: 'PLAY_WHOLE' },
    plugins: [{ name: 'AreaLimitPanel', config: { is_block: false } }],
    arc: { cid: 44 },
    supplement: { ogv_episode_info: { episode_id: 22 }, ogv_season_info: { season_id: 33 } },
    video_info: video,
  }
  const info = { code: 0, result: play }
  const site = {
    __playinfo__: info as typeof info | undefined,
    __PLAYURL_HYDRATE_DATA__: structuredClone(info),
    player: { getVideoInfo: () => current },
    __nekoYomiAudio: undefined as Map<string, unknown> | undefined,
  }
  const calls: Array<{ url: string; init: RequestInit }> = []
  const scripts: Array<{ world: string; target: { tabId: number; documentIds?: string[] } }> = []
  async function executeScript(
    script: (typeof scripts)[number] & {
      func: (...args: unknown[]) => unknown
      args?: unknown[]
    },
  ) {
    scripts.push(script)
    return [{ documentId: 'doc1', result: await script.func(...(script.args ?? [])) }]
  }
  const overrides = {
    location,
    window: site,
    document: { querySelector: () => canonical },
    browser: { scripting: { executeScript } },
    fetch: (url: string, init: RequestInit) => {
      calls.push({ url, init })
      return response(init.signal!)
    },
  }
  for (const [key, value] of Object.entries(overrides)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  return {
    current,
    location,
    canonical,
    info,
    site,
    play,
    video,
    calls,
    scripts,
    controller,
    read: (key = 'ep22') => episodeAudio(42, key, controller.signal),
  }
}

it('reads the lowest bitrate AAC stream without credentials in document-pinned blocks', async (t) => {
  const first = Buffer.alloc(1536 * 1024 + 1, 243)
  const last = Buffer.from([0, 1, 2, 254, 255, 32])
  const state = setup(
    t,
    () =>
      new Response(
        new ReadableStream({
          start(out) {
            out.enqueue(first)
            out.enqueue(last)
            out.close()
          },
        }),
      ),
  )
  state.location.href = base + 'ss33'
  state.video.dash.audio = [track('high', 180000), track(), { ...track('bad', 99), mime_type: 'video/mp4' }]
  const result = await state.read()
  assert.equal(result, Buffer.concat([first, last]).toString('base64'))
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0]!.url, track().base_url)
  assert.equal(state.calls[0]!.init.credentials, 'omit')
  assert.equal(state.calls[0]!.init.redirect, 'error')
  assert.equal(state.calls[0]!.init.cache, 'no-store')
  assert.deepEqual(
    state.scripts.map((s) => s.world),
    ['MAIN', 'ISOLATED', 'ISOLATED', 'MAIN'],
  )
  for (const script of state.scripts.slice(1))
    assert.deepEqual(script.target, { tabId: 42, documentIds: ['doc1'] })
  assert.equal(state.site.__nekoYomiAudio?.size, 0)
})

it('only uses hydration metadata when the current player response is absent', async (t) => {
  const state = setup(t, () => new Response('abc'))
  state.info.code = -10403
  await assert.rejects(state.read(), /权限/)
  assert.equal(state.calls.length, 0)
  state.site.__playinfo__ = undefined
  assert.equal(await state.read(), 'YWJj')
})

it('refuses previews, protected content, blocked episodes, and unverified uploads without requests', async (t) => {
  const s = setup(t, () => new Response('abc'))
  s.video.is_drm = true
  await assert.rejects(s.read(), /权限/)
  s.video.is_drm = false
  s.video.is_preview = true
  await assert.rejects(s.read(), /权限/)
  s.video.is_preview = false
  s.play.plugins[0]!.config.is_block = true
  await assert.rejects(s.read(), /权限/)
  s.play.plugins = []
  s.play.play_check.play_detail = 'PLAY_PREVIEW'
  await assert.rejects(s.read(), /权限/)
  s.play.play_check.play_detail = 'PLAY_WHOLE'
  s.play.play_video_type = 'preview'
  await assert.rejects(s.read(), /权限/)
  await assert.rejects(s.read('BV0123456789:2'), /边播边转/)
  assert.equal(s.calls.length, 0)
})

it('checks current video identity before requesting audio and after each complete transfer', async (t) => {
  const s = setup(t, () => {
    s.current.epid = 99
    return new Response('abc')
  })
  s.location.href = base + 'ss77'
  await assert.rejects(s.read(), /切换/)
  s.location.href = base + 'ss33'
  s.canonical.href = base + 'ep55'
  await assert.rejects(s.read(), /切换/)
  s.canonical.href = base + 'ep22'
  s.current.cid = 45
  await assert.rejects(s.read(), /切换/)
  s.current.cid = 44
  s.play.supplement.ogv_episode_info.episode_id = 99
  await assert.rejects(s.read(), /切换/)
  s.play.supplement.ogv_episode_info.episode_id = 22
  assert.equal(s.calls.length, 0)
  await assert.rejects(s.read(), /切换/)
  assert.equal(s.calls.length, 1)
})

it('refuses offsite links, credentials, invalid codecs, and oversized or partial audio', async (t) => {
  let response = () => new Response('abc', { headers: { 'content-length': String(39 * 1024 * 1024) } })
  const s = setup(t, () => response())
  for (const url of [
    'http://a.bilivideo.com/a.m4s',
    'https://a.bilivideo.com.evil.test/a.m4s',
    'https://xyz@a.bilivideo.cn/a.m4s',
    'https://a.bilivideo.cn/a.mp4',
  ]) {
    s.video.dash.audio = [{ ...track(), base_url: url }]
    await assert.rejects(s.read(), /边播边转/)
  }
  for (const x of [{ codecs: 'ac3' }, { is_drm: true }, { mime_type: 'video/mp4' }]) {
    s.video.dash.audio = [{ ...track(), ...x }]
    await assert.rejects(s.read(), /边播边转/)
  }
  s.video.dash.audio = [{ ...track(), size: 38 * 1024 * 1024 + 1 }]
  await assert.rejects(s.read(), /38 MiB/)
  assert.equal(s.calls.length, 0)
  s.video.dash.audio = [{ ...track(), size: 12 }]
  await assert.rejects(s.read(), /38 MiB/)
  response = () => new Response('abc', { status: 206 })
  await assert.rejects(s.read(), /完整/)
  response = () => new Response('abc')
  await assert.rejects(s.read(), /完整/)
  response = () => {
    throw new Error('Cannot fetch ' + track().base_url)
  }
  await assert.rejects(
    s.read(),
    (e: Error) => !e.message.includes('sensitive') && e.message.includes('边播边转'),
  )
  assert.equal(s.site.__nekoYomiAudio?.size, 0)
})

it('propagates cancellation to the pending request and releases page resources', async (t) => {
  const s = setup(
    t,
    (signal) =>
      new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        s.controller.abort()
      }),
  )
  await assert.rejects(s.read(), { name: 'AbortError' })
  assert.equal(s.calls[0]?.init.signal?.aborted, true)
  assert.equal(s.site.__nekoYomiAudio?.size, 0)
  await assert.rejects(s.read(), { name: 'AbortError' })
  assert.equal(s.calls.length, 1)
})
