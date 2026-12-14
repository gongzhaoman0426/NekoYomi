// node tests/yt-transcript-browser.mjs
// Run the serialized page function in a fresh, offline Chromium profile.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import ts from 'typescript'

const source = readFileSync(new URL('../src/youtube/transcript.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
}).outputText
const macChromium = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath = process.env.CHROMIUM_PATH || [chromium.executablePath(), macChromium].find(existsSync)
const browser = await chromium.launch({
  executablePath,
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  const page = await browser.newPage()
  const id = 'JP-vlog_123'
  const href = 'https://www.youtube.com/watch?v=' + id
  await page.route('**/*', (route) =>
    route.request().url() === href
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
      : route.abort(),
  )
  await page.goto(href)
  await page.addScriptTag({ type: 'module', content: code + '\nwindow.readTranscript = readTranscript' })
  const read = () => page.evaluate((id) => window.readTranscript(id), id)
  const view = (body, state = 'EXPANDED') =>
    '<ytd-engagement-panel-section-list-renderer target-id="engagement-panel-searchable-transcript" visibility="ENGAGEMENT_PANEL_VISIBILITY_' +
    state +
    '">' +
    body +
    '</ytd-engagement-panel-section-list-renderer>'
  const modern = (time, text) =>
    '<transcript-segment-view-model><span class="ytwTranscriptSegmentViewModelTimestamp">' +
    time +
    '</span><div role="text" class="ytwTranscriptSegmentViewModelTimestampA11y">1 minute</div><span class="ytAttributedStringHost">' +
    text +
    '</span></transcript-segment-view-model>'
  const legacy = (time, text) =>
    '<ytd-transcript-segment-renderer><div class="segment-timestamp">' +
    time +
    '</div><span class="segment-text">' +
    text +
    '</span></ytd-transcript-segment-renderer>'
  async function render(content) {
    await page.evaluate(
      ({ id, content }) => {
        document.body.innerHTML =
          '<ytd-watch-flexy video-id="' +
          id +
          '"><div id="movie_player"></div>' +
          content +
          '</ytd-watch-flexy>'
        document.querySelector('#movie_player').getPlayerResponse = () => ({
          videoDetails: { videoId: id },
          captions: {
            playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'ja', kind: 'asr' }] },
          },
        })
      },
      { id, content },
    )
  }

  const stale = view(legacy('0:01', '前の動画です'), 'HIDDEN')
  await render(
    stale +
      view(
        '<input type="search">' +
          modern('１:０２:０３', '散歩です。') +
          modern('1:02:04', '公園へ') +
          modern('1:02:04', '行こう。') +
          '<button aria-label="Close" onclick="this.remove()"></button>',
      ),
  )
  assert.deepEqual((await read()).track, {
    languageCode: 'ja',
    kind: 'asr',
    cues: [
      { start: 3723, end: 3724, text: '散歩です。' },
      { start: 3724, end: 3727, text: '公園へ行こう。' },
    ],
  })
  assert.equal(await page.locator('button').count(), 1)
  await page.locator('input').fill('公園')
  assert.match((await read()).reason, /搜索/)

  await render(stale + '<div id="description"><button>…more</button></div>')
  await page.evaluate(
    (content) => {
      const description = document.querySelector('#description')
      description.closest('ytd-watch-flexy').style.display = 'none'
      description.querySelector('button').onclick = () => {
        description.innerHTML =
          '<button>Show transcript</button><button onclick="this.parentNode.textContent = \'collapsed\'">Show less</button>'
        description.querySelector('button').onclick = () =>
          setTimeout(() => description.insertAdjacentHTML('afterend', content), 80)
      }
    },
    view(
      legacy('0:03', 'また明日。') +
        '<span id="visibility-button"><button onclick="this.closest(\'ytd-engagement-panel-section-list-renderer\').remove()"></button></span>',
    ),
  )
  assert.deepEqual((await read()).track.cues, [{ start: 3, end: 6, text: 'また明日。' }])
  assert.equal(await page.locator('#description').textContent(), 'collapsed')
  assert.equal(await page.locator('[visibility$="EXPANDED"]').count(), 0)

  await render(stale + modern('0:00', '以前の字幕です。') + '<button aria-label="Show transcript"></button>')
  await page.evaluate(
    (content) => {
      const watch = document.querySelector('ytd-watch-flexy')
      watch.style.display = 'none'
      watch.querySelector('button').onclick = () => watch.insertAdjacentHTML('beforeend', content)
    },
    modern('0:12', '新しい字幕です。'),
  )
  assert.deepEqual((await read()).track.cues, [{ start: 12, end: 15, text: '新しい字幕です。' }])

  await render(
    view(
      legacy('0:00', 'Good morning') +
        '<ytd-transcript-footer-renderer><yt-dropdown-menu><button id="label-text">English</button><div role="option">English</div><div role="option">日本語</div></yt-dropdown-menu></ytd-transcript-footer-renderer>',
    ),
  )
  await page.evaluate(() => {
    for (const option of document.querySelectorAll('[role="option"]')) {
      option.onclick = () => {
        document.querySelector('#label-text').textContent = option.textContent
        document.querySelector('.segment-text').textContent =
          option.textContent === 'English' ? 'Good morning' : 'おはよう。'
      }
    }
  })
  assert.equal((await read()).track.cues[0].text, 'おはよう。')
  assert.equal(await page.locator('#label-text').textContent(), 'English')

  await render(stale + view(modern('0:01', '中文字幕')))
  assert.equal((await read()).track, undefined)
  await render(stale)
  assert.equal((await read()).track, undefined)
  await render(
    '<ytd-video-description-transcript-section-renderer><button></button></ytd-video-description-transcript-section-renderer>',
  )
  await page.evaluate(
    (content) => {
      document.querySelector('button').onclick = () => {
        document.querySelector('ytd-watch-flexy').insertAdjacentHTML('beforeend', content)
        history.pushState({}, '', '/watch?v=abcdefghijk')
      }
    },
    view(legacy('0:00', '次の動画です。') + '<button aria-label="Close" onclick="this.remove()"></button>'),
  )
  const changed = await read()
  assert.equal(changed.track, undefined)
  assert.match(changed.href, /abcdefghijk/)
  assert.equal(await page.locator('button[aria-label="Close"]').count(), 1)
  console.log('YouTube transcript page tests passed')
} finally {
  await browser.close()
}
