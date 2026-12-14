// A disposable Chrome profile avoids mixing test vocabulary with a learner's deck.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { installReviewClock } from './review-clock.mjs'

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
  viewport: { width: 1280, height: 800 },
})
context.setDefaultTimeout(6500)
const errors = []
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  // Stub the host only. Real speech, OAuth and Responses framing have separate tests.
  await page.addInitScript(() => {
    if (!globalThis.chrome?.runtime?.connectNative) return
    window.requested = []
    chrome.runtime.connectNative = () => {
      const received = new Set()
      return {
        disconnect() {},
        onDisconnect: { addListener() {}, removeListener() {} },
        onMessage: { addListener: (fn) => received.add(fn), removeListener: (fn) => received.delete(fn) },
        postMessage(data) {
          window.requested.push(data)
          if (data.type === 'start' && data.prompt.includes('校庭に')) return
          let result
          if (data.type === 'speech') result = { type: 'error', message: 'test' }
          if (data.type === 'status') result = { type: 'account', connected: true, accounts: [] }
          if (data.type === 'models')
            result = {
              type: 'models',
              models: [
                { slug: 'alpha', name: 'Alpha', efforts: ['low', 'medium'], defaultEffort: 'medium' },
                { slug: 'beta', name: 'Beta', efforts: ['low', 'high'] },
                { slug: 'plain', name: 'Plain', efforts: [] },
              ],
            }
          if (data.type === 'start' && data.prompt.includes('"subtitle":"明日は晴れだ。"'))
            result = {
              type: 'done',
              text: JSON.stringify({
                written: '晴れ',
                kana: 'はれ',
                level: 'N5',
                meaning: '晴天',
                pos: '名词',
                usage: '表示晴朗的天气。',
                example: '今日は晴れです。',
                exampleRomaji: [
                  ['今日は', 'Kyou wa'],
                  ['晴れです。', 'hare desu.'],
                ],
                quoteRomaji: [
                  ['明日は', 'Ashita wa'],
                  ['晴れだ。', 'hare da.'],
                ],
                translation: '今天是晴天。',
              }),
            }
          else if (data.type === 'start')
            result = {
              type: 'done',
              text: JSON.stringify(
                data.prompt.includes('影视字幕')
                  ? [{ id: 0, text: '我明天回家。' }]
                  : {
                      written: '明日',
                      kana: 'あした',
                      level: 'N5',
                      meaning: '明天',
                      pos: '名词',
                      usage: '表示将来的一天。',
                      example: '明日は晴れだ。',
                      exampleRomaji: [
                        ['明日は', 'Ashita wa'],
                        ['晴れだ。', 'hare da.'],
                      ],
                      quoteRomaji: [
                        ['明日', 'Ashita'],
                        ['帰ります。', 'kaerimasu.'],
                      ],
                      translation: '明天是晴天。',
                    },
              ),
            }
          setTimeout(() => received.forEach((callback) => callback(result)), 0)
        },
      }
    }
  })
  await installReviewClock(page, new Date(2026, 0, 10, 23, 58))
  await page.goto(new URL('/study.html', worker.url()).href)
  await page.bringToFront()
  const byName = (name) => page.getByRole('button', { name, exact: true })
  async function checkReading(root, romaji, kana) {
    const reading = root.locator('.word-header [lang="ja-Latn"]')
    assert.equal(await reading.innerText(), romaji)
    assert.equal(await reading.getAttribute('title'), kana)
  }
  const token = (name) => page.locator('.lines .token').filter({ hasText: name }).first()
  const waitForState = (text, state) =>
    page
      .locator('.lines .token[data-state="' + state + '"]')
      .filter({ hasText: text })
      .first()
      .waitFor()
  await waitForState('出会っ', 'new')
  await token('君').click()
  await byName('认识').click()
  await waitForState('君', 'read')
  await byName('关闭查词').waitFor({ state: 'detached' })
  // Wait for the short CSS color transition to finish on all occurrences.
  await page.waitForFunction(() => {
    const nodes = [...document.querySelectorAll('.lines .token')].filter((node) => node.textContent === '君')
    return (
      nodes.length > 1 &&
      nodes.every(
        (node) =>
          node.dataset.state === 'read' && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)',
      )
    )
  })
  await token('君').click()
  assert.equal(await byName('已认识').isDisabled(), true)
  assert.equal(await byName('学习单词').isEnabled(), true)
  await byName('关闭查词').click()
  await byName('播放').click()
  await page.waitForFunction(() => document.querySelector('audio').currentTime > 0.1)
  await token('出会っ').click()
  await page.waitForFunction(() => document.querySelector('audio').paused)
  await page.locator('.word-header h2', { hasText: '出会う' }).waitFor()
  await checkReading(page, 'deau', 'であう')
  await byName('学习单词').click()
  await waitForState('出会っ', 'learning')
  await byName('Mark all as read').click()
  await waitForState('駅', 'read')
  await waitForState('出会っ', 'learning')
  await page.getByText(/撤销已读/).click()
  await waitForState('駅', 'new')
  await waitForState('君', 'read')
  await byName('Mark all as read').click()
  await waitForState('駅', 'read')
  await page.reload()
  await waitForState('駅', 'read')
  await waitForState('出会っ', 'learning')
  await waitForState('君', 'read')
  assert.equal(await page.locator('.lines .token[data-state=new]').count(), 0)
  console.log('✓ 示例朗读、点击暂停、学习、批量已读及撤销、刷新保留词色')
  await page.locator('nav button').last().click()
  const face = page.locator('.question h1')
  await page.getByText('今天新增 2 张卡，明天开始复习').waitFor()
  assert.equal(await face.count(), 0)
  await byName('日文 0').click()
  await page.clock.fastForward(150_000)
  const readings = page.locator('.flash .romaji[lang="ja-Latn"]')
  const storyReadings = ['Tabisaki de kare ni deatta.', 'Umibe no eki de, kimi ni deatta.']
  const checkStoryTokens = async () => {
    await page.locator('.back .example .token[data-state=new]', { hasText: '彼' }).waitFor()
    await page.locator('.back .quote .token[data-state=read]', { hasText: '君' }).waitFor()
    assert.deepEqual(await page.locator('.back .token[data-state=learning]').allTextContents(), [
      '出会っ',
      '出会っ',
    ])
  }
  await face.waitFor()
  assert.equal(await face.textContent(), '出会う')
  assert.equal(await readings.count(), 0)
  await byName('显示答案').click()
  await page.locator('.back').getByText('相遇，偶然遇见').waitFor()
  assert.deepEqual(await readings.allInnerTexts(), storyReadings)
  await checkStoryTokens()
  await page.locator('.ratings button').nth(2).click()
  await byName('全部 1').click()
  await page.getByText('同一个词，稍后再练').waitFor()
  assert.equal(await face.count(), 0)
  await page.clock.fastForward(310_000)
  await page.locator('.question h1', { hasText: 'deau' }).waitFor()
  assert.doesNotMatch(await page.locator('.flash').textContent(), /出会|であう|相遇/)
  assert.equal(await readings.count(), 0)
  await page.waitForFunction(
    () => window.requested.filter((x) => x.type === 'speech' && x.kana === 'であう').length === 2,
  )
  await byName('显示答案').click()
  await page.locator('.back h2', { hasText: '出会う' }).waitFor()
  assert.deepEqual(await readings.allInnerTexts(), storyReadings)
  await checkStoryTokens()
  await page.locator('.ratings button').last().click()
  await page.getByText('本轮已完成').waitFor()
  console.log('✓ 日文卡和听音卡翻面后显示例句与原句的完整罗马字、自动发音和独立评分')
  await byName('回到字幕学习').click()
  await byName('中文').click()
  assert.equal(await page.locator('.lines [lang=ja]').count(), 0)
  await byName('日语').click()
  assert.equal(await page.locator('.lines .zh').count(), 0)
  await page.getByTitle('导入字幕').click()
  await page.locator('textarea').first().fill('明日帰ります。')
  await byName('开始学习').click()
  await waitForState('明日', 'new')
  await waitForState('帰り', 'read')
  await byName('双语').click()
  await byName('翻译成中文').click()
  await page.locator('.lines .zh', { hasText: '我明天回家。' }).waitFor()
  await token('明日').click()
  await page.locator('.definition b', { hasText: '明天' }).waitFor()
  await checkReading(page, 'ashita', 'あした')
  assert.equal(await page.locator('.word-box .example .romaji').innerText(), 'Ashita wa hare da.')
  await byName('学习单词').click()
  await waitForState('明日', 'learning')
  assert.equal(await page.evaluate(() => window.requested.filter((r) => r.type === 'start').length), 2)
  await page.reload()
  await waitForState('明日', 'learning')
  await page.locator('.lines .zh', { hasText: '我明天回家。' }).waitFor()
  await token('明日').click()
  await page.locator('.definition b', { hasText: '明天' }).waitFor()
  await page.getByTitle('学习记录').click()
  await page.locator('.library button').last().click()
  await waitForState('出会っ', 'learning')
  assert.equal(await page.evaluate(() => window.requested.filter((r) => r.type === 'start').length), 0)
  console.log('✓ 三种阅读模式、跨材料原形、模拟 ChatGPT 查词及翻译、历史记录')
  await page.setViewportSize({ width: 365, height: 750 })
  await token('駅').click()
  await page.locator('.sheet .word-header h2', { hasText: '駅' }).waitFor()
  await checkReading(page.locator('.sheet'), 'eki', 'えき')
  await byName('关闭查词').click()
  await page.getByTitle('设置').click()
  await page.getByText('已连接', { exact: true }).waitFor()
  const settings = page.getByRole('dialog', { name: '学习设置' })
  const model = settings.getByLabel('ChatGPT 模型', { exact: true })
  const effort = settings.getByLabel('思考强度', { exact: true })
  const beta = model.locator('option[value="beta"]')
  await beta.waitFor({ state: 'attached' })
  assert.equal(await model.inputValue(), '')
  assert.equal(await effort.inputValue(), '')
  await model.selectOption('beta')
  await effort.selectOption('high')
  await model.selectOption('alpha')
  await effort.locator('option[value="medium"]').waitFor({ state: 'attached' })
  assert.equal(await effort.inputValue(), '')
  assert.equal(await effort.locator('option[value="high"]').count(), 0)
  await model.selectOption('plain')
  await effort.locator('option[value="medium"]').waitFor({ state: 'detached' })
  assert.equal(await effort.inputValue(), '')
  assert.equal(await effort.locator('option').count(), 1)
  await model.selectOption('beta')
  await effort.selectOption('high')
  assert.ok(await settings.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth))
  await byName('关闭').click()
  await page.reload()
  await waitForState('出会っ', 'learning')
  await page.getByTitle('设置').click()
  await beta.waitFor({ state: 'attached' })
  assert.equal(await model.inputValue(), 'beta')
  assert.equal(await effort.inputValue(), 'high')
  await byName('关闭').click()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(errors, [])
  console.log('✓ 窄屏查词、设置和布局')
  await token('出会っ').click()
  await byName('删除单词').click()
  const dialog = page.getByRole('dialog', { name: '删除单词？' })
  assert.match(await dialog.innerText(), /出会う.*日文卡、听音卡/)
  await dialog.getByRole('button', { name: '取消' }).click()
  await waitForState('出会っ', 'learning')
  await byName('删除单词').click()
  await byName('确认删除').click()
  await waitForState('出会っ', 'new')
  await byName('学习单词').click()
  await waitForState('出会っ', 'learning')
  await byName('关闭查词').click()
  await byName('单词本').click()
  await page.locator('.entry', { hasText: '明日' }).click()
  assert.equal(await page.locator('.details .example .romaji').innerText(), 'Ashita wa hare da.')
  assert.equal(await page.locator('.details .quote .romaji').innerText(), 'Ashita kaerimasu.')
  const lookup = page.locator('dialog.word-dialog')
  await page.locator('.details .quote .token[data-state=learning]', { hasText: '明日' }).click()
  await lookup.getByRole('button', { name: '学习中' }).waitFor()
  await lookup.locator('.example .token[data-state=new]', { hasText: '晴れ' }).click()
  await lookup.locator('.definition b', { hasText: '晴天' }).waitFor()
  await checkReading(lookup, 'hare', 'はれ')
  const lookupRequest = await page.evaluate(() =>
    window.requested.find((r) => r.type === 'start' && r.prompt.includes('"subtitle":"明日は晴れだ。"')),
  )
  assert.equal(lookupRequest.model, 'beta')
  assert.equal(lookupRequest.reasoningEffort, 'high')
  console.log('✓ 模型与思考强度联动，刷新后保留选择，例句查词使用选定配置')
  await lookup.getByRole('button', { name: '返回上一个词' }).click()
  await lookup.locator('.word-header h2', { hasText: '明日' }).waitFor()
  assert.ok(await lookup.evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth))
  await lookup.getByRole('button', { name: '删除单词' }).click()
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await lookup.getByRole('button', { name: '学习中' }).waitFor()
  await lookup.getByRole('button', { name: '关闭查词' }).click()
  await byName('删除单词 出会う').click()
  await byName('确认删除').click()
  await byName('删除单词 出会う').waitFor({ state: 'detached' })
  await byName('删除单词 明日').waitFor()
  await page.locator('.book-filter button', { hasText: '已读' }).click()
  await byName('删除单词 駅').click()
  assert.match(await dialog.innerText(), /已读记录/)
  await byName('确认删除').click()
  await byName('删除单词 駅').waitFor({ state: 'detached' })
  await byName('字幕学习').click()
  await waitForState('出会っ', 'new')
  await waitForState('駅', 'new')
  await page.locator('nav button').last().click()
  await page.getByText('今天新增 2 张卡，明天开始复习').waitFor()
  await page.clock.fastForward(86_400_000)
  await face.waitFor()
  assert.match(await face.textContent(), /^(明日|ashita)$/)
  await page.locator('.flash .delete-entry').click()
  await byName('确认删除').click()
  await page.getByText('还没有复习卡').waitFor()
  await page.reload()
  await page.getByText('还没有复习卡').waitFor()
  await byName('回到字幕学习').click()
  await waitForState('出会っ', 'new')
  await waitForState('駅', 'new')
  assert.deepEqual(errors, [])
  console.log('✓ 查词、学习中、已读和复习页删除单词，确认与取消、重新学习、清除双卡和恢复蓝色')

  await page.getByTitle('导入字幕').click()
  await page.locator('textarea').first().fill('君は校庭にいます。')
  await byName('开始学习').click()
  await waitForState('君', 'read')
  await token('校庭').click()
  await page.getByText(/ChatGPT 正在结合这句台词/).waitFor()
  await byName('认识').click()
  await waitForState('校庭', 'read')
  await page.locator('.word-box').waitFor({ state: 'detached' })
  await page.reload()
  await waitForState('校庭', 'read')
  await waitForState('君', 'read')
  assert.deepEqual(errors, [])
  console.log('✓ 认识单词不依赖 AI 返回，原形跨材料无色显示，批量撤销与刷新不影响个人标记')

  await page.getByTitle('导入字幕').click()
  await page.locator('textarea').first().fill('明日帰ります。')
  await byName('开始学习').click()
  await token('明日').click()
  await byName('学习单词').click()
  await waitForState('明日', 'learning')
  await byName('关闭查词').click()
  await page.locator('nav button').last().click()
  await page.getByText('今天新增 2 张卡，明天开始复习').waitFor()
  await page.clock.fastForward(86_400_000)
  await face.waitFor()
  const firstFace = await face.textContent()
  await byName('显示答案').click()
  const example = page.locator('.flash .back .example')
  const known = example.locator('.token[data-state=read]', { hasText: 'は' })
  await known.waitFor()
  assert.equal(await known.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
  await example.locator('.token[data-state=new]', { hasText: '晴れ' }).click()
  await lookup.locator('.definition b', { hasText: '晴天' }).waitFor()
  await page.keyboard.press('3')
  await lookup.getByRole('button', { name: '学习单词' }).click()
  await lookup.getByRole('button', { name: '关闭查词' }).click()
  await example.locator('.token[data-state=learning]', { hasText: '晴れ' }).waitFor()
  await byName('日文 1').waitFor()
  await byName('听音 1').waitFor()
  await page.getByText('今天新增 2 张卡，明天开始复习').waitFor()
  assert.match(firstFace, /^(明日|ashita)$/)
  assert.equal(await face.textContent(), firstFace)
  assert.equal(await example.locator('.romaji').innerText(), 'Ashita wa hare da.')
  assert.deepEqual(errors, [])
  console.log('✓ 例句查词加入两张单词卡，复习原卡保持翻面，已读无色、学习中标黄')

  // The demo already has manually known and batch-read words. Give it a
  // learning word too, alongside the two imports in this disposable profile.
  await page.getByTitle('学习记录').click()
  await page.locator('.library button', { hasText: '海辺の駅で' }).click()
  await waitForState('駅', 'new')
  await token('駅').click()
  await byName('学习单词').click()
  await waitForState('駅', 'learning')
  await byName('关闭查词').click()
  await byName('单词本').click()
  const source = page.getByLabel('单词来源', { exact: true })
  const removeSource = byName('删除该来源全部单词')
  const demoOption = source.locator('option', { hasText: '海辺の駅で' })
  await demoOption.waitFor({ state: 'attached' })
  assert.equal(await source.inputValue(), '')
  assert.ok(!(await removeSource.isVisible()) || (await removeSource.isDisabled()))
  await source.selectOption(await demoOption.evaluate((option) => option.value))
  await byName('删除单词 駅').waitFor()
  assert.equal(await byName('删除单词 明日').count(), 0)
  assert.equal(await byName('删除单词 晴れ').count(), 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

  const confirmSource = page.getByRole('dialog', { name: '删除该来源全部单词？' })
  await removeSource.click()
  await confirmSource.waitFor()
  assert.match(await confirmSource.innerText(), /海辺の駅で.*学习中 1 个、已读 [1-9]\d* 个/s)
  assert.ok(await confirmSource.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await byName('取消').click()
  await confirmSource.waitFor({ state: 'hidden' })
  await byName('删除单词 駅').waitFor()
  await page.locator('.book-filter button', { hasText: '已读' }).click()
  await byName('删除单词 君').waitFor()
  assert.equal(await byName('删除单词 校庭').count(), 0)
  await removeSource.click()
  await byName('确认删除').click()
  await confirmSource.waitFor({ state: 'hidden' })
  await demoOption.waitFor({ state: 'detached' })

  await page.reload()
  await byName('删除单词 明日').waitFor()
  await byName('删除单词 晴れ').waitFor()
  assert.equal(await byName('删除单词 駅').count(), 0)
  await page.locator('.book-filter button', { hasText: '已读' }).click()
  await byName('删除单词 校庭').waitFor()
  assert.equal(await byName('删除单词 君').count(), 0)
  await byName('去复习').click()
  await page.clock.fastForward(86_400_000)
  await byName('日文 2').waitFor()
  await byName('听音 2').waitFor()
  await byName('字幕学习').click()
  await waitForState('駅', 'new')
  await waitForState('君', 'new')
  assert.equal(await page.locator('.lines .token[data-state=read]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('✓ 窄屏按来源筛选、取消及删除全部学习和已读单词，保留其他材料的单词与复习卡')
} finally {
  await context.close()
}
