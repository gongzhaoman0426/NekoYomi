// Offline video fixtures. The extension, player bridge, UI, tokenizer,
// proofread alignment and saved versions all run inside disposable Chromium.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { shot } from './shot.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const extension = join(root, '.output/chrome-mv3')
const executablePath =
  process.env.CHROMIUM_PATH ||
  [
    chromium.executablePath(),
    join(
      homedir(),
      'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    ),
  ].find((p) => existsSync(p))
const yt = 'https://www.youtube.com',
  bili = 'https://www.bilibili.com'
const vlog = 'jp_vlog-001',
  asr = 'jp_vlog-008'
const rows = [
  [1, 'おはようございます。', '早上好。'],
  [5, '今日は海辺の駅に来ています。', '今天，我来到了海边的车站。'],
  [9, '駅から海が見えます。', '从站台上能望见大海。'],
  [13, '風が気持ちいいですね。', '海风吹在脸上，格外舒服。'],
  [22, 'あそこに猫がいます。', '那边有一只猫。'],
  [26, '誰かを待っているのかな。', '它在等谁呢？'],
  [30, '私の隣に座りました。', '它在我身旁坐了下来。'],
  [34, '一緒に電車を待ちましょう。', '我们一起等电车吧。'],
  [43, '電車の音が聞こえます。', '远处传来了电车的声音。'],
  [47, 'もうすぐ着きますよ。', '车就快要到站了。'],
  [51, 'またここで会いましょう。', '下次还在这里见吧。'],
  [55, 'それじゃ、またね。', '那么，再见啦。'],
]
const raw = [
  [1, '今から電車に'],
  [3, '乗って京都へ向かいます'],
  [7, 'その前に駅で切符を飼います'],
  [11, '次の電車は'],
  [13, '何時に出ますか'],
  [17, 'あと十分で出ますよ'],
  [21, '窓の外には海が見えます'],
  [25, '今日はとてもいい天気です'],
]
const style = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#121925}#movie_player,#bilibili-player{position:relative;width:760px;height:428px}
.frame {position:absolute;inset:0;background:linear-gradient(0deg,#1522369c,transparent 25%,transparent 76%,#15223666),url('/station.png') center center/cover;font:600 14px -apple-system,'PingFang SC',sans-serif;color:white}
.platform{position:absolute;top:18px;left:20px;display:flex;align-items:center;gap:8px;letter-spacing:.6px;text-shadow:0 1px 6px #161f2b99}
.platform i{background:#f03;border-radius:6px;padding:4px 7px;font-style:normal;font-size:10px}
.platform.bili i{background:#00aeec}
.caption{position:absolute;bottom:25px;left:50%;transform:translateX(-50%);white-space:nowrap;font:500 19px 'Hiragino Sans',sans-serif;background:#111927bc;padding:5px 12px;border-radius:6px}
</style>`
function poster(b = false) {
  return `<div class="frame"><div class="platform${b ? ' bili' : ''}"><i>▶</i>${b ? 'bilibili' : 'YouTube'}</div><div class="caption">${rows[0][1]}</div></div>`
}
function ytPlayer(vlog, asr, rows, raw) {
  window.show = (id) => {
    const auto = id === asr
    history.pushState({}, '', '/watch?v=' + id)
    const title = auto ? '京都へ、電車の旅' : '海辺の駅で過ごす朝'
    document.title = title + ' - YouTube'
    const response = {
      videoDetails: { videoId: id, title, lengthSeconds: '60' },
      playabilityStatus: { status: 'OK' },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: (auto ? ['ja'] : ['ja', 'zh-Hans']).map((languageCode) => ({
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
          })),
        },
      },
    }
    window.ytInitialPlayerResponse = response
    const player = document.querySelector('#movie_player')
    const video = player.querySelector('video')
    let time = 1,
      playing = false
    const paint = () => {
      document.querySelector('.caption').textContent =
        (auto ? raw : rows).filter(([t]) => t <= time + 0.01).at(-1)?.[1] || ''
    }
    Object.defineProperties(video, {
      paused: { configurable: true, get: () => !playing },
      duration: { configurable: true, value: 60 },
      currentTime: {
        configurable: true,
        get: () => time,
        set(t) {
          time = t
          paint()
        },
      },
    })
    video.play = async () => {
      playing = true
    }
    video.pause = () => {
      playing = false
    }
    player.getPlayerResponse = () => response
    player.getVideoData = () => ({ video_id: id, title })
    player.seekTo = (time) => {
      video.currentTime = time
    }
    paint()
    document.dispatchEvent(new Event('yt-navigate-finish', { bubbles: true }))
  }
  window.show(vlog)
}
const youtubeHTML =
  style +
  '<main><ytd-player><div id="movie_player" class="html5-video-player"><div class="html5-video-container"><video class="html5-main-video"></video></div>' +
  poster() +
  '</div></ytd-player></main><script>(' +
  ytPlayer.toString() +
  ')(...' +
  JSON.stringify([vlog, asr, rows, raw]) +
  ')</script>'
const biliHTML =
  style +
  `<title>海边的车站_哔哩哔哩</title><link rel="canonical" href="/zh-Hans/bangumi/play/ep203">
<div id="bilibili-player">${poster(true)}</div>
<script>window.player={time:1,playing:false,getCurrentTime(){return this.time},getDuration(){return 60},isPaused(){return !this.playing},play(){this.playing=true},pause(){this.playing=false},seek(t){this.time=t}}
window.__playinfo__={result:{arc:{aid:2,cid:203},supplement:{ogv_episode_info:{episode_id:203},ogv_season_info:{season_id:88}}}}</script>`
const stamp = (s) => '00:00:' + String(s).padStart(2, '0') + ',000'
const srt = rows.map(([s, j], i) => [i + 1, stamp(s) + ' --> ' + stamp(s + 3), j].join('\n')).join('\n\n')
async function serve(route) {
  const u = new URL(route.request().url()),
    path = decodeURIComponent(u.pathname)
  if (path === '/station.png') return route.fulfill({ path: join(root, 'public/station.png') })
  if ((u.origin === yt && path === '/watch') || (u.origin === bili && path.includes('bangumi')))
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: u.origin === yt ? youtubeHTML : biliHTML,
    })
  if (u.origin === yt && path === '/api/timedtext') {
    const auto = u.searchParams.get('v') === asr
    const events = (auto ? raw : rows).map(([s, j, c], i) => ({
      tStartMs: s * 1000,
      dDurationMs: auto && [0, 3].includes(i) ? 2000 : 3500,
      segs: [{ utf8: u.searchParams.get('lang') === 'ja' ? j : c }],
    }))
    return route.fulfill({ json: { events } })
  }
  const headers = { 'access-control-allow-origin': bili, 'access-control-allow-credentials': 'true' }
  if (u.hostname === 'api.bilibili.com') {
    if (path === '/pgc/view/web/season')
      return route.fulfill({
        headers,
        json: {
          code: 0,
          result: {
            season_id: 88,
            media_id: 21087073,
            title: '海边的车站',
            type: 1,
            episodes: [{ id: 203, aid: 2, cid: 203, title: '1', duration: 60000 }],
          },
        },
      })
    if (path === '/x/v2/subtitle/web/view')
      return route.fulfill({ headers, contentType: 'application/octet-stream', body: Buffer.from([10, 0]) })
    if (path.includes('/player/'))
      return route.fulfill({
        headers,
        json: {
          code: 0,
          data: {
            cid: 203,
            subtitle: { subtitles: [{ lan: 'zh-Hans', subtitle_url: '//aisubtitle.hdslb.com/zh' }] },
          },
        },
      })
  }
  if (u.hostname === 'aisubtitle.hdslb.com')
    return route.fulfill({
      headers,
      json: { body: rows.map(([s, j, content]) => ({ from: s, to: s + 3, content })) },
    })
  if (u.hostname === 'api.github.com') {
    const meta = '1'.repeat(40),
      sub = '2'.repeat(40)
    if (path.includes('trees/main:'))
      return route.fulfill({
        json: {
          tree: [
            { type: 'blob', path: '.kitsuinfo.json', sha: meta },
            { type: 'blob', path: 'Seaside Station - 01 ja.srt', sha: sub },
          ],
        },
      })
    const content = path.endsWith(meta) ? JSON.stringify({ entry_type: 'anime_tv', anilist_id: 154587 }) : srt
    return route.fulfill({ json: { encoding: 'base64', content: Buffer.from(content).toString('base64') } })
  }
  return route.abort()
}
function offlineAI() {
  if (!globalThis.chrome?.runtime?.connectNative) return
  chrome.runtime.connectNative = () => {
    const listeners = new Set()
    return {
      disconnect() {},
      onDisconnect: { addListener() {}, removeListener() {} },
      onMessage: { addListener: (f) => listeners.add(f), removeListener: (f) => listeners.delete(f) },
      postMessage(data) {
        if (data.type !== 'start') return
        const answer = data.prompt.includes('简体中文文章')
          ? {
              paragraphs: [
                '出发去京都之前，我先在车站买了车票，顺便打听下一班电车的发车时间。',
                '得知再过十分钟就能出发，我便等着上车。今天天气晴好，从车窗望出去，正好能看见大海。',
              ],
            }
          : {
              sentences: [
                '今から電車に乗って京都へ向かいます。',
                'その前に駅で切符を飼います。',
                '次の電車は何時に出ますか？',
                'あと十分で出ますよ。',
                '窓の外には海が見えます。',
                '今日はとてもいい天気です。',
              ],
              fixes: [{ index: 1, from: '飼います', to: '買います' }],
            }
        queueMicrotask(() => listeners.forEach((f) => f({ type: 'done', text: JSON.stringify(answer) })))
      },
    }
  }
}
const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  deviceScaleFactor: 2,
  viewport: { width: 440, height: 720 },
  args: [
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
  ],
})
context.setDefaultTimeout(9000)
let panel, video, r
try {
  await context.route(/^https?:/i, serve)
  await context.addInitScript(offlineAI)
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const base = new URL('/', worker.url()).href
  panel = await context.newPage()
  video = await context.newPage()
  for (const page of [panel, video]) page.on('pageerror', (e) => console.error(e))
  await panel.goto(base + 'sidepanel.html')
  await video.setViewportSize({ width: 1120, height: 720 })
  await video.goto(yt + '/watch?v=' + vlog)
  await video.bringToFront()
  const title = panel.locator('.chat-panel[data-ready=true] .chat-title h1')
  const open = panel.getByTitle('阅读视图', { exact: true })
  const startReader = async () => {
    const ready = video.waitForEvent('framenavigated', {
      predicate: (f) => f.url() === base + 'study.html?reader=1',
    })
    await open.dispatchEvent('click')
    r = await ready
    await r.locator('.reader .lines .token').first().waitFor()
  }
  const sel = (s) => r.locator(s)
  const btn = (name) => r.getByRole('button', { name, exact: true })
  const line = (i) => sel('.lines .line').nth(i)
  const cap = async (id, targets) => {
    await video.mouse.move(50, 50)
    await shot(id, video, targets)
  }
  await title.filter({ hasText: '海辺' }).waitFor({ state: 'attached' })
  await shot('m01', panel, { title, open, ask: panel.locator('textarea') })
  await startReader()
  const player = video.locator('#movie_player'),
    play = sel('.controls .toggle'),
    modes = sel('.segments'),
    source = sel('.lesson-title .tag'),
    time = line(2).locator('.timestamp')
  await cap('m02', {
    video: player,
    source,
    modes,
    play,
    line: line(2),
    time,
    reload: r.getByTitle('重新读取字幕'),
    controls: sel('.controls'),
  })
  await time.click()
  await sel('.line[data-active=true]').filter({ hasText: '駅から海' }).waitFor()
  await cap('m03', {
    video: player,
    time,
    line: line(2),
    play,
    repeat: r.getByTitle('单句循环'),
    follow: sel('.follow'),
    speak: line(2).locator('.sentence-speech'),
    controls: sel('.controls'),
    clock: sel('.controls .clock'),
  })
  await btn('双语').click()
  await line(2).locator('.zh').waitFor()
  await cap('m04', { mode: btn('双语'), line: line(2), translation: line(2).locator('.zh'), modes })
  await btn('中文').click()
  const article = sel('article.reading-prose')
  await article.waitFor()
  await cap('m05', { mode: btn('中文'), article, organize: btn('整理为书面语'), modes })
  await btn('日语').click()
  await video.evaluate((id) => window.show(id), asr)
  const proof = btn('AI 校对')
  await proof.waitFor()
  await line(2).filter({ hasText: '飼います' }).waitFor()
  const rawBox = async () => {
    const a = await line(0).boundingBox(),
      b = await line(1).boundingBox()
    return { ...a, height: b.y + b.height - a.y }
  }
  await cap('m06', { source, raw: await rawBox(), error: line(2), proof })
  await proof.click()
  const dialog = r.getByRole('dialog'),
    start = btn('开始校对')
  await start.waitFor()
  await cap('m07', { dialog, start })
  await start.click()
  const apply = btn('应用校对')
  await apply.waitFor()
  await cap('m08', {
    dialog,
    preview: sel('.proof-total'),
    fix: sel('.proof-checks label'),
    check: dialog.getByRole('checkbox'),
    apply,
    expand: sel('.proof-review summary'),
  })
  await apply.click()
  const original = btn('查看原字幕')
  await original.waitFor()
  await line(1).filter({ hasText: '買います' }).waitFor()
  await cap('m09', { source, merged: line(0), fixed: line(1), original })
  await original.click()
  const restore = btn('查看校对版')
  await restore.waitFor()
  await cap('m10', { raw: await rawBox(), restore, redo: btn('重新校对') })
  await restore.click()
  await original.waitFor()
  await btn('中文').click()
  const generate = btn('生成中文文章')
  await generate.waitFor()
  await cap('m11', { mode: btn('中文'), generate, intro: sel('.article-intro p') })
  await generate.click()
  await article.waitFor()
  await cap('m12', { mode: btn('中文'), article })
  await btn('日语').click()
  await video.goto(bili + '/zh-Hans/bangumi/play/ep203')
  await title.filter({ hasText: '海边' }).waitFor({ state: 'attached' })
  await startReader()
  const adjust = r.getByTitle('校正日语字幕')
  await adjust.waitFor()
  await btn('双语').click()
  await cap('m13', { source: adjust, line: line(1), adjust, video: video.locator('#bilibili-player') })
  await adjust.click()
  const later = r.getByTitle('延后 0.5 秒')
  await later.waitFor()
  const timing = {
    dialog: r.getByRole('dialog'),
    earlier: r.getByTitle('提前 0.5 秒'),
    later,
    align: sel('.timing-sync'),
    value: r.getByLabel('偏移秒数'),
    reset: btn('复位'),
  }
  await cap('m14', timing)
  await later.click()
  const saved = r.getByText('已保存偏移 +0.5 秒')
  await saved.waitFor()
  await cap('m15', { ...timing, saved })
} catch (e) {
  console.error(
    e,
    await panel
      ?.locator('body')
      .innerText()
      .catch(() => null),
    await r
      ?.locator('body')
      .innerText()
      .catch(() => null),
  )
  process.exitCode = 1
} finally {
  await context.close()
}
