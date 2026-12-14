// Run after pnpm build. The browser, extension, iframe, tokenizer and IndexedDB
// are real. YouTube and the native dictionary host are isolated fixtures.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { installReviewClock } from './review-clock.mjs'

const extension = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url))
const macChromium = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), macChromium].find((p) => existsSync(p))
assert.ok(existsSync(join(extension, 'manifest.json')), '请先执行 pnpm build。')
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')

const first = 'jp_vlog-001'
const short = 'jp_vlog-002'
const empty = 'jp_vlog-003'
const ccOnly = 'jp_vlog-004'
const translated = 'jp_vlog-005'
const late = 'jp_vlog-006'
const transcript = 'jp_vlog-007'
const proofread = 'jp_vlog-008'
const origin = 'https://www.youtube.com'
const calls = []
const errors = []

// Simulate the same-document navigation and player replacement of a creator's
// channel. The initial player response deliberately stays on the first video.
function site(first) {
  window.show = (id, path, title, languages, hasCC = false) => {
    history.pushState({}, '', path)
    document.title = title + ' - YouTube'
    const response = {
      videoDetails: { videoId: id, title, lengthSeconds: '90' },
      playabilityStatus: { status: 'OK' },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: languages.map((code) => {
            const auto = code === 'asr'
            const languageCode = auto ? 'ja' : code
            return {
              name: { simpleText: languageCode },
              languageCode,
              vssId: (auto ? 'a.' : '.') + languageCode,
              ...(auto && { kind: 'asr' }),
              baseUrl:
                location.origin +
                '/api/timedtext?v=' +
                id +
                '&lang=' +
                languageCode +
                (auto ? '&kind=asr' : ''),
            }
          }),
        },
      },
    }
    window.ytInitialPlayerResponse ??= response
    const shorts = path.startsWith('/shorts/')
    const shell = document.querySelector('main')
    const current = document.createElement(shorts ? 'ytd-reel-video-renderer' : 'ytd-player')
    if (shorts) current.setAttribute('is-active', '')
    const player = document.createElement('div')
    player.id = shorts ? 'shorts-player' : 'movie_player'
    player.className = 'html5-video-player'
    player.style.cssText = 'width:780px; height:439px'
    player.innerHTML =
      '<div class="html5-video-container"><video class="html5-main-video" style="position:absolute; left:77px; top:9px; width:600px; height:340px"></video></div>'
    const video = player.querySelector('video')
    window.playback = { playing: false, time: 0 }
    const state = window.playback
    Object.defineProperties(video, {
      paused: {
        get() {
          return !state.playing
        },
      },
      duration: { value: 90 },
      currentTime: {
        get() {
          return state.time
        },
        set(t) {
          state.time = t
        },
      },
    })
    video.play = async () => {
      state.playing = true
    }
    video.pause = () => {
      state.playing = false
    }
    player.getPlayerResponse = () => response
    player.getVideoData = () => ({ video_id: id, title })
    player.seekTo = (time) => {
      video.currentTime = time
    }
    if (hasCC === 'translated') {
      const cc = document.createElement('button')
      cc.className = 'ytp-subtitles-button'
      cc.setAttribute('aria-pressed', 'true')
      const source = { languageCode: 'ja', kind: 'asr', vss_id: 'a.ja' }
      let active = { ...source, translationLanguage: { languageCode: 'zh-Hans' } }
      player.getOption = (_, key) => (key === 'tracklist' ? [source] : active)
      player.setOption = (_, key, track) => {
        active = track
        const xhr = new XMLHttpRequest()
        const translate = active.translationLanguage ? '&tlang=zh-Hans' : ''
        xhr.open('GET', '/api/timedtext?v=' + id + '&lang=ja&kind=asr&fixture=cc' + translate)
        xhr.responseType = 'arraybuffer'
        xhr.send()
      }
      player.append(cc)
    } else if (hasCC) {
      const cc = document.createElement('button')
      cc.className = 'ytp-subtitles-button'
      cc.setAttribute('aria-pressed', 'false')
      cc.onclick = () => {
        const enable = cc.getAttribute('aria-pressed') === 'false'
        cc.setAttribute('aria-pressed', String(enable))
        if (enable) void fetch('/api/timedtext?v=' + id + '&lang=ja&fixture=cc')
      }
      player.append(cc)
    }
    current.append(player)
    shell.replaceChildren(current)
    document.dispatchEvent(new Event('yt-navigate-finish', { bubbles: true }))
  }
  window.show(first, '/watch?v=' + first + '&list=123', '東京の朝散歩', ['en', 'asr', 'zh-Hans', 'ja'])
}

