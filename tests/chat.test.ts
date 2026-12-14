import assert from 'node:assert/strict'
import { it } from 'node:test'
import { cardRequest, grammarQuestion, reply, visibleAnswer, type ChatMessage } from '../src/chat'
import { sample } from '../src/lesson'
import { asProse, splitSentence } from '../src/chat-sentence'

const quote = sample.lines[3]!.ja
const base = {
  pattern: '〜ている',
  patternRomaji: 'te iru',
  aliases: ['〜てる'],
  level: 'N5',
  meaning: '正在做某事',
  formation: '动词て形＋いる',
  usage: '动作正在进行。',
  line: 4,
  translation: '你在等谁吗？',
  quoteRomaji: [
    ['誰かを', 'Dareka o'],
    ['待っているの？', 'matte iru no?'],
  ],
  example: '本を読んでいる。',
  exampleRomaji: [
    ['本を', 'Hon o'],
    ['読んでいる。', 'yonde iru.'],
  ],
  exampleZh: '正在看书。',
}
const saved = { ...base, quote, quoteRomaji: 'Dareka o matte iru no?', exampleRomaji: 'Hon o yonde iru.' }
const turn = {
  lesson: sample,
  history: [],
  quote,
  question: grammarQuestion,
  existing: [],
  signal: new AbortController().signal,
}
const marker = '<<<GRAMMAR_CARDS>>>'
const response = (...cards: unknown[]) =>
  '「ている」（te iru）表示动作正在进行。\n' + marker + '\n' + JSON.stringify({ cards })

it('asks for natural paragraphs and complete readings in free chat too', async () => {
  const answer = '「私は駅へ行った。」（Watashi wa eki e itta.）意思是“我去了车站”。'
  const result = await reply(
    async (_, { instructions = '' } = {}) => {
      assert.match(instructions, /第一句直接给结论/)
      assert.match(instructions, /中等篇幅/)
      assert.match(instructions, /不要列要点/)
      assert.match(instructions, /每一处日文.*罗马字/)
      assert.match(instructions, /「は」（wa）/)
      return answer
    },
    {
      ...turn,
      lesson: { ...sample, id: 'free', lines: [] },
      question: '我去了车站怎么说？',
      quote: undefined,
    },
  )
  assert.equal(result.answer, answer)
})

