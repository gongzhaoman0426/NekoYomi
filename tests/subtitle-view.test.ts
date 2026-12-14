import assert from 'node:assert/strict'
import { it } from 'node:test'
import { parseSubtitleView } from '../src/bili/subtitle-view'

function field(tag: number, data: number[] | string) {
  const value = typeof data === 'string' ? [...new TextEncoder().encode(data)] : data
  const n = value.length
  return [tag, ...(n < 128 ? [n] : [128 | (n & 127), n >>> 7]), ...value]
}

const catalog = (...items: number[][]) =>
  Uint8Array.from(
    field(
      0x0a,
      items.flatMap((data) => field(0x1a, data)),
    ),
  )
const url = '//aisubtitle.hdslb.com/track.json?auth_key=123'
const japanese = [...field(0x1a, 'ja'), ...field(0x22, '日本語'), ...field(0x2a, url)]

it('reads nested subtitle metadata, skipping unknown fields and 64-bit IDs', () => {
  const signed = 'https://subtitle.bilibili.com/' + 'a'.repeat(140) + '?x=a%2Fb'
  const data = catalog(
    [8, ...Array(9).fill(255), 1, 49, ...Array(8).fill(0), ...japanese],
    [61, 0, 0, 0, 0, ...field(0x2a, signed), ...field(0x1a, 'ai-zh-Hans')],
  )
  assert.deepEqual(parseSubtitleView(data)?.subtitle?.subtitles, [
    { lan: 'ja', lan_doc: '日本語', subtitle_url: url },
    { lan: 'ai-zh-Hans', lan_doc: '', subtitle_url: signed },
  ])
})

it('only recognizes the confirmed empty subtitle response', () => {
  assert.deepEqual(parseSubtitleView(Uint8Array.of(10, 0)), { subtitle: { subtitles: [] } })
  for (const text of ['', '<html>blocked</html>', '{"code":-403}', '\n\x00\x10\x01'])
    assert.equal(parseSubtitleView(new TextEncoder().encode(text)), undefined)
})

it('never infers tracks, URLs or languages from unstructured text', () => {
  const data = catalog(
    [...field(0x22, '日本語'), ...field(0x2a, url)],
    [...field(0x1a, 'ja'), ...field(0x22, url)],
    [...field(0x1a, 'zh'), ...field(0x2a, '字幕 ' + url)],
    [...field(0x1a, 'zh'), ...field(0x2a, '//hdslb.com.example.org/evil')],
    field(0x32, japanese),
  )
  assert.equal(parseSubtitleView(data), undefined)
})

it('rejects truncation, invalid UTF-8, invalid wire types and overlong varints', () => {
  const valid = catalog(japanese)
  for (let i = 0; i < valid.length; i++) assert.equal(parseSubtitleView(valid.subarray(0, i)), undefined)
  for (const suffix of [[0], [8, 128], [9, 1], [13, 0], [14], [8, ...Array(10).fill(255), 1]])
    assert.equal(parseSubtitleView(Uint8Array.from([...valid, ...suffix])), undefined)
  assert.equal(parseSubtitleView(catalog([...japanese, ...field(0x22, [255])])), undefined)
})
