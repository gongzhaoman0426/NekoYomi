import 'fake-indexeddb/auto'
import { it } from 'node:test'
import assert from 'node:assert/strict'
import { decodeAudio, transcribe, whisperCue } from '../native/whisper.mjs'
import { fromVideo, type Lesson } from '../src/lesson'
import { db } from '../src/db'
import {
  canTranscribe,
  saveTranscript,
  saveVideoTranslation,
  videoCues,
  withTranscript,
} from '../src/whisper/transcript'

const ja = [
  { start: 1, end: 3, text: '春が来た。' },
  { start: 5, end: 8, text: '桜を見に行こう。' },
]
const zh = [
  { start: 1.2, end: 3.1, text: '春天来了。' },
  { start: 4, end: 4.2, text: '（音乐）' },
  { start: 5.5, end: 8, text: '去看樱花吧。' },
]
const video = { id: 'ep919', url: 'https://www.bilibili.com/bangumi/play/ep919', title: '春', ja: [], zh }
const base = fromVideo(video)

it('clips Whisper timestamps to the audio and ignores non-dialogue records', () => {
  assert.deepEqual(whisperCue('[01:03:17.150 --> 01:03:20.200]  駅に着いた。  ', 3800), {
    start: 3797.15,
    end: 3800,
    text: '駅に着いた。',
  })
  for (const invalid of [
    'warning',
    '[00:00:00.000 --> 00:00:01.000] [Music]',
    '[00:00:02.000 --> 00:00:01.000] 時計',
    '[00:00:10.100 --> 00:00:11.200] 猫',
  ])
    assert.equal(whisperCue(invalid, 10), undefined)
})

it('only accepts bounded audio, refuses bad payloads, and skips silent PCM before starting the model', async () => {
  for (const bad of ['https://example.com/', 'AAAA', '??==', '', Buffer.alloc(1920002).toString('base64')])
    assert.throws(() => decodeAudio('pcm', bad), /音频/)
  assert.throws(() => decodeAudio('dash', 'YWJj'), /音频/)
  assert.throws(() => decodeAudio('url', 'YWJj'), /音频/)
  const silent = { format: 'pcm', audio: Buffer.alloc(32000).toString('base64') }
  assert.deepEqual(await transcribe(silent, new AbortController().signal, assert.fail), [])
  await assert.rejects(transcribe(silent, AbortSignal.abort(), assert.fail), { name: 'AbortError' })
})

it('uses the video clock for double-speed audio and clips padded end timestamps', () => {
  const pcm = Buffer.alloc(6 * 32000).toString('base64')
  assert.deepEqual(videoCues(ja, { pcm, start: 23, end: 35 }), [
    { start: 25, end: 29, text: ja[0]!.text },
    { start: 33, end: 35, text: ja[1]!.text },
  ])
  assert.deepEqual(videoCues(ja, { pcm, start: 23, end: 18 }), [])
})

it('aligns the Chinese track, caches the result on a refresh, and prefers a new Japanese track', () => {
  const result = withTranscript(base, ja, 'episode')
  assert.equal(result.source, 'whisper')
  assert.equal(result.whisperMode, 'episode')
  assert.deepEqual(
    result.lines.map((line) => line.zh),
    ['春天来了。', '去看樱花吧。'],
  )
  assert.deepEqual(result.chinese, zh)
  assert.equal(canTranscribe(result), false)
  assert.equal(fromVideo(video, result).source, 'whisper')
  const fresh = fromVideo({ ...video, ja }, result)
  assert.equal(fresh.source, 'official')
  assert.equal(fresh.whisperMode, undefined)
  assert.throws(() => withTranscript(fresh, ja, 'episode'), /已有/)
  assert.throws(() => withTranscript({ ...fresh, source: 'import' }, ja, 'playback'), /已有/)
  assert.throws(() => withTranscript(base, [], 'episode'), /没有识别/)
  assert.equal(withTranscript({ ...fresh, source: 'translated' }, ja, 'episode').source, 'whisper')
})

it('replaying, seeking, and upgrading a partial transcript do not duplicate lines or lose translations', () => {
  const start = fromVideo({ ...video, zh: [] })
  const partial = withTranscript(start, ja.slice(1), 'playback')
  partial.lines[0]!.zh = '来赏花吧。'
  const earlier = withTranscript(partial, ja, 'playback')
  const replay = withTranscript(earlier, [{ start: 5.2, end: 7.5, text: '桜を見にいこう' }], 'playback')
  assert.deepEqual(replay.lines, earlier.lines)
  assert.deepEqual(
    replay.lines.map((line) => line.start),
    [1, 5],
  )
  assert.equal(replay.lines[1]!.zh, '来赏花吧。')
  assert.equal(withTranscript(replay, ja, 'episode').lines[1]!.zh, '来赏花吧。')
})

it('merges concurrent translations by original sentence and refuses to overwrite a newer import', async () => {
  const signal = new AbortController().signal
  const start = fromVideo({ ...video, id: 'ep928', zh: [] })
  const first = await saveTranscript(start, ja.slice(1), 'playback', signal)
  const translated = structuredClone(first)
  translated.lines[0]!.zh = '去赏花吧。'
  await saveTranscript(start, ja.slice(0, 1), 'playback', signal)
  const saved = await saveVideoTranslation(first, translated)
  assert.deepEqual(
    saved.lines.map((line) => line.zh),
    ['', '去赏花吧。'],
  )
  const imported: Lesson = {
    ...start,
    lines: [{ start: 1, end: 2, ja: 'おはよう。', zh: '' }],
    source: 'import',
  }
  await db.lessons.put(imported)
  await assert.rejects(saveTranscript(start, ja, 'episode', signal), /已有/)
  await assert.rejects(saveVideoTranslation(first, translated), /已更新/)
  await assert.rejects(saveTranscript(start, ja, 'episode', AbortSignal.abort()), { name: 'AbortError' })
  assert.deepEqual(await db.lessons.get(start.id), imported)
})

