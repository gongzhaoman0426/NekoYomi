// Optional in-repo browser test. Uses a temporary headless profile and a local file.
import { chromium } from 'playwright-core'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
const locate = (name) => new URL('../' + name, import.meta.url)
const browser = await chromium.launch({
  executablePath:
    process.env.PLAYBACK_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-proxy-server', '--mute-audio'],
})
const timeline = JSON.parse(readFileSync(locate('work/timeline.json'), 'utf8'))
const page = await browser.newPage({ viewport: { width: 1420, height: 905 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (req) => {
  if (!req.url().startsWith('file:')) errors.push(req.url())
})
page.setDefaultTimeout(7500)
try {
  await page.goto(locate('NekoYomi.html').href)
  await page.waitForFunction(() => document.querySelector('video').readyState > 0)
  const duration = await page.locator('video').evaluate((v) => v.duration)
  assert(Math.abs(timeline.frames / timeline.fps - duration) < 0.1)
  assert.equal(await page.locator('.row.ch').count(), timeline.marks.length)
  const movie = page.locator('video')
  async function seek(btn) {
    const when = Number(await btn.getAttribute('data-t'))
    await btn.click()
    await page.waitForFunction((t) => {
      const v = document.querySelector('video')
      return v.currentTime >= t && v.currentTime < t + 1.6 && !v.seeking && v.readyState >= 2
    }, when)
    await movie.evaluate((v) => v.pause())
  }
  await seek(page.getByRole('button', { name: /对话与语法/ }))
  await page.locator('#next').click()
  await page.waitForFunction(() => document.getElementById('heading').innerText === '引用原句')
  await movie.evaluate((v) => v.pause())
  await page.locator('#prev').click()
  await page.waitForFunction(() => document.getElementById('heading').innerText.includes('问问这句'))
  await page.locator('#transcript').click()
  assert.equal(await page.locator('.row').count(), timeline.scenes.flatMap((s) => s.lines).length)
  await page.locator('#query').fill('语法制卡')
  await seek(page.locator('.row').first())
  await page.locator('#query').fill('校对')
  assert((await page.locator('.row').count()) >= 3)
  await seek(page.locator('.row').first())
  await page.locator('#chapters').click()
  await page.evaluate(() => {
    const v = document.querySelector('video')
    v.currentTime = 3.2
    v.pause()
  })
  await page.waitForFunction(
    () => document.querySelector('video').readyState >= 2 && !document.querySelector('video').seeking,
  )
  await page.mouse.move(1260, 85)
  await page.screenshot({ path: 'work/player-desktop.png' })
  for (const width of [390, 780, 1100, 1600]) {
    await page.setViewportSize({ width, height: 830 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width === 390) await page.screenshot({ path: 'work/player-mobile.png' })
  }
  assert.deepEqual(errors, [])
  console.log('OK chapters, search, seeking, step navigation, transcript and responsive layouts', duration)
} finally {
  await browser.close()
}