it('keeps the quote and the complete model answer separate while streaming and in history', async () => {
  const paragraph = '这句话是在问“你在等人吗？”说话人看到对方像是在等人，却不知道等的是谁。'
  const explanation =
    paragraph + '\n\n「待っている」（matte iru）说明说话时还在等。句尾的问法也很自然，像是朋友之间随口一问。'
  const reading = 'Dareka o matte iru no?'
  const raw = [quote, reading, '', explanation].join('\n')
  const seen: string[] = []
  const result = await reply(
    async (_, { instructions = '', onText } = {}) => {
      assert.match(instructions, /第一行逐字重复日文原句/)
      assert.match(instructions, /第二行单独写整句罗马字/)
      assert.match(instructions, /每个语法点单独讲/)
      assert.match(instructions, /### 日文关键词（romaji）/)
      assert.match(instructions, /日文例句、整句罗马字、自然的中文译文/)
      assert.doesNotMatch(instructions, /不要.{0,12}加小标题/)
      assert.doesNotMatch(instructions, /GRAMMAR_CARDS|最多.{0,5}个要点/)
      for (const snapshot of [quote.slice(0, 2), quote, quote + '\nDareka', raw]) onText?.(snapshot)
      return raw
    },
    { ...turn, question: '解释一下这段话的语法', onText: (s) => seen.push(s) },
  )
  assert.equal(result.quote, quote)
  assert.equal(result.answer, raw)
  assert.deepEqual(seen, [quote.slice(0, 2), quote, quote + '\nDareka', raw])
  assert.deepEqual(splitSentence(result.answer), { sentence: { ja: quote, romaji: reading }, explanation })
  await reply(
    async (prompt) => {
      const [previous] = JSON.parse(prompt).history
      assert.equal(previous.quote, quote)
      assert.equal(previous.answer, raw)
      return '可以。'
    },
    { ...turn, quote: undefined, history: [result], question: '还有别的说法吗？' },
  )
})

it('never fabricates the answer opening from the quote or replaces a model reading', async () => {
  const raw = '学校へ行った。\nGakkō e itta.\n\n我去了学校。'
  const input = { ...turn, quote: '駅へ行った。', question: '把车站换成学校怎么说？' }
  const changed = await reply(async () => raw, input)
  assert.equal(changed.quote, input.quote)
  assert.equal(changed.answer, raw)
  assert.deepEqual(splitSentence(changed.answer), {
    sentence: { ja: '学校へ行った。', romaji: 'Gakkō e itta.' },
    explanation: '我去了学校。',
  })
  const explanation = '这句话描述了已经发生的事情。'
  const plain = await reply(async () => explanation, input)
  assert.equal(plain.quote, input.quote)
  assert.equal(plain.answer, explanation)
  assert.equal(splitSentence(plain.answer).sentence, undefined)
})

it('keeps each grammar explanation together with its own example and complete reading', async () => {
  const text = [
    '### 〜ちゃった（chatta）',
    '想象一下，刚想分一半给朋友，却发现自己已经吃光了。',
    '> ごめん、ぜんぶたべちゃった。\n> Gomen, zenbu tabechatta.\n> 抱歉，我全吃光了。',
    '### 〜の？（no?）',
    '问话时，也可以顺口确认一下。',
    '> もうかえるの？\n> Mou kaeru no?\n> 这就要回去啦？',
  ].join('\n\n')
  const result = await reply(async () => text, {
    ...turn,
    question: '这两个语法怎么用？',
    quote: undefined,
  })
  assert.equal(result.answer, text)
  assert.equal(result.drafts, undefined)
})

it('removes unsolicited list formatting without dropping the end of an explanation', () => {
  const bullets = '- 先限定比较的范围。\n- 再说明最喜欢的是哪家店。\n- 最后说明人已经到了。'
  assert.equal(
    asProse(bullets, '不喜欢要点式回答'),
    '先限定比较的范围。再说明最喜欢的是哪家店。最后说明人已经到了。',
  )
  assert.equal(asProse(bullets, '请分点说明'), bullets)
})

it('fills missing readings in the final answer without changing code or doubling existing readings', async () => {
  const question = '这个表达怎么用？'
  const raw = '用**ありがとう**道谢。「すし」(sushi) 是寿司。\n\n`かな` https://example.org/かな'
  const seen: string[] = []
  const result = await reply(
    async (_, options) => {
      options?.onText?.(raw)
      return raw
    },
    { ...turn, question, onText: (text) => seen.push(text) },
  )
  assert.equal(result.answer, raw.replace('**ありがとう**', '**ありがとう**（arigatou）'))
  assert.equal(seen.at(-1), result.answer)
  assert.equal((await reply(async () => result.answer, { ...turn, question })).answer, result.answer)
})

it('fills readings inside explanations without modifying the Japanese grammar key', async () => {
  const raw = '「**は**」作助词时读 wa。'
  const result = await reply(
    async () =>
      raw +
      '\n' +
      marker +
      '\n' +
      JSON.stringify({
        cards: [
          {
            ...base,
            patternRomaji: undefined,
            formation: '动词「て」（te）形＋「いる」',
            usage: '口语中常缩为「てる」。',
          },
        ],
      }),
    turn,
  )
  assert.equal(result.answer, '「**は**」（wa）作助词时读 wa。')
  const draft = result.drafts?.[0]
  assert.equal(draft?.pattern, base.pattern)
  assert.equal(draft?.patternRomaji, 'te iru')
  assert.equal(draft?.formation, '动词「て」（te）形＋「いる」（iru）')
  assert.equal(draft?.usage, '口语中常缩为「てる」（teru）。')
})

it('distinguishes asking about grammar from actually requesting a deck', () => {
  for (const question of [
    '总结这篇文章中的语法制卡',
    '请把刚才的回答做成三张语法卡片',
    '只给 N2 句型做卡',
    '帮我创建一张卡',
    '把这个句型加入语法牌组',
    '能帮我把这个做成语法卡吗？',
    '制过卡吗？没有就帮我制卡',
    '如果没制过卡就帮我做一张语法卡',
    '请用之前的原句重新制卡',
    grammarQuestion,
  ]) {
    assert.equal(cardRequest(question), true, question)
  }
  for (const question of [
    '请解释这句的语法',
    '怎么制作语法卡片？',
    '不要做卡片',
    '只总结语法，不制卡',
    '不需要制卡',
    '只解释，不用生成语法卡',
    '这句话啥意思，是什么语法，制过卡吗',
    '这个语法之前做过卡片吗？',
    '我有没有制作语法卡？',
    '是否已经加入语法牌组',
    '制卡了没？',
    '这个句型做成语法卡了吗？',
    '这句话生成过卡片没',
    '这个句型有没有卡？',
  ]) {
    assert.equal(cardRequest(question), false, question)
  }
})

it('explains the quoted sentence and checks saved cards locally without requesting drafts', async () => {
  const quote = '今日はいろんな形を探しました。'
  const question = '这句话啥意思，是什么语法，制过卡吗'
  const text = [quote, 'Kyou wa ironna katachi o sagashimashita.', '', '今天我们找了各种形状。'].join('\n')
  const lesson = { ...sample, lines: [{ start: 0, end: 2, ja: quote, zh: '' }] }
  const stored = { ...saved, pattern: '〜ました', quote: '今日は いろんな形を探しました' }
  const input = { ...turn, lesson, question, quote, existing: [saved, stored] }
  const streamed: string[] = []
  const result = await reply(
    async (prompt, options) => {
      const request = JSON.parse(prompt)
      assert.equal(request.mode, 'auto')
      assert.equal(request.quote, quote)
      assert.equal(request.existingPatterns, undefined)
      assert.doesNotMatch(options!.instructions!, /GRAMMAR_CARDS/)
      options?.onText?.(text)
      return text
    },
    { ...input, onText: (chunk) => streamed.push(chunk) },
  )
  assert.ok(result.answer.startsWith(text))
  assert.match(result.answer, /当前语法牌组.*1 张/)
  assert.equal(streamed.at(-1), result.answer)
  assert.equal(result.drafts, undefined)

  // An earlier unsaved draft, another card's example and unsolicited model
  // metadata are not evidence that this source sentence is in the deck.
  const absent = await reply(async () => text + '\n' + marker + '{"cards":[{}]}', {
    ...input,
    history: [{ ...result, drafts: [stored] }],
    existing: [{ ...saved, example: quote }],
  })
  assert.match(absent.answer, /当前语法牌组里没有/)
  assert.doesNotMatch(absent.answer, /GRAMMAR_CARDS|cards/)
  assert.equal(absent.drafts, undefined)
})

it('keeps the explicit grammar button authoritative even with a status question in the input', async () => {
  const result = await reply(
    async (prompt) => {
      assert.equal(JSON.parse(prompt).mode, 'grammar')
      return response(base)
    },
    { ...turn, question: '制过卡吗？', forceCards: true },
  )
  assert.equal(result.drafts?.length, 1)
})

it('checks a standalone quoted card status question locally, including after removal', async () => {
  const ask = async () => assert.fail('A local deck lookup must not contact ChatGPT')
  const input = { ...turn, question: '这句话制过卡吗？' }
  assert.match((await reply(ask, { ...input, existing: [saved] })).answer, /当前语法牌组.*1 张/)
  assert.match((await reply(ask, input)).answer, /当前语法牌组里没有/)
  assert.match((await reply(ask, { ...input, quote: undefined })).answer, /引用原句/)
})

it('passes only this lesson and its last eight turns to ordinary chat, with no grammar inventory', async () => {
  const history: ChatMessage[] = Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    lessonId: sample.id,
    created: i,
    question: '为什么？' + i,
    answer: '原因' + i,
  }))
  history.push({ ...history[0]!, lessonId: 'another', answer: '另一课的回答' })
  const seen: string[] = []
  const result = await reply(
    async (prompt, options) => {
      const data = JSON.parse(prompt)
      assert.equal(data.lines[3].ja, quote)
      assert.equal(data.quote, quote)
      assert.equal(data.history.length, 8)
      assert.equal(data.history[0].answer, '原因2')
      assert.equal(data.history.at(-1).answer, '原因9')
      assert.equal(data.mode, 'auto')
      assert.equal(data.existingPatterns, undefined)
      assert.doesNotMatch(prompt, /另一课/)
      options?.onText?.('等待')
      options?.onText?.('等待某人。')
      return '等待某人。'
    },
    {
      ...turn,
      question: '那是什么意思？',
      history,
      existing: [saved],
      onText: (text) => seen.push(text),
    },
  )
  assert.deepEqual(seen, ['等待', '等待某人。'])
  assert.equal(result.answer, '等待某人。')
  assert.equal(result.lessonId, sample.id)
  assert.equal(result.drafts, undefined)
})

