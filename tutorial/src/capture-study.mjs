/**
 * Capture the real extension in an empty, disposable Chromium profile.
 * The included station story is offline. Only the extra dictionary lookup
 * and audio callback are stubbed. No screenshots of a personal profile.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { shot } from './shot.mjs'

const extension = fileURLToPath(new URL('../../.output/chrome-mv3/', import.meta.url))
const mac = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath = process.env.CHROMIUM_PATH || [chromium.executablePath(), mac].find(existsSync)
assert.ok(executablePath, 'Set CHROMIUM_PATH to a Chromium build with extension support')
assert.ok(existsSync(join(extension, 'manifest.json')), 'Run pnpm build in NekoYomi first')

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  offline: true,
  locale: 'zh-CN',
  deviceScaleFactor: 2,
  viewport: { width: 1120, height: 800 },
  args: [
    '--no-proxy-server',
    '--mute-audio',
    '--disable-background-networking',
    '--disable-extensions-except=' + extension,
    '--load-extension=' + extension,
  ],
})
context.setDefaultTimeout(5600)
try {
  await context.route(/^https?:/, (route) => route.abort())
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()
  page.on('pageerror', (e) => console.error(e))
  await page.addInitScript(() => {
    // Silent 62 ms WAV for the automatic playback state, never part of the voiceover.
    const silence = btoa(
      'RIFF\x04\x04\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x40\x1f\x00\x00\x80\x3e\x00\x00\x02\x00\x10\x00data\xe0\x03\x00\x00' +
        '\x00'.repeat(992),
    )
    const friend = {
      written: '友達',
      kana: 'ともだち',
      level: 'N5',
      meaning: '朋友',
      pos: '名词',
      usage: '「友達を待つ」表示等朋友。「を」标出等的人。',
      example: '友達と映画を見た。',
      translation: '和朋友一起看了电影。',
      exampleRomaji: [
        ['友達と', 'Tomodachi to'],
        ['映画を', 'eiga o'],
        ['見た。', 'mita.'],
      ],
      quoteRomaji: [
        ['駅で', 'Eki de'],
        ['友達を', 'tomodachi o'],
        ['待つ。', 'matsu.'],
      ],
    }
    chrome.runtime.connectNative = () => {
      const listeners = new Set()
      return {
        disconnect() {},
        onDisconnect: { addListener() {}, removeListener() {} },
        onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
        postMessage(data) {
          let response
          if (data.type === 'speech') response = { type: 'speech', audio: silence }
          if (data.type === 'status') response = { type: 'account', connected: true, accounts: [] }
          if (data.type === 'start' && data.prompt.includes('駅で友達を待つ。'))
            response = { type: 'done', text: JSON.stringify(friend) }
          if (response) setTimeout(() => listeners.forEach((fn) => fn(response)), 5)
        },
      }
    }
  })
  await page.goto(new URL('/study.html', worker.url()).href)
  await page.bringToFront()
  const loc = (selector) => page.locator(selector).first()
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const token = (name, state = '') =>
    page
      .locator('.lines .token' + (state ? '[data-state=' + state + ']' : ''))
      .filter({ hasText: name })
      .first()
  const line = loc('.line'),
    lines = loc('.lines'),
    modes = loc('.toolbar .segments')
  const blue = token('駅', 'new'),
    yellow = token('駅', 'learning'),
    white = token('君', 'read')
  const know = btn('认识'),
    learn = btn('学习单词'),
    mark = btn('Mark all as read')
  const review = loc('nav button:last-child'),
    book = btn('单词本')
  const word = loc('.word-header'),
    meaning = loc('.definition'),
    example = loc('.example')
  const usage = loc('.explanation > p'),
    quote = loc('.quote'),
    ratings = loc('.ratings')
  const face = loc('.question h1'),
    play = loc('.question .speak'),
    show = btn('显示答案')
  const front = {
    face,
    play,
    show,
    decks: loc('.deck-picker'),
    filters: loc('.card-filter'),
    heading: loc('.review-heading'),
    card: loc('.flash'),
  }
  const back = {
    word: loc('.back > .row'),
    meaning,
    example,
    usage,
    quote,
    ratings,
    good: loc('.ratings button:nth-child(3)'),
    easy: loc('.ratings button:last-child'),
    romaji: loc('.example .romaji'),
  }

  await blue.waitFor()
  await btn('日语').click()
  await btn('关闭查词').click()
  await shot('s01', page, {
    play: btn('播放'),
    lines,
    modes,
    tts: loc('.line .sentence-speech'),
    blue,
    line,
    player: loc('.player'),
    controls: loc('.controls'),
    loop: page.getByTitle('单句循环'),
    time: loc('.timestamp'),
    follow: loc('.follow'),
    legend: loc('.legend'),
    ask: loc('.ask-line'),
    bili: loc('.bili'),
    youtube: loc('.youtube'),
    chat: loc('.open-chat'),
    actions: loc('.nav-actions'),
    title: loc('.lesson-title'),
    nav: loc('nav'),
    history: page.getByTitle('学习记录'),
    settings: page.getByTitle('设置'),
    import: page.getByTitle('导入字幕'),
    dual: btn('双语'),
  })
  await btn('双语').click()
  await shot('s02', page, { line, zh: loc('.lines .zh'), modes, lines, chinese: btn('中文') })
  await btn('中文').click()
  await loc('.reading-prose').waitFor()
  await shot('s03', page, { article: loc('.reading-prose'), modes, ja: btn('日语') })
  await btn('日语').click()
  await blue.click()
  await learn.waitFor()
  await shot('s04', page, {
    ask: loc('.word-actions > .soft'),
    romaji: loc('.word-box .romaji'),
    word,
    meaning,
    usage,
    example,
    learn,
    know,
    line,
    blue,
    box: loc('.word-box'),
    play: loc('.word-header .speak'),
    level: loc('.word-header .level'),
  })
  await learn.click()
  await yellow.waitFor()
  await btn('关闭查词').click()
  const next = token('君')
  await shot('s05', page, { yellow, next, line, legend: loc('.legend'), review })
  await next.click()
  await shot('s06', page, { word, know, next, meaning, example, yellow })
  await know.click()
  await white.waitFor()
  await shot('s07', page, {
    repeat: loc('.line:nth-child(6) .token[data-state=read]'),
    white,
    yellow,
    mark,
    line,
    legend: loc('.legend'),
    lines,
  })
  await mark.click()
  const undo = page.getByText(/撤销已读/)
  await undo.waitFor()
  await shot('s08', page, { line, lines, yellow, undo, review, all: btn('全部已读') })

  await review.click()
  await page.locator('.question h1', { hasText: '駅' }).waitFor()
  await shot('s09', page, front)
  await show.click()
  const friend = page.locator('.back .example .token', { hasText: '友達' }).first()
  await friend.waitFor()
  await ratings.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('s10', page, { ...back, next: friend })
  await friend.click()
  const dialog = loc('dialog[open]')
  await dialog.locator('.word-header h2', { hasText: '友達' }).waitFor()
  await shot('s11', page, {
    word,
    learn,
    know,
    dialog,
    close: btn('关闭查词'),
    definition: dialog.locator('.definition'),
  })
  await btn('关闭查词').click()
  await back.good.click()
  await page.locator('.question h1', { hasText: 'eki' }).waitFor()
  await shot('s12', page, front)
  await show.click()
  await ratings.waitFor()
  await ratings.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('s13', page, back)
  await back.easy.click()
  const complete = page.getByText('本轮已完成')
  await complete.waitFor()
  await shot('s14', page, {
    detail: loc('.empty p'),
    complete,
    book,
    home: btn('回到字幕学习'),
    filters: front.filters,
  })
  await book.click()
  const entry = loc('.entry'),
    remove = btn('删除单词 駅')
  await entry.click()
  await shot('s15', page, {
    filters: loc('.book-filter'),
    entry,
    details: loc('.details'),
    delete: remove,
    search: loc('.search'),
    retire: loc('.details .soft'),
  })
  await remove.click()
  await shot('s16', page, {
    dialog,
    confirm: btn('确认删除'),
    cancel: btn('取消'),
    summary: loc('.delete-summary'),
  })
  await btn('取消').click()
} finally {
  await context.close()
}
