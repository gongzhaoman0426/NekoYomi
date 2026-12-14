import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Line } from '../src/lesson'
import { reflow } from '../src/youtube/reflow'

const cue = (start: number, end: number, ja: string): Line => ({ start, end, ja, zh: '' })

it('joins a split sentence, then starts the next one inside a cue at a word timestamp', () => {
  const input = [
    { ...cue(1, 3, '日本語を勉強し'), zh: '日语' },
    { ...cue(3, 9, 'たいですか 今日は'), anchors: [{ offset: 6, time: 4.75 }] },
    cue(9, 11, '晴れです'),
  ]
  const original = structuredClone(input)
  assert.deepEqual(reflow(input, ['日本語を勉強したいですか？', '今日は晴れです。']), [
    cue(1, 4.75, '日本語を勉強したいですか？'),
    cue(4.75, 11, '今日は晴れです。'),
  ])
  assert.deepEqual(input, original)
})

it('preserves the gap before another speaker, refusing to merge across a long pause', () => {
  const input = [cue(0, 1.4, 'おはよう'), cue(4, 5.5, 'おはよう')]
  assert.deepEqual(reflow(input, ['おはよう。', 'おはよう！']), [
    cue(0, 1.4, 'おはよう。'),
    cue(4, 5.5, 'おはよう！'),
  ])
  assert.throws(() => reflow(input, ['おはよう、おはよう！']))
})

it('interpolates within each native timing interval and ignores corrupt word positions', () => {
  const input = [
    {
      ...cue(10, 20, '春夏 秋冬。東西南北'),
      anchors: [
        { offset: -1, time: 11 },
        { offset: 1, time: Number.NaN },
        { offset: 6, time: 12 },
        { offset: 3, time: 14 },
        { offset: 7, time: 11 },
        { offset: 8, time: 22 },
        { offset: 99, time: 19 },
      ],
    },
  ]
  assert.deepEqual(reflow(input, ['春夏、', '秋冬。', '東西、', '南北。']), [
    cue(10, 11, '春夏、'),
    cue(11, 12, '秋冬。'),
    cue(12, 16, '東西、'),
    cue(16, 20, '南北。'),
  ])
  assert.deepEqual(reflow([cue(1, 5, '春夏 秋冬')], ['春夏。', '秋冬。']), [
    cue(1, 3, '春夏。'),
    cue(3, 5, '秋冬。'),
  ])
})

it('maps UTF-16 anchors to graphemes and preserves original spelling across width changes', () => {
  const text = 'ﾊﾞｽ🚌。Ｎ３です'
  const input = [{ ...cue(2, 9, text), anchors: [{ offset: text.indexOf('Ｎ'), time: 7 }] }]
  assert.deepEqual(reflow(input, ['バス🚌！', 'N3です。']), [cue(2, 7, 'ﾊﾞｽ🚌！'), cue(7, 9, 'Ｎ３です。')])
})

it('rejects missing words, substitutions, repetition, reordering, changed numbers and invented text', () => {
  const input = [cue(0, 7, '朝はコーヒーを'), cue(8, 11, '1.5杯飲みます')]
  for (const changed of [
    ['朝はコーヒー。', '1.5杯飲みます。'],
    ['朝は紅茶を1.5杯飲みます。'],
    ['朝はコーヒーをコーヒーを1.5杯飲みます。'],
    ['1.5杯飲みます。', '朝はコーヒーを。'],
    ['朝はコーヒーを15杯飲みます。'],
    ['朝はコーヒーを1.5杯飲みます。', 'おいしいです。'],
    ['朝はコーヒーを1.5杯飲みま'],
    ['朝はコーヒーを1.5杯飲みます。', '！'],
    [],
  ])
    assert.throws(() => reflow(input, changed))
})

it('restores sparse omitted hesitations without tolerating missing content in a long batch', () => {
  const lead = '天気がいいので駅まで歩きましょう。'.repeat(6)
  const input = [cue(0, 22, lead), cue(22, 25, 'えーと、駅は左です。')]
  assert.deepEqual(reflow(input, [lead, '駅は左です。']), input)
  assert.throws(() => reflow(input, [lead, 'えーと、左です。']))
})

it('rejects broken input timelines and keeps punctuation-only outer cue bounds', () => {
  assert.throws(() => reflow([cue(3, 4, '前'), cue(2, 3, '後')], ['前。', '後。']))
  assert.throws(() => reflow([cue(1, 1, 'はい')], ['はい。']))
  assert.throws(() => reflow([cue(0, Infinity, 'はい')], ['はい。']))
  assert.throws(() => reflow([cue(0, 0.1, '…'), cue(9, 10, 'はい')], ['はい。']))
  assert.deepEqual(reflow([cue(1, 1.1, '「'), cue(1.1, 2, 'はい'), cue(2, 2.1, '」')], ['「はい」']), [
    cue(1, 2.1, '「はい」'),
  ])
})
