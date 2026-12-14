// Run after pnpm build. All native calls are mocked before the panel starts.
// A disposable Chromium profile keeps the user's lessons and reviews untouched.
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

const sentence = '誰かを待っているの？'
const progressive = {
  pattern: '〜ている',
  aliases: ['〜てる'],
  level: 'N5',
  line: 4,
  meaning: '表示动作正在进行',
  formation: '动词「て形」＋「いる」（iru）',
  usage: '这里表示说话时正在等待。',
  translation: '你在等谁吗？',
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
const cafeQuote = 'ま、大阪の中であの、1番好きなカフェに来ています。'
const cafeReading = 'Ma, Ōsaka no naka de ano, ichiban suki na kafe ni kite imasu.'
const cafeTranslation = '“我到啦！这家是我在大阪最喜欢的咖啡馆。”'
const cafePoints = [
  {
    keyword: '一番好きな',
    reading: 'ichiban suki na',
    explanation:
      '大阪有那么多咖啡馆，博主偏爱这一家。「一番」（ichiban）表示“最”，「好き」（suki）要修饰后面的「カフェ」（kafe），中间得加个「な」（na）。',
    example: ['一番好きなパンは何ですか？', 'Ichiban suki na pan wa nan desu ka?', '你最喜欢哪种面包？'],
  },
  {
    keyword: '来ています',
    reading: 'kite imasu',
    explanation:
      '博主还在路上，还是已经到店了？这里的「ている」（te iru）说的是到达后的状态，所以他这会儿就在店里。',
    example: [
      '今、駅前のカフェに来ています。',
      'Ima, ekimae no kafe ni kite imasu.',
      '我现在就在车站前的咖啡馆里。',
    ],
  },
]
const cafeAnswer = [
  cafeTranslation,
  ...cafePoints.flatMap(({ keyword, reading, explanation, example }) => [
    `### ${keyword}（${reading}）`,
    explanation,
    '> ' + example.join('\n> '),
  ]),
].join('\n\n')
const context = await chromium.launchPersistentContext('', {
  headless: true,
  channel: 'chromium',
  executablePath,
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  viewport: { width: 392, height: 675 },
})
context.setDefaultTimeout(9000)
const errors = []
let page
try {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await context.route(/^https?:/, (route) => route.abort())
  await context.addInitScript(
    ({ progressive, invitation, duplicate }) => {
      if (!globalThis.chrome?.runtime?.connectNative) return
      window.sent = []
      window.choices = []
      const mock = () => {
        const listeners = new Set()
        return {
          disconnect: () => listeners.clear(),
          onDisconnect: { addListener() {}, removeListener() {} },
          onMessage: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) },
          postMessage(message) {
            const reply = (payload) => queueMicrotask(() => listeners.forEach((fn) => fn(payload)))
            if (message.type === 'status') return reply({ type: 'account', connected: true, accounts: [] })
            if (message.type === 'models') {
              if (window.catalogUnavailable) return reply({ type: 'error', message: '模型列表暂时不可用' })
              return reply({
                type: 'models',
                models: [
                  { slug: 'default', name: '默认模型', efforts: ['low', 'medium'] },
                  {
                    slug: 'second',
                    name: 'GPT 测试模型',
                    efforts: ['medium', 'high', 'xhigh'],
                    defaultEffort: 'medium',
                  },
                ],
              })
            }
            if (message.type !== 'start') throw new Error('Unexpected request: ' + message.type)
            window.choices.push([message.model, message.reasoningEffort])
            const emit = (type, text) => listeners.forEach((fn) => fn({ type, text }))
            if (window.cafeAnswer) {
              // Keep each cumulative snapshot on screen for a frame before completing.
              const text = window.cafeAnswer
              queueMicrotask(() => emit('text', text.split('\n')[0]))
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  emit('text', text)
                  requestAnimationFrame(() => requestAnimationFrame(() => emit('done', text)))
                }),
              )
              return
            }
            if (message.prompt.includes('"surface":"本"')) {
              if (!message.prompt.includes('"subtitle":"' + progressive.example + '"'))
                throw new Error('查词没有引用当前语法例句')
              const gloss = {
                written: '本',
                kana: 'ほん',
                level: 'N5',
                meaning: '书籍',
                pos: '名词',
                usage: '作読む的宾语。',
                example: '本を買う。',
                exampleRomaji: [['本を買う。', 'Hon o kau.']],
                translation: '买书。',
                quoteRomaji: progressive.exampleRomaji,
              }
              queueMicrotask(() => emit('done', JSON.stringify(gloss)))
              return
            }
            const prompt = JSON.parse(message.prompt)
            window.sent.push(prompt)
            const cards = prompt.existingPatterns?.length
              ? [duplicate, progressive]
              : [progressive, duplicate, invitation]
            // Model repeats the quote and supplies its reading, but misses one in the explanation.
            const summary = '**ている**（te iru）表示动作正在进行。'
            const text =
              prompt.mode === 'grammar'
                ? summary + '\n<<<GRAMMAR_CARDS>>>\n' + JSON.stringify({ cards })
                : '誰かを待っているの？\nDareka o matte iru no?\n\n**待っている** 表示正在等待。'
            queueMicrotask(() => emit('text', prompt.mode === 'grammar' ? summary + '\n<<<GRAM' : text))
            setTimeout(() => emit('done', text), 10)
          },
        }
      }
      chrome.runtime.connectNative = mock
      window.mockReady = chrome.runtime.connectNative === mock
    },
    { progressive, invitation, duplicate },
  )
  context.on('page', (tab) => tab.on('pageerror', (e) => errors.push(e.message)))
  page = await context.newPage()
  await page.goto(new URL('/sidepanel.html?lesson=demo', worker.url()).href)
  await page.bringToFront()
  const panel = page.locator('.chat-panel[data-ready=true]')
  const input = panel.locator('textarea')
  const send = async (text) => {
    assert.equal(await page.evaluate(() => window.mockReady), true, '原生接口模拟未就绪，拒绝联网')
    await input.fill(text)
    await input.press('Enter')
  }
  const checkAttached = async (quote) => {
    const attached = panel.locator('.attached')
    await attached.locator('p', { hasText: quote }).waitFor()
    assert.equal(await attached.locator('p').textContent(), quote)
    assert.equal(await attached.locator('.quote-reading').count(), 0)
  }
  const checkAnswerLayout = async (quote, reading) => {
    const turn = panel.locator('.chat-turn').first()
    const question = turn.locator('.chat-question')
    const answer = turn.locator('.chat-answer')
    const original = answer.locator('.answer-source [lang="ja"]')
    const pronunciation = answer.locator('.answer-source .quote-reading')
    const explanation = answer.locator('.answer-explanation')
    await pronunciation.waitFor()
    assert.equal(await question.locator('blockquote').textContent(), quote)
    assert.equal(await question.locator('.quote-reading').count(), 0)
    const questionText = await question.innerText()
    assert.equal(questionText.split(quote).length, 2)
    assert.ok(!questionText.includes(reading))
    assert.equal(await original.textContent(), quote)
    assert.equal(await pronunciation.innerText(), reading)
    const text = await answer.innerText()
    for (const line of [quote, reading]) assert.equal(text.split(line).length, 2, text)
    const [ja, latin, body] = await Promise.all(
      [original, pronunciation, explanation].map((el) => el.boundingBox()),
    )
    assert.ok(ja.y + ja.height <= latin.y + 1, '罗马字应独立显示在日文下方')
    assert.ok(latin.y + latin.height <= body.y + 1, '解释应显示在罗马字下方')
  }
  const modelReading = 'Dareka o matte iru no?'
  await panel.locator('.chat-title h1', { hasText: '海辺の駅で' }).waitFor()
  assert.equal(await page.locator('.lines,.transcript,.study').count(), 0)
  await panel.getByTitle('引用原句').click()
  await page.locator('.quote-picker button', { hasText: sentence }).click()
  await checkAttached(sentence)
  const picker = panel.getByRole('button', { name: '选择模型和思考强度' })
  const dialogSettings = page.getByRole('dialog', { name: '学习设置' })
  await input.fill('这里为什么用ている？')
  await page.evaluate(() => (window.catalogUnavailable = true))
  await picker.click()
  await dialogSettings.getByText('模型列表暂时不可用').waitFor()
  await page.evaluate(() => (window.catalogUnavailable = false))
  await dialogSettings.getByRole('button', { name: '重试' }).click()
  await dialogSettings.getByLabel('ChatGPT 模型').selectOption('second')
  await dialogSettings.getByLabel('思考强度').selectOption('xhigh')
  await dialogSettings.getByRole('button', { name: '关闭', exact: true }).click()
  await picker.filter({ hasText: '超高' }).waitFor()
  assert.equal(await input.inputValue(), '这里为什么用ている？')
  await checkAttached(sentence)
  assert.ok(await panel.locator('.compose-bottom').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await send('这里为什么用ている？')
  await panel.locator('.chat-reply-actions').waitFor()
  await checkAnswerLayout(sentence, modelReading)
  const answers = panel.locator('.chat-answer .answer-explanation')
  const firstAnswer = await answers.first().innerText()
  assert.equal(await answers.first().locator('strong').textContent(), '待っている')
  assert.match(firstAnswer, /^待っている（matte iru）\s*表示正在等待。$/)
  assert.equal(await panel.locator('.drafts').count(), 0)
  const [question] = await page.evaluate(() => window.sent)
  assert.equal(question.quote, sentence)
  assert.equal(question.lines[3].ja, sentence)
  assert.equal(question.mode, 'auto')
  console.log('✓ 先显示日文原句、模型给出的整句罗马字，再显示补齐注音的 Markdown 解释')

  await send('请帮我总结这篇文章中的语法并制卡')
  const drafts = panel.locator('.drafts').first()
  const add = drafts.getByRole('button', { name: /加入语法牌组/ })
  await add.waitFor()
  assert.deepEqual(await page.evaluate(() => window.choices), [
    ['second', 'xhigh'],
    ['second', 'xhigh'],
  ])
  console.log('✓ 侧栏选择模型与强度，目录读取失败后可重试，引用、输入和模型选择保留，对话与制卡都应用设置')
  // Playwright's click scrolls into view automatically. Assert the initial
  // placement separately, before touching a draft or the scroll container.
  await page.waitForFunction(
    () => {
      const flow = document.querySelector('.chat-flow')?.getBoundingClientRect()
      const button = document.querySelector('.drafts .primary')?.getBoundingClientRect()
      return flow && button && button.top >= flow.top - 1 && button.bottom <= flow.bottom + 1
    },
    undefined,
    { timeout: 3000 },
  )
  assert.equal(await drafts.locator('.draft').count(), 2)
  assert.match(await drafts.locator('.draft-pattern').first().innerText(), /ている.*te iru/i)
  assert.match(await add.textContent(), /2 张/)
  const summary = await answers.nth(1).innerText()
  assert.equal(summary.match(/\bte iru\b/gi)?.length, 1)
  assert.match(summary, /表示动作正在进行/)
  assert.doesNotMatch(await panel.innerText(), /GRAMMAR_CARDS|"cards"/)
  const task = await page.evaluate(() => window.sent.at(-1))
  assert.equal(task.mode, 'grammar')
  assert.equal(task.history.at(-1).quote, sentence)
  assert.match(task.history.at(-1).answer, /\bmatte iru\b/i)
  assert.deepEqual(task.existingPatterns, [])
  await drafts.getByRole('checkbox', { name: '选择 ' + invitation.pattern }).uncheck()
  await drafts.locator('summary').first().click()
  const preview = drafts.locator('.draft-answer', { hasText: sentence })
  await preview.waitFor()
  const annotatedFormation = '动词「て形」（tekei）＋「いる」（iru）'
  assert.ok((await preview.innerText()).includes(annotatedFormation))
  const book = (scope, state) =>
    scope.locator('.example .token[data-state="' + state + '"]', { hasText: '本' })
  await book(preview, 'new').waitFor()
  await preview.locator('.token[data-state=new]', { hasText: '待' }).waitFor()
  const quoteReading = 'Dareka o matte iru no?'
  const exampleReading = 'Ima, hon o yonde iru.'
  assert.deepEqual(await preview.locator('.romaji[lang="ja-Latn"]').allInnerTexts(), [
    quoteReading,
    exampleReading,
  ])
  assert.match(await add.textContent(), /1 张/)
  await add.click()
  await drafts.getByText('已入组', { exact: true }).waitFor()
  assert.equal(await drafts.locator('input[type=checkbox]').count(), 1)
  console.log('✓ 自然语言制卡、草稿自动滚动、同批去重、勾选并入组')

  await page.reload()
  await drafts.getByText('已入组', { exact: true }).waitFor()
  assert.deepEqual(await answers.allInnerTexts(), [firstAnswer, summary])
  await checkAnswerLayout(sentence, modelReading)

  const statusQuestion = '这句话啥意思，是什么语法，制过卡吗'
  await panel.getByTitle('引用原句').click()
  await page.locator('.quote-picker button', { hasText: sentence }).click()
  await checkAttached(sentence)
  await send(statusQuestion)
  const statusTurn = panel.locator('.chat-turn', { hasText: statusQuestion })
  await statusTurn.locator('.chat-reply-actions').waitFor()
  const statusRequest = await page.evaluate(() => window.sent.at(-1))
  assert.equal(statusRequest.question, statusQuestion)
  assert.equal(statusRequest.quote, sentence)
  assert.equal(statusRequest.mode, 'auto')
  assert.match(await statusTurn.locator('.chat-answer').innerText(), /表示正在等待/)
  assert.match(await statusTurn.innerText(), /当前语法牌组.*1 张/s)
  assert.equal(await panel.locator('.drafts').count(), 1)
  assert.equal(await panel.getByRole('alert').count(), 0)
  console.log('✓ 引用原句问“制过卡吗”时正常讲解并显示已入组数量，不生成新草稿')

  await send('请重新总结全文语法并制作卡片')
  const repeated = panel.locator('.drafts').nth(1)
  await repeated.getByText(/这次没有需要加入的新语法卡/).waitFor()
  assert.equal(await repeated.locator('.draft').count(), 0)
  assert.equal(await repeated.locator('.primary').count(), 0)
  assert.ok(
    (await page.evaluate(() => window.sent.at(-1).existingPatterns)).flat().includes(progressive.pattern),
  )
  console.log('✓ 重载后保留对话、历史卡和缩约写法不重复入组')

  const opened = context.waitForEvent('page')
  await repeated.getByRole('button', { name: '查看牌组' }).click()
  const review = await opened
  await review.waitForURL(/view=grammar/)
  const card = review.locator('.grammar-flash')
  await review.getByText('今天新增 1 张卡，明天开始复习').waitFor()
  await installReviewClock(review, new Date(Date.now() + 86_400_000))
  await review.reload()
  await card.locator('.grammar-prompt h2', { hasText: progressive.pattern }).waitFor()
  await card.locator('.grammar-prompt .token[data-state=new]', { hasText: '待' }).waitFor()
  assert.ok((await card.innerText()).includes(sentence))
  assert.equal(await card.locator('.grammar-prompt .romaji').innerText(), quoteReading)
  assert.equal(await card.locator('.example').count(), 0)
  assert.ok(!(await card.innerText()).includes(progressive.meaning))
  const trash = card.getByRole('button', { name: '删除语法卡' })
  const dialog = review.getByRole('dialog', { name: '删除语法卡？' })
  await trash.click()
  await dialog.getByRole('button', { name: '取消' }).click()
  await trash.click()
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await review.getByText('还没有语法卡').waitFor()
  await page.bringToFront()
  await drafts.getByRole('checkbox', { name: '选择 ' + progressive.pattern }).waitFor()
  await drafts.getByRole('checkbox', { name: '选择 ' + invitation.pattern }).uncheck()
  await add.click()
  await drafts.getByText('已入组', { exact: true }).waitFor()
  await review.bringToFront()
  await review.getByText('今天新增 1 张卡，明天开始复习').waitFor()
  await review.clock.fastForward(86_400_000)
  await card.locator('.grammar-prompt h2', { hasText: progressive.pattern }).waitFor()
  console.log('✓ 从复习页删除语法卡，可取消并可从原对话草稿重新入组')
  await card.getByRole('button', { name: '显示答案' }).click()
  const answer = await card.locator('.grammar-answer').innerText()
  assert.ok(answer.includes(annotatedFormation))
  for (const key of ['meaning', 'usage', 'example', 'exampleZh']) assert.ok(answer.includes(progressive[key]))
  assert.equal(await card.locator('.example .romaji').innerText(), exampleReading)
  const lookup = review.locator('dialog.word-dialog .word-box')
  await book(card, 'new').click()
  await lookup.locator('.definition b', { hasText: '书籍' }).waitFor()
  await review.keyboard.press('3') // The lookup must not grade the underlying card.
  await lookup.getByRole('button', { name: '认识', exact: true }).click()
  await lookup.waitFor({ state: 'hidden' })
  await book(card, 'read').waitFor()
  assert.equal(await card.locator('.grammar-prompt h2').innerText(), progressive.pattern)
  await card.locator('.ratings button').nth(2).click()
  await review.getByText('本轮语法复习已完成').waitFor()
  await review.locator('.deck-picker button', { hasText: '单词牌组' }).click()
  await review.getByText('还没有复习卡').waitFor()
  assert.equal(await review.locator('.grammar-deck').count(), 0)

  await page.bringToFront()
  if (!(await preview.isVisible())) await drafts.locator('summary').first().click()
  await book(preview, 'read').waitFor()
  await panel.getByTitle('更多选项').click()
  await panel.getByRole('button', { name: '删除当前对话' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '删除对话' }).click()
  await panel.locator('.chat-start').waitFor()
  assert.equal(await panel.locator('.chat-turn').count(), 0)
  await review.bringToFront()
  await review.reload()
  await review.locator('.deck-picker button', { hasText: '语法牌组' }).click()
  await review.getByText('本轮语法复习已完成').waitFor()
  await review.getByRole('button', { name: '全部语法 1' }).click()
  await review.locator('.entry', { hasText: progressive.pattern }).click()
  assert.equal(await review.locator('.details .quote .romaji').innerText(), quoteReading)
  assert.equal(await review.locator('.details .example .romaji').innerText(), exampleReading)
  const details = review.locator('.details')
  await details.locator('.quote .token[data-state=new]', { hasText: '待' }).waitFor()
  await book(details, 'read').click()
  assert.ok(await lookup.getByRole('button', { name: '已认识', exact: true }).isDisabled())
  await lookup.getByRole('button', { name: '学习单词', exact: true }).click()
  await book(details, 'learning').waitFor()
  if (await lookup.isVisible()) await lookup.getByRole('button', { name: '关闭查词' }).click()
  console.log('✓ 语法例句查词不打断复习，认识后草稿同步，在全部语法中可再次查词并加入学习')
  assert.deepEqual(errors, [])
  console.log('✓ 语法草稿、复习、全部语法显示整句罗马字，删除对话保留卡片和排期')
  await review.getByRole('button', { name: '删除语法卡 ' + progressive.pattern }).click()
  await dialog.getByRole('button', { name: '确认删除' }).click()
  await review.getByText('还没有语法卡').waitFor()
  await review.reload()
  await review.getByText('还没有语法卡').waitFor()
  assert.deepEqual(errors, [])
  console.log('✓ 在全部语法中删除已评分卡和复习进度，刷新后保持删除状态')

  // The model's macron distinguishes its reading from the local dictionary spelling.
  await page.bringToFront()
  await panel.locator('.chat-start').waitFor()
  await page.evaluate(
    async ({ quote, answer }) => {
      window.cafeAnswer = answer
      await chrome.storage.session.set({ 'ny:quote:demo': { quote, created: Date.now() } })
    },
    { quote: cafeQuote, answer: [cafeQuote, cafeReading, '', cafeAnswer].join('\n') },
  )
  await checkAttached(cafeQuote)
  await send('解释一下这段话的语法')
  const checkCafeAnswer = async () => {
    await panel.locator('.chat-reply-actions').waitFor()
    await checkAnswerLayout(cafeQuote, cafeReading)
    assert.equal(await answers.locator('ul,ol,li').count(), 0)
    assert.equal(await panel.getByRole('button', { name: /展开原答|收起原答/ }).count(), 0)
    const keywords = answers.locator('h3.grammar-keyword')
    const examples = answers.locator('h3.grammar-keyword + p + blockquote.grammar-example')
    assert.equal(await keywords.count(), cafePoints.length)
    assert.equal(await examples.count(), cafePoints.length)
    assert.equal(await answers.locator(':scope > p:first-child').innerText(), cafeTranslation)
    const text = await answers.innerText()
    for (const [i, point] of cafePoints.entries()) {
      const title = keywords.nth(i)
      assert.equal(await title.locator('[lang="ja"]').innerText(), point.keyword)
      assert.equal(await title.locator('[lang="ja-Latn"]').innerText(), point.reading)
      assert.deepEqual((await title.innerText()).split('\n'), [point.keyword, point.reading])
      assert.equal(await answers.locator('h3.grammar-keyword + p').nth(i).innerText(), point.explanation)
      const example = examples.nth(i)
      assert.deepEqual(await example.locator('[lang]').evaluateAll((nodes) => nodes.map((n) => n.lang)), [
        'ja',
        'ja-Latn',
        'zh-CN',
      ])
      assert.deepEqual((await example.innerText()).split('\n'), point.example)
      for (const line of point.example) assert.equal(text.split(line).length, 2, text)
    }
  }
  await checkCafeAnswer()
  await page.reload()
  await checkCafeAnswer()
  // Capture only the extension's copy action, leaving the system clipboard untouched.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copiedAnswer = text
        },
      },
    })
  })
  await panel.getByTitle('复制回答').click()
  assert.equal(
    await page.evaluate(() => window.copiedAnswer),
    [cafeQuote, cafeReading, '', cafeAnswer].join('\n'),
  )
  assert.deepEqual(errors, [])
  console.log('✓ 语法关键词下方显示读音、解释和三行例句，刷新后保留引用与原答，复制保留 Markdown')
} catch (error) {
  console.error(
    await page
      ?.locator('body')
      .innerText({ timeout: 500 })
      .catch(() => ''),
    errors,
  )
  throw error
} finally {
  await context.close()
}
