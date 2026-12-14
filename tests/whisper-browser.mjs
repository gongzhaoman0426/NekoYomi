// Run after pnpm build, pnpm chatgpt:install and pnpm whisper:install.
// Only the page/network are fixtures. Test the real Chrome port, local
// recognizer, reader, tokenizer and cache, without loading a user profile.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { existsSync, mkdtempSync, copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
const extension = join(process.cwd(), '.output/chrome-mv3')
const executablePath =
  process.env.CHROMIUM_PATH ||
  [
    chromium.executablePath(),
    process.env.HOME +
      '/Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  ].find((s) => existsSync(s))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')
const profile = mkdtempSync(join(tmpdir(), 'ny-whisper-browser-'))
const manifest = 'NativeMessagingHosts/com.nekoyomi.chatgpt.json'
mkdirSync(join(profile, 'NativeMessagingHosts'))
copyFileSync(join(homedir(), 'Library/Application Support/Google/Chrome', manifest), join(profile, manifest))
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  headless: true,
  channel: 'chromium',
  viewport: { width: 380, height: 770 },
  args: [
    '--no-proxy-server',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
    '--autoplay-policy=user-gesture-required',
  ],
})
const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
const panel = await context.newPage()
const video = await context.newPage()
const panelURL = new URL('/sidepanel.html', worker.url()).href

