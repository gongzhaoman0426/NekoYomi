import assert from 'node:assert/strict'
import { it } from 'node:test'
import { sentences } from '../src/japanese/sentences'
import { segmentLine, word } from '../src/japanese/segments'

it('finds sentence ends inside one cue while keeping quotation marks and mid-sentence line breaks', () => {
  const cases = [
    ['今から\n帰ります。', '今日はどうだった？', 'いい天気だった！'],
    ['「本当！？」', '「そうだよ。」'],
    ['「おいしい！」と彼が言った。', ' また食べたい'],
    ['今はまだ途中'],
    ['駅です。', '\n  次は家です。'],
  ]
  for (const parts of cases) {
    const text = parts.join('')
    for (const tokens of [undefined, segmentLine(text)]) {
      const result = sentences(text, tokens)
      assert.deepEqual(
        result.map((s) => s.text),
        parts,
      )
      assert.deepEqual(
        result.map((s) => s.tokens.map((t) => t.text).join('')),
        parts,
      )
    }
  }
})

it('splits only punctuation tokens and preserves word keys for study and lookup', () => {
  const food = word('食べ', '食べる')
  const go = word('行こ', '行く')
  const parts = sentences('食べた？「行こう！」', [
    food,
    word('た'),
    { text: '？「' },
    go,
    word('う'),
    { text: '！」' },
  ])
  assert.deepEqual(
    parts.map((s) => s.text),
    ['食べた？', '「行こう！」'],
  )
  assert.equal(parts[0]?.tokens[0], food)
  assert.equal(parts[1]?.tokens[1], go)
  assert.equal(parts[1]?.tokens[0]?.text, '「')
  assert.equal(parts[0]?.tokens.at(-1)?.text, '？')
})
