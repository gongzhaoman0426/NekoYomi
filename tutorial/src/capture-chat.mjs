// Run from NekoYomi with node tutorial/src/capture-chat.mjs after pnpm build.
import { shot } from './shot.mjs'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const extension = fileURLToPath(new URL('../../.output/chrome-mv3', import.meta.url))
const fallback = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), fallback].find((p) => existsSync(p))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')
assert.ok(existsSync(join(extension, 'manifest.json')), '请先运行 pnpm build')

const sentence = '誰かを待っているの？'
const progressive = {
  pattern: '〜ている',
  aliases: ['〜てる'],
  level: 'N5',
  line: 4,
  meaning: '表示动作正在进行',
  formation: '动词「て形」＋「いる」（iru）',
  usage: '强调等待这个动作此刻还在继续。',
  translation: '你在等人吗？',
  quoteRomaji: [
    ['誰かを', 'Dareka o'],
    ['待っているの？', 'matte iru no?'],
  ],
  example: '今、本を読んでいる。',
  exampleRomaji: [
    ['今、', 'Ima,'],
    ['本を', 'hon o'],
    ['読んでいる。', 'yonde iru.'],
  ],
  exampleZh: '我现在正在看书。',
}
const invitation = {
  pattern: '〜ようか',
  level: 'N5',
  line: 9,
  meaning: '用于发出邀请',
  formation: '动词意向形＋「か」（ka）',
  usage: '询问对方是否愿意一起行动。',
  translation: '我们一起回家吧？',
  quoteRomaji: [
    ['一緒に', 'Issho ni'],
    ['帰ろうか。', 'kaerou ka.'],
  ],
  example: '一緒に食べようか。',
  exampleRomaji: [
    ['一緒に', 'Issho ni'],
    ['食べようか。', 'tabeyou ka.'],
  ],
  exampleZh: '一起吃吧？',
}
const duplicate = { ...progressive, pattern: '～てる' }

const answer = [
  sentence + '\nDareka o matte iru no?',
  '“你在等人吗？”',
  '### 誰か（dareka）',
  '看见对方站在车站，你想知道他是不是在等人。「誰か」（dareka）指某个人，问的是有没有在等人，至于等的是谁，还没问到那一步。',
  '> 誰かいますか？\n> Dareka imasu ka?\n> 有人在吗？',
  '### 待っている（matte iru）',
  '把「待つ」（matsu）变成「待って」（matte），再接「いる」（iru），就有了动作正在进行的意思。想象一下，电车还没来，他还在站台上等。',
  '> 今、電車を待っている。\n> Ima, densha o matte iru.\n> 我现在正在等电车。',
].join('\n\n')

