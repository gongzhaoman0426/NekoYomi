// Test the extension without the wide tabs permission and without contacting any AI service.
// A background test page renders sidepanel.html while a separate tab is active.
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
assert.ok(existsSync(join(extension, 'manifest.json')), '请先运行 pnpm build')
const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  viewport: { width: 1024, height: 760 },
})
context.setDefaultTimeout(9000)
const errors = []
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const base = new URL('/', worker.url()).href
  const panel = await context.newPage()
  panel.on('pageerror', (e) => errors.push(e.message))
  await panel.addInitScript(() => {
    if (!globalThis.chrome?.runtime) return
    window.requests = 0
    chrome.runtime.connectNative = () => {
      window.requests++
      throw new Error('No automatic use of AI expected')
    }
  })
  await panel.goto(base + 'sidepanel.html')
  await panel.bringToFront()
  const expectTitle = (title) =>
    panel
      .locator('.chat-panel[data-ready=true] .chat-title h1', { hasText: title })
      .waitFor({ state: 'attached' })
  await expectTitle('自由对话')
  const study = await context.newPage()
  study.on('pageerror', (e) => errors.push(e.message))
  await study.addInitScript(() => {
    // Deliver the quote to the already-open test panel instead of opening a second one.
    if (!globalThis.chrome?.sidePanel) return
    chrome.sidePanel.open = async () => {}
    chrome.runtime.connectNative = () => {
      const received = new Set()
      return {
        disconnect() {},
        onDisconnect: { addListener() {}, removeListener() {} },
        onMessage: { addListener: (fn) => received.add(fn), removeListener: (fn) => received.delete(fn) },
        postMessage() {
          setTimeout(
            () => received.forEach((fn) => fn({ type: 'done', text: '[{"id":0,"text":"明天去学校。"}]' })),
            0,
          )
        },
      }
    }
  })
  await study.goto(base + 'study.html')
  await study.bringToFront()
  await expectTitle('海辺の駅で')
  const title = '分かれ道'
  const line = '明日、学校へ行きます。'
  await study.getByTitle('导入字幕').click()
  await study.getByPlaceholder('标题（选填）').fill(title)
  await study.locator('textarea').first().fill(line)
  await study.getByRole('button', { name: '开始学习' }).click()
  await expectTitle(title)
  await study.getByTitle('引用这句提问').first().dispatchEvent('click')
  await panel.locator('.attached p', { hasText: line }).waitFor({ state: 'attached' })
  const lessonId = new URL(study.url()).searchParams.get('lesson')
  assert.ok(lessonId)
  console.log('✓ 侧栏跟随独立学习页与新导入材料，引用台词送达正确对话')

  await study.getByRole('button', { name: '双语', exact: true }).click()
  await study.getByRole('button', { name: '翻译成中文' }).click()
  await study.locator('.lines .zh', { hasText: '明天去学校。' }).waitFor()
  await panel.getByTitle('引用原句', { exact: true }).dispatchEvent('click')
  await panel
    .locator('.quote-picker button small', { hasText: '明天去学校。' })
    .waitFor({ state: 'attached' })
  await panel.getByRole('button', { name: '关闭', exact: true }).dispatchEvent('click')
  console.log('✓ 阅读页新增译文实时同步到对话的引用窗口')

  const other = await context.newPage()
  await other.goto('about:blank')
  await other.bringToFront()
  await expectTitle('自由对话')
  assert.equal(await panel.getByText(line).count(), 0)
  const pinned = await context.newPage()
  await pinned.goto(base + 'sidepanel.html?lesson=' + lessonId)
  await pinned.getByText(title, { exact: true }).first().waitFor()
  await study.bringToFront()
  await expectTitle(title)
  await study.getByTitle('学习记录').click()
  await study.locator('.library button').last().click()
  await expectTitle('海辺の駅で')
  await pinned.getByText(title, { exact: true }).first().waitFor({ state: 'attached' })
  console.log('✓ 无关联标签页进入自由对话，独立的指定材料对话保持原课文')
  await panel.locator('.chat-title').dispatchEvent('click')
  await panel.locator('.library button').filter({ hasText: title }).dispatchEvent('click')
  await study.locator('.title-button h1', { hasText: title }).waitFor({ state: 'attached' })
  await expectTitle(title)
  console.log('✓ 在侧栏切换材料后，独立学习页同步显示该材料')
  const root = 'https://www.bilibili.com/read/'
  await context.route(root + '**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><title>雨の日</title><nav>导航</nav>
      <main><article>
        <header>heading</header>
        <p>今日は<ruby>雨<rt>あめ</rt></ruby>です。</p>
        <script type="application/json">{"payload":"secret"}</script>
        <p id="excerpt">天空多云，预计有雨。</p>
        <p id="english">The rain will stop.</p>
        <p hidden>hidden</p><p style="display:none">none</p>
        <aside>advert</aside><footer>contact</footer>
      </article></main>`,
    }),
  )
  const readArticle = async (path, selector) => {
    await other.goto(root + path)
    await other.bringToFront()
    await expectTitle('自由对话')
    if (selector)
      await other.evaluate((selector) => {
        const range = document.createRange()
        range.selectNodeContents(document.querySelector(selector))
        window.getSelection().removeAllRanges()
        window.getSelection().addRange(range)
      }, selector)
    await panel.getByText('读取当前网页正文', { exact: true }).first().dispatchEvent('click')
    await expectTitle(selector ? '雨の日 · 选段' : '雨の日')
    await panel.getByTitle('引用原句', { exact: true }).dispatchEvent('click')
    const quotes = panel.locator('.quote-picker button span')
    await quotes.first().waitFor({ state: 'attached' })
    const lines = await quotes.allTextContents()
    await panel.getByRole('button', { name: '关闭', exact: true }).dispatchEvent('click')
    return lines
  }
  const all = ['今日は雨です。', '天空多云，预计有雨。', 'The rain will stop.']
  assert.deepEqual(await readArticle('cv1234'), all)
  assert.equal(await panel.locator('.compose-tool[title="语法制卡"]').count(), 1)
  assert.deepEqual(await readArticle('cv1234?from=reader'), all)
  await panel.locator('.chat-title').dispatchEvent('click')
  await panel.locator('.library button').filter({ hasText: '雨の日' }).first().waitFor({ state: 'attached' })
  assert.equal(await panel.locator('.library button').filter({ hasText: '雨の日' }).count(), 1)
  await panel.getByRole('button', { name: '关闭', exact: true }).dispatchEvent('click')
  for (const [index, id] of [
    [1, '#excerpt'],
    [2, '#english'],
  ]) {
    assert.deepEqual(await readArticle('cv' + (1234 + index), id), [all[index]])
    assert.equal(await panel.locator('.compose-tool[title="语法制卡"]').count(), 0)
  }
  assert.equal(await panel.evaluate(() => window.requests), 0)
  console.log(
    '✓ 用户主动读取网页正文或选区，过滤导航、注音和脚本，稳定复用课文，中文与英文选段不会误作日语，也未发送给 AI',
  )
  await context.route('https://ungranted.example/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<article>これは秘密です。</article>',
    }),
  )
  await other.goto('https://ungranted.example/')
  await expectTitle('自由对话')
  await panel.getByText('读取当前网页正文', { exact: true }).first().dispatchEvent('click')
  await panel.locator('[role=alert]', { hasText: '工具栏' }).waitFor({ state: 'attached' })
  assert.equal(await panel.getByText('これは秘密です。').count(), 0)
  console.log('✓ 未授予 activeTab 时保留自由对话并提示授权或粘贴')
  assert.deepEqual(errors, [])
} finally {
  await context.close()
}
