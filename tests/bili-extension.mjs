// Build first with pnpm build, then run node tests/bili-extension.mjs.
// Only the website and its network responses are fixtures. The extension,
// MAIN-world injection, tokenizer worker, and Chrome tab APIs all run normally.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const extension = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url))
assert.ok(existsSync(join(extension, 'manifest.json')), '请先执行 pnpm build。')
const macChromium = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), macChromium].find((p) => existsSync(p))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')
const origin = 'https://www.bilibili.com'
const bvid = 'BV0123456789'
const calls = []
const episodes = []
const views = []
const downloads = []
const errors = []
const external = []

const track = (lan, name) => ({ lan, subtitle_url: '//aisubtitle.hdslb.com/' + name })
const tracks = {
  101: [track('en', 'en'), track('zh-Hans', 'zh'), track('ai-ja', 'asr'), track('ja-JP', 'manual')],
  102: [track('zh-Hans', 'zhOnly')],
  201: [track('zh-Hans', 'zh')],
  202: [track('ja', 'next')],
  203: [track('zh-Hans', 'zh')],
  204: [],
}
const subtitles = {
  manual: ['猫がいる。', '駅へ行こう。'],
  zh: ['有一只猫。', '去车站吧。'],
  zhOnly: ['只有中文字幕的第二集。'],
  asr: ['雨が降っている。'],
  next: ['今日は晴れだ。'],
}

function fixture(season) {
  return `<!DOCTYPE html>
    <title>字幕测试_哔哩哔哩</title>
    <link rel="canonical" href="/zh-Hans/bangumi/play/ep201">
    <div id="shell" style="transform:translateZ(0);overflow:hidden;width:760px">
      <div id="bilibili-player" style="width:720px;height:409px"></div>
    </div>
    <script>
      window.player = {
        time: 0, playing: false,
        getCurrentTime() { return this.time },
        getDuration() { return 120 },
        isPaused() { return !this.playing },
        play() { this.playing = true },
        pause() { this.playing = false },
        seek(seconds) { this.time = seconds }
      }
      window.episode = id => {
        document.querySelector('link[rel="canonical"]').href = '/zh-Hans/bangumi/play/ep' + id
        window.__playinfo__ = { result: {
          arc: { aid: 2, cid: id },
          supplement: { ogv_episode_info: { episode_id: id }, ogv_season_info: { season_id: 88 } }
        } }
      }
      if (${season}) window.episode(201)
      else window.__INITIAL_STATE__ = { videoData: {
        aid: 1, bvid: '${bvid}', title: '分集测试',
        pages: [{ page: 1, cid: 101, part: '上集' }, { page: 2, cid: 102, part: '下集' }]
      } }
    </script>`
}

