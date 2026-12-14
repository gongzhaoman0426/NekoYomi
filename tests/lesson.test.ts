import assert from 'node:assert/strict'
import { it } from 'node:test'
import { explain, pending, translate } from '../src/ai'
import type { BiliVideo, Cue } from '../src/bilibili'
import { align, clock, currentLine, fromVideo, parseCaptions, type Lesson } from '../src/lesson'

const cue = (start: number, end: number, text: string): Cue => ({ start, end, text })
const ja = [cue(1, 3, 'おはよう。'), cue(3, 5, '行こう！')]
const zh = [cue(1, 3, '早上好。'), cue(3, 5, '走吧！')]
const video: BiliVideo = {
  id: 'ep1',
  url: 'https://www.bilibili.com/bangumi/play/ep1',
  title: '朝',
  ja,
  zh: [],
}

it('parses BOM/CRLF SRT with multi-line cues, missing separators and out-of-order timestamps', () => {
  const srt =
    '\uFEFF1\r\n00:00:05,500 --> 00:00:07,000\r\n<i>二</i>\r\n2\r\n' +
    '00:00:02,009 --> 00:00:04,120\r\n一\r\n行目\r\n\r\n3\r\n00:00:08,000 --> 00:00:07,500\r\n消す'
  assert.deepEqual(parseCaptions(srt), [cue(2.009, 4.12, '一\n行目'), cue(5.5, 7, '二')])
})

it('parses WebVTT with ruby markup, cue settings, voice tags and short timestamps', () => {
  const vtt =
    'WEBVTT\n\nscene one\n01:12.100 --> 01:14.200 align:start position:20%\n' +
    '<v 先生><ruby>猫<rt>ねこ</rt></ruby>&nbsp;&amp;&nbsp;犬</v>'
  assert.deepEqual(parseCaptions(vtt), [cue(72.1, 74.2, '猫 & 犬')])
})

it('parses ASS dialogue, Bilibili JSON and plain text while filtering empty and invalid entries', () => {
  const ass = '[Events]\nDialogue: 0,1:00:01.20,1:00:02.50,Default,,0,0,0,,{\\an8}はい,はい\\N来た！'
  assert.deepEqual(parseCaptions(ass), [cue(3601.2, 3602.5, 'はい,はい\n来た！')])
  const json = JSON.stringify({
    body: [
      { from: '2', to: 4, content: ' 朝 ' },
      { from: -1, to: 0, content: 'x' },
      { from: 3, to: 5, content: '   ' },
      { from: 'x', to: 7, content: 'x' },
    ],
  })
  assert.deepEqual(parseCaptions(json), [cue(2, 4, '朝')])
  assert.deepEqual(parseCaptions(' 出発 \n \n到着\n'), [cue(0, 4, '出発'), cue(4, 8, '到着')])
  assert.deepEqual(parseCaptions('\n'), [])
})

it('aligns split cues once by maximum overlap and preserves the full Chinese track for reading', () => {
  const chinese = [
    cue(1.1, 1.8, '早上'),
    cue(2, 2.9, '好。'),
    cue(2.9, 4.9, '走吧！'),
    cue(5.2, 5.3, '快！'),
    cue(8, 9, '片尾'),
  ]
  const lesson = fromVideo({ ...video, zh: chinese })
  assert.deepEqual(
    lesson.lines.map((l) => l.zh),
    ['早上 好。', '走吧！ 快！'],
  )
  assert.deepEqual(lesson.chinese, chinese)
  assert.deepEqual(
    lesson.lines.map((l) => l.ja),
    ja.map((c) => c.text),
  )
  assert.equal(currentLine(lesson.lines, 2.999), 0)
  assert.equal(currentLine(lesson.lines, 3), 1)
  assert.equal(clock(65.9), '01:05')
})

it('prefers cached official Japanese over automatic tracks but only reuses matching translations', () => {
  const cached = fromVideo({ ...video, zh })
  const auto = { ...video, ja: [cue(1, 3, '自動')], auto: true }
  assert.deepEqual(fromVideo(auto, cached).lines, cached.lines)
  assert.deepEqual(fromVideo({ ...video, ja: [], error: '网络断开' }, cached).lines, cached.lines)
  assert.deepEqual(fromVideo(video, cached).lines, cached.lines)
  assert.deepEqual(fromVideo({ ...video, id: 'ep2' }, cached).lines, align(ja, []))
  const edited = [cue(1, 3, 'またね。'), cue(3.2, 5, '行こう！')]
  assert.deepEqual(fromVideo({ ...video, ja: edited }, cached).lines, align(edited, []))
  assert.equal(fromVideo({ ...video, zh: [cue(1, 3, '早！')] }, cached).lines[0]!.zh, '早！')
  assert.equal(fromVideo(video, fromVideo(auto)).source, 'official')
})