const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  deviceScaleFactor: 2,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  viewport: { width: 445, height: 805 },
})
context.setDefaultTimeout(5000)
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await context.route(/^https?:/, (route) => route.abort())
  // Exercise the production extension against scripted native responses only.
  await context.addInitScript(
    ({ answer, cards }) => {
      if (!globalThis.chrome?.runtime?.connectNative) return
      const mock = () => {
        const listeners = new Set()
        return {
          disconnect: () => listeners.clear(),
          onDisconnect: { addListener() {}, removeListener() {} },
          onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
          postMessage(message) {
            const emit = (payload) => queueMicrotask(() => listeners.forEach((fn) => fn(payload)))
            if (message.type === 'status') return emit({ type: 'account', connected: false, accounts: [] })
            if (message.type !== 'start') throw new Error('Unexpected request: ' + message.type)
            const prompt = JSON.parse(message.prompt)
            const summary = '先看站台上正在发生的事，再看故事结尾的邀请。下面两张可以分开练。'
            const text =
              prompt.mode === 'grammar'
                ? summary + '\n<<<GRAMMAR_CARDS>>>\n' + JSON.stringify({ cards })
                : answer
            emit({ type: 'text', text })
            emit({ type: 'done', text })
          },
        }
      }
      chrome.runtime.connectNative = mock
      window.mockReady = chrome.runtime.connectNative === mock
    },
    { answer, cards: [progressive, duplicate, invitation] },
  )
  const page = await context.newPage()
  await page.goto(new URL('/sidepanel.html?lesson=demo', worker.url()).href)
  await page.bringToFront()
  const p = (s) => page.locator(s)
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const title = p('.chat-title'),
    study = p('.chat-bar button.icon').first(),
    review = p('.chat-review'),
    more = page.getByTitle('更多选项'),
    input = p('.compose textarea'),
    send = p('.compose .send'),
    cite = page.getByTitle('引用原句'),
    card = page.getByTitle('语法制卡')
  await p('.chat-panel[data-ready=true] .chat-title h1').filter({ hasText: '海辺の駅で' }).waitFor()
  assert.equal(await page.evaluate(() => window.mockReady), true)
  await shot('c01', page, {
    title,
    study,
    review,
    more,
    starters: p('.starters'),
    input,
    cite,
    card,
    quote: btn('选一句原文提问'),
    summary: btn('概括全文'),
    create: btn('总结语法并制卡'),
  })
  await more.click()
  const settings = btn('设置'),
    importer = btn('导入文章或字幕')
  await shot('c02', page, {
    more,
    settings,
    import: importer,
    history: btn('学习记录'),
    grammar: btn('语法牌组'),
    youtube: btn('打开 YouTube'),
  })
  await settings.click()
  const connect = btn('Continue with ChatGPT')
  await connect.waitFor()
  await shot('c03', page, {
    connect,
    voice: btn('试听微软发音'),
    account: p('.setting').first(),
    bili: btn('打开 B 站番剧'),
    youtube: btn('打开 YouTube'),
  })
  await btn('关闭').click()
  await title.click()
  const sample = p('.library button').filter({ hasText: '示例课' })
  await sample.waitFor()
  await shot('c18', page, { dialog: p('dialog'), sample, import: btn('导入文章或字幕') })
  await btn('关闭').click()
  await more.click()
  await importer.click()
  const text = p('dialog textarea').first(),
    zh = p('dialog textarea').last()
  await page.getByPlaceholder('标题（选填）').fill('海辺の駅で')
  await text.fill('海辺の駅で、君に出会った。\n小さな猫が、一匹。\n誰かを待っているの？')
  await zh.fill('在海边的车站，我遇见了你。\n有一只小猫。\n你在等人吗？')
  await zh.blur()
  await shot('c04', page, {
    file: p('dialog .upload').first(),
    text,
    zh,
    submit: btn('开始学习'),
    format: p('dialog p').first(),
  })
  await btn('关闭').click()
  await cite.click()
  const line = p('.quote-picker button').filter({ hasText: sentence })
  await shot('c05', page, { line, search: page.getByPlaceholder('搜索日文或中文'), list: p('.quote-picker') })
  await line.click()
  await page.mouse.move(1, 1)
  await input.fill('这里的「誰か」和「待っている」怎么理解？')
  const quote = p('.attached')
  await shot('c06', page, { quote, input, send, card, compose: p('.compose') })
  await send.click()
  await p('.chat-reply-actions').waitFor()
  const scroll = async (end) => {
    await p('.chat-flow').evaluate((el, end) => (el.scrollTop = end ? el.scrollHeight : 0), end)
  }
  const keywords = p('.grammar-keyword'),
    examples = p('.grammar-example')
  assert.equal(await keywords.count(), 2)
  assert.equal(await examples.count(), 2)
  await scroll(false)
  await shot('c07', page, {
    source: p('.answer-source'),
    question: p('.chat-question'),
    keyword: keywords.first(),
    example: examples.first(),
  })
  await scroll(true)
  await shot('c08', page, {
    keyword: keywords.last(),
    example: examples.last(),
    card: p('.chat-reply-actions button').nth(1),
    redo: page.getByTitle('编辑并重新提问'),
    compose: card,
  })
  await input.fill('请总结这篇文章的重点语法并制卡。')
  await shot('c09', page, { input, send, card, compose: p('.compose') })
  await send.click()
  const drafts = p('.drafts'),
    add = drafts.locator('.primary'),
    choose = drafts.locator('.draft').last().locator('input'),
    pattern = drafts.locator('summary').first(),
    entry = drafts.locator('.draft').first()
  await add.waitFor()
  await scroll(true)
  await shot('c10', page, { skip: drafts.getByText(/已过滤/), choose, add, pattern, drafts, entry })
  await pattern.click()
  const preview = p('.draft-answer')
  await preview.locator('.example .token').first().waitFor()
  await entry.evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await shot('c11', page, {
    pattern,
    quote: preview.locator('p[lang=ja]').first(),
    reading: preview.locator('.romaji').first(),
    usage: preview.locator('p').filter({ hasText: '用法' }),
    example: preview.locator('.example'),
    entry,
  })
  await pattern.click()
  await choose.uncheck()
  await scroll(true)
  assert.match(await add.innerText(), /1 张/)
  await shot('c12', page, { choose, add, entry, drafts })
  await add.click()
  const saved = drafts.getByText('已入组', { exact: true }),
    deck = btn('查看牌组')
  await saved.waitFor()
  await scroll(true)
  await shot('c13', page, { saved, review: deck, notice: drafts.locator('[role=status]'), entry })
  const opened = context.waitForEvent('page')
  await deck.click()
  const studyPage = await opened
  await studyPage.waitForURL(/view=grammar/)
  await studyPage.setViewportSize({ width: 1080, height: 950 })
  const s = (selector) => studyPage.locator(selector)
  const grammar = s('.deck-picker button').last(),
    all = s('.card-filter button').last(),
    show = s('.grammar-flash .primary')
  await s('.grammar-prompt .token').first().waitFor()
  await shot('c14', studyPage, {
    grammar,
    all,
    pattern: s('.grammar-prompt h2'),
    quote: s('.grammar-prompt'),
    show,
    deck: s('.deck-picker'),
  })
  await show.click()
  await s('.grammar-answer .token').first().waitFor()
  await shot('c15', studyPage, {
    grammar,
    all,
    answer: s('.grammar-answer'),
    example: s('.grammar-answer .example'),
    ratings: s('.ratings'),
    grade: s('.ratings button').nth(2),
  })
  await all.click()
  await s('.entry').click()
  await s('.grammar-answer .token').first().waitFor()
  await studyPage.mouse.move(1, 1)
  await shot('c16', studyPage, {
    grammar,
    all,
    list: s('.entry'),
    search: s('.grammar-search'),
    delete: s('.delete-entry'),
    details: s('.details'),
  })
  // Stop at confirmation. Keep the sample intact until the profile is discarded.
  await s('.delete-entry').click()
  await shot('c17', studyPage, {
    dialog: s('dialog'),
    warning: s('.delete-summary'),
    confirm: s('.delete-confirm'),
    cancel: studyPage.getByRole('button', { name: '取消' }),
  })
} finally {
  await context.close()
}
