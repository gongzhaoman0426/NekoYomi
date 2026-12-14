// Exercise the real review tab and IndexedDB in a disposable, offline browser.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { installReviewClock } from './review-clock.mjs'
import { createEmptyCard, fsrs, Rating } from 'ts-fsrs'

const extension = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url))
const fallback = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), fallback].find((p) => existsSync(p))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')
assert.ok(existsSync(join(extension, 'manifest.json')), '请先运行 pnpm build')

const now = new Date(2026, 0, 15, 12)
const words = [
  ['猫', 'ねこ', 'neko'],
  ['犬', 'いぬ', 'inu'],
  ['鳥', 'とり', 'tori'],
  ['魚', 'さかな', 'sakana'],
  ['馬', 'うま', 'uma'],
].map(([key, kana, romaji], index) => ({
  key,
  added: now.getTime() - (index + 1) * 86400000,
  status: 'learning',
  lessonId: 'demo',
  title: '動物',
  quote: key + 'です。',
  gloss: {
    written: key,
    kana,
    romaji,
    pos: '名词',
    level: 'N5',
    meaning: '动物',
    usage: '名词',
    example: key + 'です。',
    translation: '这是动物。',
    exampleRomaji: romaji + ' desu.',
    quoteRomaji: romaji + ' desu.',
  },
}))

// Four complete pairs. One more written card becomes due mid-answer, while
// its listening partner is scheduled for tomorrow and must not be reviewed.
const cards = words.flatMap(({ key, added }) =>
  ['written', 'romaji'].map((kind) => {
    const created = new Date(added)
    const empty = createEmptyCard(created)
    const card = key === '馬' ? fsrs().next(empty, created, Rating.Easy).card : empty
    if (key === '馬') card.due = new Date(now.getTime() + (kind === 'written' ? 60000 : 86400000))
    return { ...card, id: kind + ':' + key, key, kind, added }
  }),
)

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
})
context.setDefaultTimeout(8000)
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route(/^https?:/i, (route) => route.abort())
  await page.addInitScript(() => {
    chrome.runtime.connectNative = () => {
      throw new Error('No native host in the review fixture')
    }
    if (window.speechSynthesis) speechSynthesis.speak = () => {}
  })
  await installReviewClock(page, now)
  await page.goto(new URL('/study.html?view=review', worker.url()).href)
  await page.waitForFunction(async () => (await indexedDB.databases()).some((db) => db.name === 'NekoYomi'))
  await page.evaluate(
    ({ words, cards }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('NekoYomi')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction(['words', 'cards'], 'readwrite')
          for (const word of words) tx.objectStore('words').add(word)
          for (const card of cards) tx.objectStore('cards').add(card)
          tx.onabort = () => reject(tx.error)
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
        }
      }),
    { words, cards },
  )
  await page.reload()

  const count = (n) => page.getByRole('button', { name: '全部 ' + n, exact: true }).waitFor()
  const front = page.locator('.flash .question h1')
  const answer = page.locator('.flash .back h2')
  const reveal = page.getByRole('button', { name: '显示答案', exact: true })
  const remaining = new Set(cards.filter((c) => c.id !== 'romaji:馬').map((c) => c.id))
  let previous
  await count(8)
  while (remaining.size) {
    await reveal.waitFor()
    const face = await front.innerText()
    const word = words.find((w) => w.key === face || w.gloss.romaji === face)
    assert.ok(word, '意外的卡面 ' + face)
    const id = (word.key === face ? 'written:' : 'romaji:') + word.key
    assert.notEqual(word.key, previous, '同一个词的两张卡连续出现')
    assert.ok(remaining.has(id), '重复或未到期的卡片 ' + id)
    await reveal.click()
    assert.equal(await answer.innerText(), word.key)
    if (!previous) {
      await page.clock.fastForward(90000)
      await count(9)
      assert.equal(await answer.innerText(), word.key)
    }
    assert.equal(await front.innerText(), face)
    await page.locator('.ratings button', { hasText: '简单' }).click()
    remaining.delete(id)
    await count(remaining.size)
    if (!previous) {
      // Restart with the previous word's partner still due.
      await page.reload()
      await count(remaining.size)
    }
    previous = word.key
  }
  await page.getByText('本轮已完成', { exact: true }).waitFor()
  await page.reload()
  await page.getByText('本轮已完成', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('✓ 昨天及更早的双卡错开复习，翻面中新卡到期保持原卡，刷新延续间隔，不漏卡、不重复、不提前')
} finally {
  await context.close()
}