it('translates Chinese-only subtitles to Japanese, caches matching source lines and accepts reordered IDs', async () => {
  const original = { ...video, ja: [], zh }
  const source = fromVideo(original)
  assert.deepEqual(pending(source, 'zh'), [])
  assert.deepEqual(pending(source, 'ja'), [0, 1])
  const signal = new AbortController().signal
  let saved: Lesson = source
  await translate(
    async (prompt, options) => {
      assert.equal(options?.signal, signal)
      assert.ok(prompt.includes(zh[0]!.text))
      return JSON.stringify([
        { id: 1, text: '行こう！' },
        { id: 0, text: 'おはよう。' },
      ])
    },
    source,
    'ja',
    signal,
    async (next) => {
      saved = next
    },
  )
  assert.equal(saved.source, 'translated')
  assert.deepEqual(saved.lines, align(ja, zh))
  assert.deepEqual(fromVideo(original, saved).lines, saved.lines)
  const edited = { ...original, zh: [zh[0]!, cue(3, 5, '再见。')] }
  assert.deepEqual(pending(fromVideo(edited, saved), 'ja'), [1])
  assert.deepEqual(pending(source, 'ja'), [0, 1])
  await translate(
    async () => assert.fail('nothing to request'),
    saved,
    'ja',
    signal,
    async () => assert.fail(),
  )
})

it('rejects malformed, incomplete, duplicate, blank and foreign rows before committing any translation', async () => {
  for (const response of [
    'not JSON',
    '[{"id":0,"text":"早"}]',
    '[{"id":0,"text":"早"},{"id":0,"text":"早"}]',
    '[{"id":0,"text":"早"},{"id":1,"text":" "}]',
    '[{"id":0,"text":"早"},{"id":2,"text":"走"}]',
  ]) {
    const lesson = fromVideo(video)
    let saved = 0
    await assert.rejects(
      translate(
        async () => response,
        lesson,
        'zh',
        new AbortController().signal,
        async () => {
          saved++
        },
      ),
      /格式|漏译|序号/,
    )
    assert.equal(saved, 0)
    assert.deepEqual(lesson.lines, align(ja, []))
  }
})

it('retains complete batches after a later failure and retries only missing rows', async () => {
  const source = fromVideo({ ...video, ja: Array.from({ length: 35 }, (_, i) => cue(i, i + 1, '行' + i)) })
  source.lines[0]!.zh = '原字幕'
  const snapshot = structuredClone(source)
  const progress: [number, number][] = []
  let saved: Lesson = source
  const update = async (next: Lesson, done: number, total: number) => {
    progress.push([done, total])
    saved = next
  }
  const signal = new AbortController().signal
  let requests = 0
  await assert.rejects(
    translate(
      async () => {
        if (++requests > 1) throw new Error('断开连接')
        return JSON.stringify(
          Array.from({ length: 32 }, (_, index) => ({ id: index + 1, text: '已译' + index })),
        )
      },
      source,
      'zh',
      signal,
      update,
    ),
    /断开连接/,
  )
  assert.deepEqual(source, snapshot)
  assert.deepEqual(progress, [[32, 34]])
  assert.deepEqual(pending(saved, 'zh'), [33, 34])
  const checkpoint = saved
  await translate(
    async (prompt) => {
      assert.ok(!prompt.includes('"id":32,'))
      assert.ok(prompt.includes('"id":33,'))
      return JSON.stringify([
        { id: 33, text: '三十三' },
        { id: 34, text: '三十四' },
      ])
    },
    saved,
    'zh',
    signal,
    update,
  )
  assert.deepEqual(progress, [
    [32, 34],
    [2, 2],
  ])
  assert.deepEqual(pending(saved, 'zh'), [])
  assert.deepEqual(pending(checkpoint, 'zh'), [33, 34])
  assert.equal(saved.lines[0]!.zh, '原字幕')
  assert.equal(saved.lines[1]!.zh, '已译0')
})