async function serve(route) {
  const url = new URL(route.request().url())
  if (url.origin === origin && url.pathname === '/watch') {
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body:
        '<!doctype html><title>YouTube</title><video hidden></video><main style="transform:translateZ(0); overflow:hidden; width:780px"></main><script>(' +
        site.toString() +
        ')(' +
        JSON.stringify(first) +
        ')</script>',
    })
  }
  if (url.origin === origin && url.pathname === '/api/timedtext') {
    const v = url.searchParams.get('v')
    const lang = url.searchParams.get('lang')
    const auto = url.searchParams.get('kind') === 'asr'
    calls.push({ v, lang, auto })
    if (v === proofread && auto && lang === 'ja') {
      return route.fulfill({
        json: {
          events: [
            { tStartMs: 1500, dDurationMs: 2000, segs: [{ utf8: '今から電車に' }] },
            { tStartMs: 3500, dDurationMs: 3500, segs: [{ utf8: '乗って京都へ向かいます' }] },
            { tStartMs: 7250, dDurationMs: 3900, segs: [{ utf8: 'その前に駅で切符を飼います' }] },
          ],
        },
      })
    }
    if (v === translated || v === late || v === transcript) {
      if (!url.searchParams.has('fixture')) return route.fulfill({ status: 200, body: '' })
      const utf8 = url.searchParams.has('tlang')
        ? '自动翻译'
        : v === translated
          ? '日本語を話します。'
          : '後から届いた字幕です。'
      return route.fulfill({ json: { events: [{ tStartMs: 1500, dDurationMs: 2400, segs: [{ utf8 }] }] } })
    }
    if (v === first && !auto && ['ja', 'zh-Hans'].includes(lang) && !url.searchParams.has('tlang')) {
      const sentences =
        lang === 'ja'
          ? ['おはようございます。いい天気ですね！', '駅まで歩きます。']
          : ['早上好。天气真好！', '走着去车站。']
      return route.fulfill({
        json: {
          events: sentences.map((utf8, i) => ({
            tStartMs: i === 0 ? 1000 : 12500,
            dDurationMs: 3000,
            segs: [{ utf8 }],
          })),
        },
      })
    }
    if (v === short && auto && lang === 'ja') {
      return route.fulfill({
        contentType: 'text/xml; charset=utf-8',
        body: '<transcript><text start="1.0" dur="3.0">京都の町を歩きます。</text></transcript>',
      })
    }
    if (v === ccOnly && lang === 'ja') {
      if (!url.searchParams.has('fixture')) return route.fulfill({ status: 204 })
      return route.fulfill({
        json: { events: [{ tStartMs: 500, dDurationMs: 3000, segs: [{ utf8: '大阪駅で会いましょう。' }] }] },
      })
    }
  }
  errors.push('意外的请求 ' + url.origin + url.pathname)
  return route.abort()
}

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  viewport: { width: 440, height: 820 },
})
context.setDefaultTimeout(15_000)
let panel, video, reader
try {
  await context.route(/^https?:/i, serve)
  await context.addInitScript(() => {
    if (!globalThis.chrome?.runtime?.connectNative) return
    window.proofreadCalls = 0
    window.articleCalls = 0
    window.sentenceCalls = []
    chrome.runtime.connectNative = () => {
      const listeners = new Set()
      return {
        disconnect() {},
        onDisconnect: { addListener() {}, removeListener() {} },
        onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
        postMessage(data) {
          if (data.type === 'speech' && data.text) {
            window.sentenceCalls.push(data.text)
            // Use bundled audio to exercise real playback without a network request.
            const file = new FileReader()
            file.onload = () => {
              const audio = file.result.split(',')[1]
              listeners.forEach((fn) => fn({ type: 'speech', audio }))
            }
            void fetch(chrome.runtime.getURL('station.mp3'))
              .then((r) => r.blob())
              .then((blob) => file.readAsDataURL(blob))
            return
          }
          if (data.type === 'start' && data.prompt.includes('简体中文文章')) {
            window.articleCalls++
            if (!data.prompt.includes('切符を買います') || data.prompt.includes('切符を飼います'))
              throw Error('文章没有使用校对后的字幕')
            const text = JSON.stringify({
              paragraphs: ['我打算乘电车前往京都。', '出发前，我得先在车站买好车票。'],
            })
            queueMicrotask(() => listeners.forEach((fn) => fn({ type: 'done', text })))
            return
          }
          if (data.type === 'start' && data.prompt.includes('日语自动字幕')) {
            window.proofreadCalls++
            for (const source of ['今から電車に', '乗って京都へ向かいます', 'その前に駅で切符を飼います'])
              if (!data.prompt.includes(source)) throw Error('校对请求缺少原始日语字幕')
            const text = JSON.stringify({
              sentences: ['今から電車に乗って京都へ向かいます。', 'その前に駅で切符を飼います。'],
              fixes: [{ index: 1, from: '飼います', to: '買います' }],
            })
            queueMicrotask(() => listeners.forEach((fn) => fn({ type: 'done', text })))
            return
          }
          if (data.type !== 'start' || !data.prompt.includes('駅まで歩きます。')) throw Error('缺少原文')
          const text = JSON.stringify({
            written: '駅',
            kana: 'えき',
            level: 'N5',
            pos: '名词',
            meaning: '车站',
            usage: '交通设施。',
            example: '駅で会おう。',
            exampleRomaji: [
              ['駅で', 'Eki de'],
              ['会おう。', 'aou.'],
            ],
            quoteRomaji: [
              ['駅まで', 'Eki made'],
              ['歩きます。', 'arukimasu.'],
            ],
            translation: '在车站见吧。',
          })
          queueMicrotask(() => listeners.forEach((fn) => fn({ type: 'done', text })))
        },
      }
    }
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const base = new URL('/', worker.url()).href
  panel = await context.newPage()
  video = await context.newPage()
  for (const page of [panel, video]) page.on('pageerror', (error) => errors.push(error.message))
  await panel.goto(base + 'sidepanel.html')
  await video.setViewportSize({ width: 1120, height: 760 })
  await video.goto(origin + '/watch?v=' + first)
  await video.bringToFront()
  const waitTitle = (hasText) =>
    panel
      .locator('.chat-panel[data-ready=true] .chat-title h1')
      .filter({ hasText })
      .waitFor({ state: 'attached' })
  await waitTitle('東京の朝散歩')
  const frameUrl = base + 'study.html?reader=1'
  const opening = video.waitForEvent('framenavigated', { predicate: (f) => f.url() === frameUrl })
  await panel.getByTitle('阅读视图', { exact: true }).dispatchEvent('click')
  reader = await opening
  await reader.locator('.reader').waitFor()
  const lines = reader.locator('.lines')
  const station = lines.locator('.token').filter({ hasText: '駅' }).first()
  await station.waitFor()
  await reader.getByText('YouTube 字幕', { exact: true }).waitFor()
  const proofreadButton = reader.getByRole('button', { name: 'AI 校对', exact: true })
  assert.equal(await proofreadButton.count(), 0)
  const player = await video.locator('#movie_player[data-nekoyomi-video]').boundingBox()
  assert.deepEqual(await video.locator('#movie_player video').boundingBox(), player)
  assert.ok(Math.abs(player.width + (await reader.evaluate(() => innerWidth)) - 1120) < 1)
  await reader.getByRole('button', { name: '双语', exact: true }).click()
  await lines.locator('.zh').filter({ hasText: '走着去车站。' }).waitFor()
  const speakers = lines.locator('.sentence-speech')
  assert.equal(await speakers.count(), 3)
  assert.equal(await lines.locator('.zh .sentence-speech').count(), 0)
  assert.deepEqual(await reader.evaluate(() => window.sentenceCalls), [])
  await lines.locator('.timestamp').nth(1).click()
  await video.waitForFunction(() => window.playback.time === 12.5 && window.playback.playing)
  await speakers.nth(1).click()
  await reader.waitForFunction(
    () => document.querySelectorAll('.lines .sentence-speech')[1]?.dataset.state === 'playing',
  )
  assert.deepEqual(await video.evaluate(() => window.playback), { time: 12.5, playing: false })
  const playing = lines.getByRole('button', { name: '停止朗读' })
  await speakers.last().click()
  await lines.locator('.line').last().getByRole('button', { name: '停止朗读' }).waitFor()
  assert.equal(await playing.count(), 1)
  await playing.click()
  await playing.waitFor({ state: 'hidden' })
  await speakers.last().click()
  await playing.waitFor()
  assert.deepEqual(await reader.evaluate(() => window.sentenceCalls), [
    'いい天気ですね！',
    '駅まで歩きます。',
  ])
  await lines.locator('.timestamp').first().click()
  await playing.waitFor({ state: 'hidden' })
  await video.waitForFunction(() => window.playback.playing)
  await speakers.last().click()
  await playing.waitFor()
  console.log('✓ 同一字幕内分句朗读日文，暂停原声、换句、停止、缓存和切回视频')
  await reader.getByRole('button', { name: '中文', exact: true }).click()
  await reader.locator('article.reading-prose').filter({ hasText: '走着去车站。' }).waitFor()
  assert.equal(await reader.locator('.sentence-speech').count(), 0)
  assert.equal(await lines.locator('.timestamp, .token').count(), 0)
  assert.equal(await reader.evaluate(() => window.articleCalls), 0)
  await reader.getByRole('button', { name: '双语', exact: true }).click()
  assert.deepEqual(calls.map((c) => c.lang).sort(), ['ja', 'zh-Hans'])
  assert.ok(calls.every((c) => !c.auto && c.v === first))
  await lines.locator('.timestamp').nth(1).click()
  await video.waitForFunction(() => window.playback.time === 12.5 && window.playback.playing)
  await lines.locator('.line[data-active=true]').filter({ hasText: '駅まで歩きます。' }).waitFor()
  await panel.getByText('引用当前台词提问', { exact: true }).dispatchEvent('click')
  await panel
    .locator('.compose .attached')
    .filter({ hasText: '駅まで歩きます。' })
    .waitFor({ state: 'attached' })
  await station.click()
  await video.waitForFunction(() => !window.playback.playing)
  await reader.locator('.definition b').filter({ hasText: '车站' }).waitFor()
  assert.equal(await reader.locator('.word-box .example .romaji').innerText(), 'Eki de aou.')
  await reader.locator('.word-box .example .sentence-speech').click()
  await reader.locator('.word-box .sentence-speech[data-state=playing]').waitFor()
  assert.equal(await reader.evaluate(() => window.sentenceCalls.at(-1)), '駅で会おう。')
  await reader.getByRole('button', { name: '学习单词', exact: true }).click()
  await lines.locator('.token[data-state="learning"]').filter({ hasText: '駅' }).waitFor()
  await reader.getByRole('button', { name: '关闭查词' }).click()
  console.log('✓ YouTube 博主视频优先日文人工字幕、双语、播放定位、引用、查词暂停与学习')

  await video.evaluate((id) => window.show(id, '/shorts/' + id, '京都の休日', ['asr']), short)
  await waitTitle('京都の休日')
  await reader.getByText('自动字幕', { exact: true }).waitFor()
  await lines.filter({ hasText: '京都の町を歩きます。' }).waitFor()
  assert.equal(await panel.locator('.compose .attached').count(), 0)
  assert.doesNotMatch(await lines.textContent(), /駅まで/)
  assert.deepEqual(calls.slice(2), [{ v: short, lang: 'ja', auto: true }])
  await video.locator('#shorts-player[data-nekoyomi-video]').waitFor()
  await video.setViewportSize({ width: 440, height: 820 })
  await reader.waitForFunction(() => innerWidth === 440 && innerHeight === 410)
  assert.equal((await video.locator('#shorts-player').boundingBox()).height, 410)
  await lines.locator('.timestamp').first().click()
  await video.waitForFunction(() => window.playback.time === 1 && window.playback.playing)
  console.log('✓ YouTube 同页切换 Shorts、更换播放器、竖屏布局与日语自动字幕')

  await video.evaluate((id) => window.show(id, '/watch?v=' + id, '大阪の旅', ['ja'], true), ccOnly)
  await waitTitle('大阪の旅')
  await lines.filter({ hasText: '大阪駅で会いましょう。' }).waitFor()
  assert.equal(await video.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'false')
  assert.ok(calls.filter((c) => c.v === ccOnly).length >= 2)
  console.log('✓ YouTube 空字幕响应时读取播放器实际返回的 CC 轨，恢复原开关状态')

  await video.evaluate((id) => {
    delete window.__nekoYomiCaptions
    window.show(id, '/watch?v=' + id, '日本語の学び方', ['asr'], 'translated')
  }, translated)
  await waitTitle('日本語の学び方')
  await lines.filter({ hasText: '日本語を話します。' }).waitFor()
  await reader.getByText('自动字幕', { exact: true }).waitFor()
  assert.doesNotMatch(await lines.textContent(), /自动翻译/)
  assert.equal(await video.locator('.ytp-subtitles-button').getAttribute('aria-pressed'), 'true')
  assert.equal(
    await video.evaluate(
      () =>
        document.querySelector('#movie_player').getOption('captions', 'track').translationLanguage
          .languageCode,
    ),
    'zh-Hans',
  )
  console.log('✓ 旧标签补装监听器，直读 200 空正文时改读日语自动字幕并恢复简中自动翻译')

  await video.evaluate((id) => window.show(id, '/watch?v=' + id, 'ゆっくり読み込み', ['asr']), late)
  await waitTitle('ゆっくり読み込み')
  await reader.getByText('暂时没有字幕').waitFor()
  await video.evaluate(
    (id) => fetch('/api/timedtext?v=' + id + '&lang=ja&kind=asr&fixture=cc').then((r) => r.text()),
    late,
  )
  await lines.filter({ hasText: '後から届いた字幕です。' }).waitFor()
  console.log('✓ 迟到的 CC 字幕能自动更新已打开的阅读器与侧栏')

  await video.evaluate((id) => {
    window.show(id, '/watch?v=' + id, '日本語の文字起こし', ['asr'])
    const watch = document.createElement('ytd-watch-flexy')
    watch.setAttribute('video-id', id)
    watch.innerHTML = '<button>Show transcript</button>'
    watch.querySelector('button').onclick = () => {
      watch.insertAdjacentHTML(
        'beforeend',
        '<ytd-engagement-panel-section-list-renderer visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED">' +
          '<button aria-label="Close"></button><transcript-segment-view-model>' +
          '<span class="ytwTranscriptSegmentViewModelTimestamp">6:46</span>' +
          '<span class="ytAttributedStringHost" role="text">文法を勉強しましょう。</span>' +
          '</transcript-segment-view-model></ytd-engagement-panel-section-list-renderer>',
      )
      watch.querySelector('[aria-label="Close"]').onclick = (e) => e.target.parentElement.remove()
    }
    document.querySelector('main').append(watch)
  }, transcript)
  await waitTitle('日本語の文字起こし')
  await lines.filter({ hasText: '文法を勉強しましょう。' }).waitFor()
  assert.equal(await lines.locator('.timestamp').first().innerText(), '06:46')
  assert.equal(await video.locator('transcript-segment-view-model').count(), 0)
  console.log('✓ 新版原生文字稿可自动展开、按时间读取并关闭')

  await video.evaluate((id) => window.show(id, '/watch?v=' + id, '電車で京都へ', ['asr']), proofread)
  await waitTitle('電車で京都へ')
  const japanese = lines.locator('p[lang="ja"]')
  const original = ['今から電車に', '乗って京都へ向かいます', 'その前に駅で切符を飼います']
  const revised = ['今から電車に乗って京都へ向かいます。', 'その前に駅で切符を買います。']
  const verifyVersion = async (expected) => {
    await japanese
      .last()
      .filter({ hasText: expected.at(-1) })
      .waitFor()
    assert.deepEqual(await japanese.allTextContents(), expected)
    await panel
      .locator('.chat-start p')
      .filter({ hasText: expected.length + ' 句' })
      .waitFor({ state: 'attached' })
  }
  await verifyVersion(original)
  await proofreadButton.click()
  const dialog = reader.getByRole('dialog')
  const start = dialog.getByRole('button', { name: '开始校对', exact: true })
  await start.waitFor()
  assert.equal(await reader.evaluate(() => window.proofreadCalls), 0)
  await start.click()
  const apply = dialog.getByRole('button', { name: '应用校对', exact: true })
  await apply.waitFor()
  const correction = dialog.getByRole('checkbox')
  assert.ok(await correction.isChecked())
  await correction.uncheck()
  assert.match(await dialog.textContent(), /その前に駅で切符を飼います。/)
  await correction.check()
  assert.match(await dialog.textContent(), /その前に駅で切符を買います。/)
  assert.deepEqual(await japanese.allTextContents(), original)
  await apply.click()
  await dialog.waitFor({ state: 'hidden' })
  await reader.getByText('已校对', { exact: true }).waitFor()
  await verifyVersion(revised)
  await lines.locator('.token').filter({ hasText: '京都' }).waitFor()
  await lines.locator('.timestamp').first().click()
  await video.waitForFunction(() => window.playback.time === 1.5 && window.playback.playing)
  await lines.locator('.timestamp').nth(1).click()
  await video.waitForFunction(() => window.playback.time === 7.25 && window.playback.playing)
  await lines.locator('.line[data-active=true]').filter({ hasText: revised[1] }).waitFor()
  await reader.getByRole('button', { name: '查看原字幕', exact: true }).click()
  await verifyVersion(original)
  await reader.getByRole('button', { name: '查看校对版', exact: true }).click()
  await verifyVersion(revised)
  assert.equal(await reader.evaluate(() => window.proofreadCalls), 1)
  console.log('✓ 日语自动字幕按需校对、预览后合句纠错、定位播放、原版切换和侧栏同步')

  const mode = (name) => reader.getByRole('button', { name, exact: true }).click()
  await mode('中文')
  await mode('生成中文文章')
  const story = reader.getByRole('article', { name: '中文文章' })
  await story.getByText('我打算乘电车前往京都。').waitFor()
  assert.equal(await story.locator('p').count(), 2)
  assert.equal(await lines.locator('.timestamp, .token, .line').count(), 0)
  await mode('双语')
  await reader.getByRole('button', { name: '翻译成中文' }).waitFor()
  assert.equal(await lines.locator('.zh').count(), 0)
  await mode('中文')
  await story.getByText('出发前，我得先在车站买好车票。').waitFor()
  assert.equal(await reader.evaluate(() => window.articleCalls), 1)
  await mode('日语')
  await verifyVersion(revised)
  console.log('✓ 校对版生成中文文章、段落缓存和双语逐句译文相互独立')

  // 駅 is already being studied from the first video. Marking everything
  // read on this one must not transfer that word or its cards.
  await mode('Mark all as read')
  await lines.locator('.token[data-state=read]').filter({ hasText: '京都' }).waitFor()
  await lines.locator('.token[data-state=learning]').filter({ hasText: '駅' }).waitFor()

  await video.evaluate((id) => window.show(id, '/live/' + id, '配信アーカイブ', []), empty)
  await waitTitle('配信アーカイブ')
  await reader.getByText('暂时没有字幕').waitFor()
  await reader.locator('.empty').getByRole('button', { name: '导入字幕', exact: true }).waitFor()
  assert.equal(await reader.locator('.token').count(), 0)
  assert.doesNotMatch(
    (await reader.locator('body').innerText()) + (await panel.locator('body').innerText()),
    /Whisper|AJATT|转写/,
  )
  await video.evaluate(() => history.pushState({}, '', '/feed/subscriptions'))
  await video.waitForFunction(
    () => !document.querySelector('[data-nekoyomi-dock], [data-nekoyomi-ancestor], [data-nekoyomi-video]'),
  )
  assert.equal((await video.locator('#movie_player').boundingBox()).width, 780)
  assert.deepEqual(errors, [])
  console.log('✓ YouTube 无字幕时显示导入入口，无转写或番剧查询，离开视频页恢复布局')

  const book = await context.newPage()
  book.on('pageerror', (error) => errors.push(error.message))
  await installReviewClock(book, new Date())
  await book.goto(base + 'study.html?view=words')
  const source = book.getByLabel('单词来源', { exact: true })
  const train = source.locator('option', { hasText: 'YouTube · 電車で京都へ' })
  const walk = source.locator('option', { hasText: 'YouTube · 東京の朝散歩' })
  await train.waitFor({ state: 'attached' })
  await walk.waitFor({ state: 'attached' })
  await source.selectOption(await train.evaluate((option) => option.value))
  await book.getByRole('button', { name: '删除单词 京都' }).waitFor()
  const count = await book.locator('.entry-row').count()
  assert.ok(count > 1)
  await book.getByPlaceholder('搜索单词或释义').fill('京都')
  assert.equal(await book.locator('.entry-row').count(), 1)
  await book.getByRole('button', { name: '删除该来源全部单词' }).click()
  const confirm = book.getByRole('dialog')
  assert.ok((await confirm.innerText()).includes('全部 ' + count + ' 个词'))
  await confirm.getByRole('button', { name: '确认删除' }).click()
  await train.waitFor({ state: 'detached' })
  await source.selectOption(await walk.evaluate((option) => option.value))
  await book.getByRole('button', { name: '删除单词 駅' }).waitFor()
  assert.equal(await source.locator('option').count(), 2)
  await book.getByRole('button', { name: '去复习' }).click()
  await book.getByText('今天新增 2 张卡，明天开始复习').waitFor()
  await book.clock.fastForward(86_400_000)
  await book.getByRole('button', { name: '日文 1' }).waitFor()
  await book.getByRole('button', { name: '听音 1' }).waitFor()
  await book.getByRole('button', { name: '日文 1' }).click()
  assert.equal(await book.locator('.flash .question h1').innerText(), '駅')
  assert.deepEqual(errors, [])
  console.log('✓ 按 YouTube 视频删除整组单词，覆盖搜索隐藏的词并保留其他视频的同一原形')
} catch (error) {
  const content = async (page) =>
    page
      ?.locator('body')
      .innerText({ timeout: 500 })
      .catch(() => '')
  console.error({ calls, errors, panel: await content(panel), reader: await content(reader) })
  throw error
} finally {
  await context.close()
}