async function serve(route) {
  const url = new URL(route.request().url())
  if (url.hostname === 'api.github.com') {
    const path = decodeURIComponent(url.pathname)
    external.push(path)
    assert.equal(route.request().headers().authorization, undefined)
    assert.equal(route.request().headers().cookie, undefined)
    const repo = '/repos/Ajatt-Tools/kitsunekko-mirror/git/'
    const metadata = '1'.repeat(40)
    const subtitle = '2'.repeat(40)
    if (path === repo + 'trees/main:subtitles/anime_tv/Sousou no Frieren')
      return route.fulfill({
        json: {
          tree: [
            { type: 'blob', path: '.kitsuinfo.json', sha: metadata },
            { type: 'blob', path: 'Sousou no Frieren - 01 ja.srt', sha: subtitle },
            { type: 'blob', path: 'Sousou no Frieren - 01-04.srt', sha: '3'.repeat(40) },
          ],
        },
      })
    const content =
      path === repo + 'blobs/' + metadata
        ? JSON.stringify({ entry_type: 'anime_tv', anilist_id: 154587 })
        : path === repo + 'blobs/' + subtitle
          ? '1\n00:00:01,000 --> 00:00:03,000\n猫がいる。\n\n2\n00:00:12,500 --> 00:00:15,000\n駅へ行こう。\n\n3\n00:01:53,000 --> 00:01:56,000\n一緒に歩こう。'
          : undefined
    if (content)
      return route.fulfill({ json: { encoding: 'base64', content: Buffer.from(content).toString('base64') } })
  }
  if (url.origin === origin) {
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: fixture(url.pathname.includes('bangumi')),
    })
  }
  const headers = { 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' }
  if (url.hostname === 'api.bilibili.com' && url.pathname === '/pgc/view/web/season') {
    episodes.push(Number(url.searchParams.get('ep_id')))
    return route.fulfill({
      headers,
      json: {
        code: 0,
        result: {
          season_id: 88,
          media_id: 21087073,
          title: '字幕测试',
          type: 1,
          episodes: [
            { id: 201, aid: 2, cid: 201, title: '3' },
            { id: 202, aid: 2, cid: 202, title: '4' },
            { id: 203, aid: 2, cid: 203, title: '1', duration: 120000 },
            { id: 204, aid: 2, cid: 204, title: '2', duration: 120000 },
          ],
        },
      },
    })
  }
  if (url.hostname === 'api.bilibili.com' && url.pathname === '/x/v2/subtitle/web/view') {
    views.push(Object.fromEntries(url.searchParams))
    if (Number(url.searchParams.get('oid')) >= 203)
      return route.fulfill({ headers, contentType: 'application/octet-stream', body: Buffer.from([10, 0]) })
    const name = Buffer.from('ai-ja')
    const src = Buffer.from('//aisubtitle.hdslb.com/asr')
    const item = [26, name.length, ...name, 42, src.length, ...src]
    const body = Buffer.from([10, item.length + 2, 26, item.length, ...item])
    return route.fulfill({ headers, contentType: 'application/octet-stream', body })
  }
  if (url.hostname === 'api.bilibili.com' && ['/x/player/wbi/v2', '/x/player/v2'].includes(url.pathname)) {
    const cid = Number(url.searchParams.get('cid'))
    calls.push(Object.fromEntries(url.searchParams))
    return route.fulfill({ headers, json: { code: 0, data: { cid, subtitle: { subtitles: tracks[cid] } } } })
  }
  if (url.hostname === 'aisubtitle.hdslb.com') {
    const name = url.pathname.slice(1)
    downloads.push(name)
    const body = (subtitles[name] ?? []).map((content, i) => ({ from: i * 12.5, to: i * 12.5 + 4, content }))
    return route.fulfill({ headers, json: { body } })
  }
  errors.push('Unexpected request ' + url.href)
  return route.abort()
}