it('discards a valid response arriving after cancellation', async () => {
  const abort = new AbortController()
  const lesson = fromVideo(video)
  await assert.rejects(
    translate(
      async () => {
        abort.abort()
        return JSON.stringify([
          { id: 0, text: '早！' },
          { id: 1, text: '走！' },
        ])
      },
      lesson,
      'zh',
      abort.signal,
      async () => assert.fail('cancelled batch persisted'),
    ),
    { name: 'AbortError' },
  )
  assert.deepEqual(pending(lesson, 'zh'), [0, 1])
})

it('asks about the selected form in context and derives romaji only from a validated reading', async () => {
  const token = { text: '走っ', lemma: '走る', pos: '動詞' }
  const signal = new AbortController().signal
  const gloss = {
    written: '走る',
    kana: 'はしる',
    level: 'N5',
    meaning: '跑',
    pos: '动词',
    usage: '五段动词',
    quoteRomaji: [
      ['猫が', 'Neko ga'],
      ['走った。', 'hashitta.'],
    ],
    example: '公園で走る。',
    exampleRomaji: [
      ['公園で', 'Kouen de'],
      ['走る。', 'hashiru.'],
    ],
    translation: '在公园里跑步。',
  }
  const lookup = await explain(
    async (prompt, options) => {
      assert.equal(options?.signal, signal)
      for (const element of ['走っ', '走る', '猫が走った。', 'exampleRomaji', 'quoteRomaji'])
        assert.ok(prompt.includes(element))
      return '\x60\x60\x60json\n' + JSON.stringify({ ...gloss, romaji: 'wrong' }) + '\n\x60\x60\x60'
    },
    token,
    '猫が走った。',
    signal,
  )
  assert.deepEqual(lookup, {
    ...gloss,
    romaji: 'hashiru',
    quoteRomaji: 'Neko ga hashitta.',
    exampleRomaji: 'Kouen de hashiru.',
  })
  for (const invalid of [
    { kana: '走る' },
    { level: 'N0' },
    { usage: '' },
    { translation: undefined },
    { exampleRomaji: [] },
    { quoteRomaji: undefined },
  ]) {
    await assert.rejects(
      explain(async () => JSON.stringify({ ...gloss, ...invalid }), token, '猫が走った。', signal),
      /词条/,
    )
  }
  await assert.rejects(
    explain(async () => JSON.stringify(gloss), token, '猫が走った。犬も走った。', signal),
    /原句的罗马字/,
  )
  assert.equal(
    (await explain(async () => JSON.stringify({ ...gloss, level: '非重点' }), token, '猫が走った。', signal))
      .level,
    '非重点',
  )
})

it('keeps fallback-language cues separate from Japanese and Chinese until translations are available', async () => {
  const original = { ...video, ja: [], fallback: [cue(1, 2, 'Good morning.')], language: 'en' }
  let lesson = fromVideo(original)
  assert.deepEqual(lesson.lines[0], { start: 1, end: 2, ja: '', zh: '', other: 'Good morning.' })
  const signal = new AbortController().signal
  await translate(
    async (prompt) => {
      assert.ok(prompt.includes('Good morning.'))
      return '[{"id":0,"text":"おはよう。"}]'
    },
    lesson,
    'ja',
    signal,
    async (next) => {
      lesson = next
    },
  )
  await translate(
    async () => '[{"id":0,"text":"早上好。"}]',
    lesson,
    'zh',
    signal,
    async (next) => {
      lesson = next
    },
  )
  assert.equal(lesson.source, 'translated')
  assert.deepEqual(fromVideo(original, lesson).lines, lesson.lines)
  const edited = fromVideo({ ...original, fallback: [cue(1, 2, 'Good night.')] }, lesson)
  assert.deepEqual(pending(edited, 'ja'), [0])
  assert.deepEqual(pending(edited, 'zh'), [0])
})

it('adds a newly available Chinese track to cached official Japanese', () => {
  const cached = fromVideo(video)
  for (const live of [
    { ...video, ja: [], zh },
    { ...video, ja: [cue(1, 3, '自動')], auto: true, zh },
  ]) {
    const next = fromVideo(live, cached)
    assert.deepEqual(next.chinese, zh)
    assert.deepEqual(next.lines, align(ja, zh))
    assert.equal(next.source, 'official')
  }
})

it('retains direct Chinese translations from a non-Japanese source', async () => {
  const other = { ...video, ja: [], fallback: [cue(1, 2, 'Good morning.')] }
  let saved = fromVideo(other)
  await translate(
    async () => '[{"id":0,"text":"早安。"}]',
    saved,
    'zh',
    new AbortController().signal,
    async (next) => {
      saved = next
    },
  )
  assert.deepEqual(fromVideo(other, saved).lines, saved.lines)
})