const web = 'https://www.bilibili.com'
const endpoint = 'https://fixture.bilivideo.com/sample.m4s'
const bytes = execFileSync('ffmpeg', [
  '-v',
  'error',
  '-i',
  'public/station.mp3',
  '-c:a',
  'aac',
  '-b:a',
  '64k',
  '-movflags',
  'frag_keyframe+empty_moov',
  '-f',
  'mp4',
  'pipe:1',
])
const headers = { 'access-control-allow-origin': web, 'access-control-allow-credentials': 'true' }
const episode = { id: 201, cid: 301, aid: 401 }
const info = {
  code: 0,
  result: {
    arc: episode,
    play_video_type: 'whole',
    play_check: { play_detail: 'PLAY_WHOLE' },
    supplement: { ogv_episode_info: { episode_id: 201 }, ogv_season_info: { season_id: 501 } },
    video_info: {
      dash: {
        audio: [
          {
            base_url: endpoint,
            codecs: 'mp4a.40.2',
            mime_type: 'audio/mp4',
            bandwidth: 64000,
            size: bytes.length,
          },
        ],
      },
    },
  },
}
let audioRequests = 0
const errors = []
try {
  context.setDefaultTimeout(30000)
  panel.on('pageerror', (e) => errors.push(e.message))
  video.on('pageerror', (e) => errors.push(e.message))
  await context.route(/^https?:/, (route) => {
    const u = new URL(route.request().url())
    if (u.origin === web)
      return route.fulfill({
        contentType: 'text/html;charset=utf-8',
        body:
          '<!doctype html><title>海辺の駅で</title><div id="bilibili-player"></div><script>window.__playinfo__=' +
          JSON.stringify(info) +
          ';window.player={getCurrentTime:()=>0,getDuration:()=>46.7,isPaused:()=>true}</script>',
      })
    if (u.pathname === '/pgc/view/web/season')
      return route.fulfill({
        headers,
        json: { code: 0, result: { season_id: 501, title: '海辺の駅で', type: 1, episodes: [episode] } },
      })
    if (u.hostname === 'api.bilibili.com')
      return route.fulfill({
        headers,
        json: {
          code: 0,
          data: { subtitle: { subtitles: [{ lan: 'zh-Hans', subtitle_url: '//aisubtitle.hdslb.com/zh' }] } },
        },
      })
    if (u.hostname === 'aisubtitle.hdslb.com')
      return route.fulfill({ headers, json: { body: [{ from: 0, to: 2.5, content: '海边的车站。' }] } })
    if (u.href === endpoint) {
      audioRequests++
      return route.fulfill({ headers, contentType: 'audio/mp4', body: bytes })
    }
    return route.abort()
  })
  await panel.goto(panelURL)
  await video.goto(web + '/bangumi/play/ep201')
  await video.bringToFront()
  const start = panel.getByRole('button', { name: '整集转写', exact: true })
  await start.waitFor({ state: 'attached' })
  assert.equal(audioRequests, 0)
  if (process.env.NEKOYOMI_TEST_SHOTS) await panel.screenshot({ path: join(tmpdir(), 'ny-panel-zh.png') })
  await start.dispatchEvent('click')
  await panel.locator('.whisper-title', { hasText: '正在转写日语' }).waitFor({ state: 'attached' })
  await panel.locator('.whisper-stop').dispatchEvent('click')
  await start.waitFor({ state: 'attached' })
  assert.equal(await panel.getByText('总结语法并制卡', { exact: true }).isDisabled(), true)
  await start.dispatchEvent('click')
  const done = panel.getByRole('button', { name: '阅读字幕', exact: true })
  await done.waitFor({ state: 'attached', timeout: 120000 })
  assert.equal(audioRequests, 2)
  assert.equal(await panel.getByText('总结语法并制卡', { exact: true }).isDisabled(), false)
  if (process.env.NEKOYOMI_TEST_SHOTS) await panel.screenshot({ path: join(tmpdir(), 'ny-panel-ok.png') })
  await video.setViewportSize({ width: 1120, height: 760 })
  const attached = video.waitForEvent('framenavigated', {
    predicate: (f) => f.url().endsWith('study.html?reader=1'),
  })
  await done.dispatchEvent('click')
  const reader = await attached
  await reader.getByText('Whisper 转写', { exact: true }).waitFor()
  await reader.locator('.token[data-state="new"]').first().waitFor()
  await reader.getByText('双语', { exact: true }).click()
  await reader.locator('.lines .zh', { hasText: '海边的车站。' }).waitFor()
  assert.match(await reader.locator('.lines').innerText(), /猫|電車|駅/)
  await panel.getByTitle('更多选项').dispatchEvent('click')
  await panel.getByRole('button', { name: '重新读取字幕', exact: true }).dispatchEvent('click')
  await panel.locator('.whisper-title', { hasText: '句' }).waitFor({ state: 'attached' })
  assert.equal(audioRequests, 2)
  await reader.getByTitle('修改这句转写').first().click()
  await reader.getByLabel('日语台词').fill('駅で会おう。')
  await reader.getByRole('button', { name: '保存修改' }).click()
  await reader.locator('.lines .line').first().filter({ hasText: '駅で会おう。' }).waitFor()
  await reader.locator('.lines .line').first().locator('.token[data-state="new"]').first().waitFor()
  await reader.locator('.lines .zh', { hasText: '海边的车站。' }).waitFor()
  await panel.getByRole('button', { name: '重新转写', exact: true }).dispatchEvent('click')
  await panel.getByRole('button', { name: '取消', exact: true }).dispatchEvent('click')
  assert.equal(audioRequests, 2)
  // Seed a legacy, partially looping episode in this isolated profile.
  await panel.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('NekoYomi')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise((resolve, reject) => {
      const tx = db.transaction('lessons', 'readwrite')
      const store = tx.objectStore('lessons')
      const request = store.get('ep201')
      request.onsuccess = () => {
        const lesson = request.result
        lesson.lines = [
          lesson.lines[0],
          ...[14, 17, 20, 23].map((start) => ({ start, end: start + 3, ja: '同じ台詞を繰り返す。', zh: '' })),
          { start: 40, end: 43, ja: '残したい最後の台詞。', zh: '' },
        ]
        lesson.updated = Date.now()
        store.put(lesson)
      }
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  })
  await panel.reload()
  await video.bringToFront()
  const repair = panel.getByRole('button', { name: '修复重复', exact: true })
  await repair.waitFor({ state: 'attached' })
  if (process.env.NEKOYOMI_TEST_SHOTS) await panel.screenshot({ path: join(tmpdir(), 'ny-repair.png') })
  await repair.dispatchEvent('click')
  await panel
    .getByText('已重新识别重复片段', { exact: false })
    .waitFor({ state: 'attached', timeout: 120000 })
  await reader.locator('.lines').filter({ hasText: '残したい最後の台詞。' }).waitFor()
  const text = await reader.locator('.lines').innerText()
  assert.match(text, /駅で会おう。/)
  assert.match(text, /電車|でんしゃ/)
  assert.doesNotMatch(text, /同じ台詞を繰り返す/)
  assert.equal(audioRequests, 3)
  console.log('✓ 校对后重新分词、取消整集重跑、旧缓存区间修复和区间外台词保留')
  assert.deepEqual(errors, [])
  console.log('✓ 整集转写、取消与重试、真实本机 Whisper、阅读视图、双语对齐、分词、语法入口和分集缓存')
} catch (e) {
  console.error(
    errors,
    await panel
      .locator('body')
      .innerText({ timeout: 800 })
      .catch(() => ''),
  )
  throw e
} finally {
  await context.close()
  rmSync(profile, { recursive: true, force: true })
}