// An empty directory argument gives Chrome a disposable Playwright profile.
const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: [
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
  ],
  viewport: { width: 440, height: 820 },
})
context.setDefaultTimeout(12_000)
let panel, video, reader
try {
  await context.route(/^https?:/i, serve)
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const base = new URL('/', worker.url()).href
  panel = await context.newPage()
  panel.on('pageerror', (error) => errors.push(error.message))
  await panel.goto(base + 'sidepanel.html')
  video = await context.newPage()
  video.on('pageerror', (error) => errors.push(error.message))
  await video.setViewportSize({ width: 1120, height: 760 })
  const frameUrl = base + 'study.html?reader=1'
  const title = panel.locator('.chat-panel[data-ready=true] .chat-title h1')
  const waitForTitle = (text) => title.filter({ hasText: text }).waitFor({ state: 'attached' })
  const toggle = (label) => panel.locator('button[title="' + label + '"]').dispatchEvent('click')
  const open = async () => {
    const attached = video.waitForEvent('framenavigated', { predicate: (f) => f.url() === frameUrl })
    await toggle('阅读视图')
    reader = await attached
    await reader.locator('.reader').waitFor({ state: 'visible' })
    await panel.getByTitle('关闭阅读视图', { exact: true }).waitFor({ state: 'attached' })
    assert.equal(await panel.locator('.lines').count(), 0)
    assert.equal(await panel.locator('textarea').count(), 1)
  }
  const waitText = (text) => reader.locator('.lines').filter({ hasText: text }).waitFor({ state: 'attached' })
  const clickMode = (name) => reader.getByRole('button', { name, exact: true }).dispatchEvent('click')
  await video.goto(origin + '/video/' + bvid)
  await video.bringToFront()
  await waitForTitle('上集')
  const original = await video.locator('#shell').evaluate((el) => el.outerHTML)
  await open()
  await waitText('駅へ行こう。')
  const lines = reader.locator('.lines')
  await lines.locator('.token[data-state="new"]').first().waitFor()
  assert.deepEqual(downloads, ['manual', 'zh'])
  assert.equal(await lines.locator('.zh').count(), 0)
  const stage = await video.locator('#bilibili-player').boundingBox()
  assert.equal(stage.x, 0)
  const width = await reader.evaluate(() => innerWidth)
  assert.ok(Math.abs(stage.width + width - 1120) < 1)
  assert.equal(await video.locator('[data-nekoyomi-dock=reader]').evaluate((el) => el.shadowRoot), null)
  await clickMode('双语')
  await waitText('去车站吧。')
  assert.equal(await lines.locator('[lang=ja]').count(), 2)
  await lines.locator('.timestamp').nth(1).click()
  await video.waitForFunction(() => window.player.playing && window.player.time === 12.5)
  await lines.locator('.line[data-active=true]').filter({ hasText: '駅へ行こう。' }).waitFor()
  const quote = panel.locator('.compose .attached')
  await panel.getByText('引用当前台词提问', { exact: true }).dispatchEvent('click')
  await quote.filter({ hasText: '駅へ行こう。' }).waitFor({ state: 'attached' })
  await panel.getByTitle('移除引用').dispatchEvent('click')
  // We already host the side panel in a Playwright-controlled document.
  // A second, browser-owned panel would race it outside the fixture routes.
  await reader.evaluate(() => {
    chrome.sidePanel.open = async () => {}
  })
  await lines.getByTitle('引用这句提问').first().click()
  await quote.filter({ hasText: '猫がいる。' }).waitFor({ state: 'attached' })
  await video.waitForFunction(() => !window.player.playing)
  console.log('✓ 对话侧栏、独立阅读、共享日语轨道、分词标蓝、双语对照、定位播放和引用原句')

  // Being allowed to embed the HTML is not enough to authorize the UI.
  await video.evaluate((url) => {
    const imitation = document.createElement('iframe')
    imitation.id = 'imitation'
    imitation.src = url
    document.body.appendChild(imitation)
  }, frameUrl)
  const imitation = video.frameLocator('#imitation')
  await imitation.locator('#root').waitFor({ state: 'attached' })
  await video.evaluate(() => {
    const mock = document.querySelector('#imitation')
    mock.contentWindow.postMessage({ type: 'NEKO_READER_NONCE', nonce: 'forged' }, new URL(mock.src).origin)
    history.pushState({}, '', '?p=2')
    const player = document.getElementById('bilibili-player')
    const replacement = document.createElement('div')
    replacement.id = player.id
    replacement.style.cssText = player.style.cssText
    player.replaceWith(replacement)
  })
  await video.locator('#bilibili-player[data-nekoyomi-video]').waitFor({ state: 'attached' })
  await waitForTitle('下集')
  assert.equal(await quote.count(), 0)
  await waitText('只有中文字幕的第二集。')
  await reader.getByText('缺少日语原文').waitFor({ state: 'attached' })
  assert.equal(await lines.locator('[lang=ja]').count(), 0)
  await clickMode('中文')
  await reader.locator('.lines.mode-zh .zh').filter({ hasText: '只有中文字幕的第二集。' }).waitFor()
  assert.equal(await lines.locator('.token').count(), 0)
  assert.deepEqual(
    calls.map((c) => Number(c.cid)),
    [101, 102],
  )
  assert.equal(await imitation.locator('#root > *').count(), 0)
  await video.setViewportSize({ width: 440, height: 820 })
  await reader.waitForFunction(() => innerWidth === 440)
  assert.equal((await video.locator('#bilibili-player').boundingBox()).y, 0)
  await reader.locator('body').press('Escape')
  await video.locator('[data-nekoyomi-dock]').waitFor({ state: 'detached' })
  assert.equal(
    await video.locator('#shell').evaluate((el) => el.outerHTML.replace(/ style="[^"]+"/g, '')),
    original.replace(/ style="[^"]+"/g, ''),
  )
  assert.equal((await video.locator('#bilibili-player').boundingBox()).width, 720)
  console.log('✓ 额外页面没有授权、换集和播放器重建、中文回退、竖屏排版、ESC 还原')

  await video.goto(origin + '/zh-Hans/bangumi/play/ss88')
  await waitForTitle('字幕测试')
  await open()
  await waitText('雨が降っている。')
  await reader.getByText('自动字幕').waitFor({ state: 'attached' })
  await video.evaluate(() => window.episode(202))
  await waitText('今日は晴れだ。')
  assert.deepEqual(calls.slice(2), [
    { aid: '2', cid: '201' },
    { aid: '2', cid: '202' },
  ])
  assert.deepEqual(episodes, [201, 202])
  assert.deepEqual(views, [
    { oid: '201', pid: '2', type: '1', context_ext: '{"video_type":2,"season_type":1}' },
  ])
  assert.deepEqual(downloads.slice(-3), ['zh', 'asr', 'next'])
  assert.doesNotMatch(await reader.locator('.lines').textContent(), /雨が降っている。/)
  assert.equal(external.length, 0, 'Native tracks must not contact the external service')
  assert.ok(!(await worker.evaluate(() => chrome.runtime.getManifest().permissions.includes('tabCapture'))))
  await video.evaluate(() => window.episode(203))
  await waitText('一緒に歩こう。')
  await panel.getByText('AJATT 日语字幕', { exact: false }).waitFor({ state: 'attached' })
  assert.equal(external.length, 3, 'A reader and a panel should share one external lookup')
  await clickMode('双语')
  await waitText('去车站吧。')
  await reader.getByTitle('校正日语字幕').click()
  await reader.getByTitle('延后 0.5 秒').click()
  await reader.getByText('已保存偏移 +0.5 秒').waitFor()
  await reader.getByRole('button', { name: '关闭', exact: true }).click()
  await reader.getByTitle('重新读取字幕', { exact: true }).click()
  await waitText('一緒に歩こう。')
  await reader.getByTitle('校正日语字幕').click()
  assert.equal(await reader.getByLabel('偏移秒数').inputValue(), '0.5')
  await reader.getByRole('button', { name: '关闭', exact: true }).click()
  await video.evaluate(() => window.episode(204))
  await reader.getByText('暂时没有字幕').waitFor()
  assert.equal(
    external.filter((path) => path.includes('/trees/')).length,
    1,
    'Share the verified directory across extension views',
  )
  assert.doesNotMatch(await reader.locator('body').innerText(), /Whisper|转写原声|一緒に歩こう/)
  assert.equal(await panel.locator('.whisper').count(), 0)
  console.log('✓ 原生优先、AJATT 精确匹配、时间校正持久化、跨视图共享和无字幕提示')
  await toggle('关闭阅读视图')
  await video.locator('[data-nekoyomi-dock]').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('✓ 番剧按集定位、合并 Protobuf 日语轨与 JSON 中文轨、同季换集与关闭阅读')
} catch (error) {
  console.error(
    'reader:',
    await reader
      ?.locator('body')
      .innerText({ timeout: 500 })
      .catch(() => ''),
    video?.frames().map((f) => f.url()),
  )
  const text = await panel
    ?.locator('body')
    .innerText({ timeout: 1000 })
    .catch(() => '')
  console.error({ calls, downloads, errors, external, text })
  throw error
} finally {
  await context.close()
}