it('detects the reported caption loop across interruptions and retains legitimate short replies', async () => {
  const { repairRanges } = await import('../src/whisper/transcript')
  const line = (start: number, ja: string, end = start + 2) => ({ start, end, ja, zh: '' })
  const repeat = 'エルフの感覚は分かりませんね。'
  const original: Lesson = {
    ...base,
    source: 'whisper',
    whisperMode: 'episode',
    chinese: undefined,
    lines: [
      line(440, '残す前の台詞'),
      line(461, repeat),
      line(464, 'まったく。'),
      line(467, '他の台詞'),
      line(473, repeat),
      ...[482, 486, 490, 491, 493, 495, 496, 498].map((t) => line(t, repeat, t + 1)),
      line(499, '別の文'),
      ...[
        501, 503, 508, 511, 516, 519, 523, 527, 529, 532, 535, 537, 539, 541, 542, 544, 546, 548, 550, 552,
        554,
      ].map((t) => line(t, repeat.replace('。', '！'), t + 1)),
      line(556, 'まとめられた長い文', 585),
      line(585, '残す次の台詞'),
    ],
  }
  const ranges = repairRanges(original)
  assert.deepEqual(ranges, [{ start: 461, end: 585 }])
  assert.deepEqual(repairRanges({ ...original, source: 'official' }), [])
  assert.deepEqual(
    repairRanges({
      ...original,
      lines: [
        line(1, 'はい'),
        line(3, 'はい'),
        line(5, 'はい'),
        line(8, 'はい'),
        line(10, 'はい'),
        line(12, repeat),
        line(17, repeat),
      ],
    }),
    [],
  )
  const repaired = withTranscript(
    original,
    [
      { start: 462, end: 464, text: repeat },
      { start: 530, end: 534, text: '新しい台詞' },
    ],
    'episode',
    ranges,
  )
  assert.deepEqual(
    repaired.lines.map((l) => l.ja),
    ['残す前の台詞', repeat, '新しい台詞', '残す次の台詞'],
  )
  assert.throws(
    () => withTranscript(original, [{ start: 0, end: 5, text: '別の場所' }], 'episode', ranges),
    /保留/,
  )
  assert.throws(
    () =>
      withTranscript(
        original,
        [461, 465, 469].map((start) => ({ start, end: start + 1, text: repeat })),
        'episode',
        ranges,
      ),
    /保留/,
  )
})

it('maps speech to the original timeline and splits on corroborated pauses only', async () => {
  const { speechRegions, speechWindows, alignSpeech } = await import('../native/voice.mjs')
  const spans = speechRegions(
    'Detected 3 speech segments:\nSpeech segment 0: start = 12.00, end = 152.00\nSpeech segment 1: start = 152.00, end = 290.00\nSpeech segment 2: start = 478.00, end = 755.00\n',
    8,
  )
  assert.deepEqual(spans, [
    { start: 0.12, end: 2.9 },
    { start: 4.78, end: 7.55 },
  ])
  const group = speechWindows(spans, 8)[0]!
  const parts = alignSpeech([{ start: 0, end: 7.6, text: 'おはよう。 行こう。' }], group)
  assert.deepEqual(parts, [
    { start: 0.02, end: 3.02, text: 'おはよう。' },
    { start: 4.68, end: 7.6, text: '行こう。' },
  ])
  assert.equal(alignSpeech([{ start: 3.4, end: 4.4, text: '幻覚です。' }], group).length, 0)
  assert.equal(alignSpeech([{ start: 0, end: 7.6, text: '長い一言' }], group).length, 1)
  assert.equal(
    speechWindows([...spans, { start: 20, end: 25 }, { start: 26, end: 35 }, { start: 35.8, end: 46 }], 46)
      .length,
    3,
  )
  const continuous = speechRegions(
    'Detected 2 speech segments:\nSpeech segment 0: start = 0.00, end = 2400.00\nSpeech segment 1: start = 2400.00, end = 4800.00\n',
    48,
  )
  assert.deepEqual(
    speechWindows(continuous, 48).map(({ start, end }) => [start, end]),
    [
      [0, 24],
      [24, 48],
    ],
  )
  assert.throws(() => speechRegions('invalid', 20), /检测/)
})

it('single corrections refresh text but do not erase separate Chinese cues or replace newer edits', async () => {
  const { correctTranscript } = await import('../src/whisper/transcript')
  const id = 'ep930'
  const start = withTranscript({ ...base, id }, ja, 'episode')
  await db.lessons.put(start)
  const original = start.lines[0]!
  const saved = await correctTranscript(id, original, ' 春がきた。 ')
  assert.equal(saved.lines[0]?.ja, '春がきた。')
  assert.equal(saved.lines[0]?.zh, zh[0]!.text)
  await assert.rejects(correctTranscript(id, original, '旧字幕'), /变更/)
  await assert.rejects(correctTranscript(id, original, '   '), /请输入/)
  await assert.rejects(saveTranscript(start, ja, 'episode', new AbortController().signal, 'all'), /变更/)
  assert.deepEqual(await db.lessons.get(id), saved)
  const next = await saveTranscript(saved, ja, 'episode', new AbortController().signal, 'all')
  assert.deepEqual(next.lines, start.lines)
  await db.lessons.put({ ...start, chinese: undefined })
  const corrected = await correctTranscript(id, original, 'もう春よ。')
  assert.equal(corrected.lines[0]!.zh, '')
  assert.equal(corrected.lines[1]!.zh, start.lines[1]!.zh)
})