it('hides streaming card metadata, recovers exact original quotes and deduplicates aliases', async () => {
  for (let i = 1; i < marker.length; i++) assert.equal(visibleAnswer('总结\n' + marker.slice(0, i)), '总结')
  const seen: string[] = []
  const result = await reply(
    async (prompt, options) => {
      const data = JSON.parse(prompt)
      assert.equal(data.mode, 'grammar')
      assert.match(options!.instructions!, /exampleRomaji/)
      assert.match(options!.instructions!, /quoteRomaji/)
      assert.deepEqual(data.existingPatterns, [['〜のだ', '〜んです']])
      const text = response(
        { ...base, quote: '伪造的台词' },
        { ...base, pattern: '動詞て形＋いる' },
        { ...base, pattern: 'んだ', aliases: [] },
      )
      options?.onText?.(text)
      return text
    },
    {
      ...turn,
      existing: [{ ...saved, pattern: '〜のだ', aliases: ['〜んです'] }],
      onText: (t) => seen.push(t),
    },
  )
  assert.deepEqual(seen, [result.answer])
  assert.doesNotMatch(result.answer, /cards|GRAMMAR/)
  assert.equal(result.drafts?.length, 1)
  assert.equal(result.drafts?.[0]?.quote, quote)
  assert.equal(result.drafts?.[0]?.pattern, base.pattern)
  assert.equal(result.drafts?.[0]?.patternRomaji, base.patternRomaji)
  assert.equal(result.drafts?.[0]?.quoteRomaji, saved.quoteRomaji)
  assert.equal(result.drafts?.[0]?.exampleRomaji, saved.exampleRomaji)
  assert.equal(result.skipped, 2)
  const again = await reply(async () => response({ ...base, pattern: 'てる' }), {
    ...turn,
    existing: result.drafts!,
  })
  assert.deepEqual(again.drafts, [])
  assert.equal(again.skipped, 1)
})

