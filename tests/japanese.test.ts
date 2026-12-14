import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { toRomaji, tokenizeLines } from '../src/japanese'
import { analyze, loadTokenizer } from '../src/japanese/ipadic'
import { sampleWord } from '../src/sample-words'
import story from '../src/station.json' with { type: 'json' }

test('packaged IPADIC tokenizes inflections, readings and the complete offline lesson', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /^\/dict\/[a-z_]+\.dat\.gz$/)
    return new Response(await readFile(new URL(`../public${url}`, import.meta.url)))
  })
  const tokenizer = await loadTokenizer()
  const split = (text: string) => analyze(tokenizer, text)

  const verb = split('食べました。')[0]
  assert.deepEqual(verb, {
    text: '食べ',
    key: '食べる',
    lemma: '食べる',
    pos: '動詞',
    kana: 'たべる',
  })
  assert.equal(split('食べない。')[0].key, verb.key)
  assert.equal(split('食べる')[0].key, verb.key)
  assert.equal(split('駅へ走った。').find((w) => w.key === '走る')?.kana, 'はしる')
  assert.equal(split('私は猫。').find((w) => w.key === 'は')?.kana, 'わ')
  assert.equal(split('猫を見る').find((w) => w.key === 'を')?.kana, 'お')
  assert.equal(split('ﾊﾟｰﾃｨｰ')[0].key, 'パーティー')

  for (const text of ['猫  と\n犬。', '🍣 😸！？', '', ...story.map((cue) => cue.ja)]) {
    const parts = split(text)
    assert.equal(parts.map((part) => part.text).join(''), text)
    for (const part of parts) {
      if (/^[\p{P}\p{S}\s]+$/u.test(part.text)) assert.equal(part.key, undefined)
    }
  }
  for (const { ja } of story) {
    for (const part of split(ja)) {
      if (!part.key) continue
      const gloss = sampleWord(part.key, ja)
      assert.ok(gloss?.romaji, `Missing sample gloss for ${part.key}`)
      assert.match(gloss.exampleRomaji, /^[A-Z][a-z, ']+[.?!]$/, gloss.example)
      assert.match(gloss.quoteRomaji, /^[A-Z][a-z, ']+[.?!]$/, ja)
    }
  }
})

test('offline glosses use the inflected sentence reading and the exact source quote', () => {
  const first = sampleWord('君', '海辺の駅で、君に出会った。')
  const later = sampleWord('君', '君は静かに海を見ていた。')
  assert.equal(first?.exampleRomaji, 'Kimi ni aete yokatta.')
  assert.equal(first?.quoteRomaji, 'Umibe no eki de, kimi ni deatta.')
  assert.equal(later?.quoteRomaji, 'Kimi wa shizuka ni umi o mite ita.')
  assert.equal(sampleWord('電車', 'もうすぐ電車が来るよ。')?.exampleRomaji, 'Densha de gakkou e iku.')
  assert.equal(sampleWord('一匹', '小さな猫が、一匹。')?.quoteRomaji, 'Chiisana neko ga, ippiki.')
  assert.equal(sampleWord('君', '君を見た。'), undefined)
})

test('without a worker, retain punctuation, spacing and clickable Japanese segments', async () => {
  assert.deepEqual(await tokenizeLines([]), [])
  const [parts, empty] = await tokenizeLines(['私 は猫です。', ''])
  assert.equal(parts.map((part) => part.text).join(''), '私 は猫です。')
  assert.ok(parts.some((part) => part.key === '猫'))
  assert.equal(parts.at(-1)?.key, undefined)
  assert.deepEqual(empty, [])
})

test('romaji handles small tsu, palatalized syllables, syllabic n, and vowel marks', () => {
  assert.equal(toRomaji('ぜんぶ'), 'zenbu')
  assert.equal(toRomaji('いっしょ'), 'issho')
  assert.equal(toRomaji('とうきょう'), 'toukyou')
  assert.equal(toRomaji('しんよう'), "shin'you")
  assert.equal(toRomaji('ｺｰﾋｰ'), 'koohii')
  assert.equal(toRomaji('こーひー'), 'koohii')
  assert.equal(toRomaji('パーティー'), 'paatii')
  assert.equal(toRomaji('ファイル'), 'fairu')
})
