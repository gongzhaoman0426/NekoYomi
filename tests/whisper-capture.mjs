// pnpm build && node tests/whisper-capture.mjs
// Chrome's toolbar grant and native Whisper are fixtures. Use a synthetic
// stereo source, real AudioWorklet, Bilibili clock polling and side panel.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const extension = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url))
const fallback = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), fallback].find((p) => existsSync(p))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')
assert.ok(existsSync(join(extension, 'whisper-processor.js')), '请先运行 pnpm build')

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
})
context.setDefaultTimeout(10000)
const errors = []
let panel
try {
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'api.bilibili.com')
      return route.fulfill({
        headers: {
          'access-control-allow-origin': 'https://www.bilibili.com',
          'access-control-allow-credentials': 'true',
        },
        json: { code: 0, data: { subtitle: { subtitles: [] } } },
      })
    if (url.hostname !== 'www.bilibili.com') return route.abort()
    return route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!DOCTYPE html><title>Whisper 测试</title><script>
        window.__INITIAL_STATE__ = { videoData: {
          title: 'Whisper 测试', bvid: 'BV0123456789', aid: 1, cid: 2
        } }
        const start = performance.now()
        window.player = {
          getCurrentTime: () => 12 + (performance.now() - start) / 1000,
          getDuration: () => 1800,
          isPaused: () => false,
        }
      </script>`,
    })
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  panel = await context.newPage()
  panel.on('pageerror', (e) => errors.push(e.message))
  await panel.addInitScript(() => {
    window.requests = []
    window.tracks = []
    window.clips = []
    let source
    let grant = false
    chrome.tabCapture.getMediaStreamId = async ({ targetTabId }) => {
      if (!grant) {
        grant = true
        throw new Error('No toolbar grant')
      }
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      return targetTabId === tab.id ? 'test-id' : ''
    }
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.requests.push(constraints)
      source ??= new AudioContext({ sampleRate: 48000 })
      const output = source.createMediaStreamDestination()
      const tone = source.createOscillator()
      tone.frequency.value = 440
      tone.connect(output)
      tone.start()
      window.tracks.push(...output.stream.getTracks())
      return output.stream
    }
    chrome.runtime.connectNative = () => {
      let listener
      return {
        onMessage: { addListener: (fn) => (listener = fn), removeListener() {} },
        onDisconnect: { addListener() {}, removeListener() {} },
        disconnect() {},
        postMessage(message) {
          if (message.type === 'whisperStatus')
            return queueMicrotask(() => listener({ type: 'whisperReady' }))
          if (message.type !== 'whisper' || message.format !== 'pcm') throw new Error('Expected PCM')
          const bytes = Uint8Array.from(atob(message.audio), (c) => c.charCodeAt(0))
          const pcm = new Int16Array(bytes.buffer)
          const crossings = pcm.filter((v, i) => v > 0 && pcm[i - 1] <= 0).length
          window.clips.push({ seconds: pcm.length / 16000, frequency: (crossings * 16000) / pcm.length })
          queueMicrotask(() =>
            listener({ type: 'transcript', cues: [{ start: 0, end: 0.7, text: '晴れだ。' }] }),
          )
        },
      }
    }
  })
  await panel.goto(new URL('/sidepanel.html', worker.url()).href)
  const video = await context.newPage()
  await video.goto('https://www.bilibili.com/video/BV0123456789')
  await video.bringToFront()
  const click = (name) => panel.getByRole('button', { name, exact: true }).dispatchEvent('click')
  await click('边播边转')
  await panel.locator('.whisper-error', { hasText: '工具栏' }).waitFor()
  assert.deepEqual(await panel.evaluate(() => window.requests), [])

  await click('边播边转')
  await panel.locator('.whisper-title', { hasText: '15 秒' }).waitFor()
  await panel.waitForTimeout(1600)
  await click('结束并保存')
  await panel.getByText('Whisper · 1 句').waitFor()
  const data = await panel.evaluate(() => ({ requests: window.requests, clips: window.clips }))
  assert.deepEqual(data.requests, [
    {
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: 'test-id' } },
      video: false,
    },
  ])
  assert.equal(data.clips.length, 1)
  const [{ seconds, frequency }] = data.clips
  assert.ok(seconds > 1 && seconds < 4, JSON.stringify(data.clips))
  assert.ok(frequency > 360 && frequency < 500, JSON.stringify(data.clips))
  assert.equal(await panel.evaluate(() => window.tracks[0].readyState), 'ended')

  await click('继续转写')
  await panel.locator('.whisper-title', { hasText: '15 秒' }).waitFor()
  await panel.waitForTimeout(900)
  await video.evaluate(() => history.pushState({}, '', '?p=2'))
  await panel.waitForFunction(() => window.tracks.length === 2 && window.tracks[1].readyState === 'ended')
  assert.equal(await panel.evaluate(() => window.clips.length), 1)
  assert.deepEqual(errors, [])
  console.log('✓ 未授权提示、真实音频处理、16 kHz 单声道、结束保存与换集释放')
} catch (error) {
  console.error(
    errors,
    await panel
      ?.locator('body')
      .innerText()
      .catch(() => ''),
  )
  throw error
} finally {
  await context.close()
}