it('rejects missing readings, a misquoted original or a partial grammar example', async () => {
  for (const invalid of [
    { exampleRomaji: undefined },
    { quoteRomaji: [] },
    { quoteRomaji: [['彼を待っているの？', 'Kare o matte iru no?']] },
    { exampleRomaji: [['読んでいる。', 'Yonde iru.']] },
    {
      exampleRomaji: [
        ['本を', 'Hon o'],
        ['読んでいる。', '.'],
      ],
    },
    { exampleRomaji: [['本を読んでいる。', 'Hon o 読んで iru.']] },
  ]) {
    await assert.rejects(
      reply(async () => response({ ...base, ...invalid }), turn),
      /罗马字/,
    )
  }
})

it('keeps both sentences in a quote, including punctuation returned as separate fragments', async () => {
  const card = {
    ...base,
    line: 1,
    quoteRomaji: [
      ['今', 'Ima'],
      ['、', ','],
      ['何をしているの？', 'nani o shite iru no？'],
      ['教えて。', 'Oshiete。'],
    ],
  }
  const lesson = { ...sample, lines: [{ start: 0, end: 2, ja: '今、何をしているの？\n教えて。', zh: '' }] }
  const result = await reply(async () => response(card), { ...turn, lesson })
  assert.equal(result.drafts?.[0]?.quoteRomaji, 'Ima, nani o shite iru no? Oshiete.')
})

it('handles empty or fenced decks and rejects a broken reply or a missing source line', async () => {
  const empty = await reply(async () => JSON.stringify({ cards: [] }), turn)
  assert.deepEqual(empty.drafts, [])
  const fenced = await reply(
    async () => '简要总结\n```json\n' + JSON.stringify({ cards: [base] }) + '\n```',
    turn,
  )
  assert.equal(fenced.answer, '简要总结')
  assert.equal(fenced.drafts?.[0]?.quote, quote)
  await assert.rejects(
    reply(async () => response({ ...base, line: 10001 }), turn),
    /原句/,
  )
  await assert.rejects(
    reply(async () => response({ ...base, formation: '' }), turn),
    /缺少必要信息/,
  )
  await assert.rejects(
    reply(async () => marker + '{', turn),
    /格式不完整/,
  )
  await assert.rejects(
    reply(async () => '无法分析', turn),
    /没有返回/,
  )
})

it('does not send a card request without Japanese or after cancellation', async () => {
  let called = false
  const ask = async () => {
    called = true
    return 'ok'
  }
  const lesson = { ...sample, lines: [{ start: 0, end: 1, ja: '', zh: '中文' }] }
  await assert.rejects(reply(ask, { ...turn, lesson }), /日语原句/)
  await assert.rejects(reply(ask, { ...turn, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(called, false)
  const controller = new AbortController()
  await assert.rejects(
    reply(
      async () => {
        controller.abort()
        return response(base)
      },
      { ...turn, signal: controller.signal },
    ),
    { name: 'AbortError' },
  )
})
