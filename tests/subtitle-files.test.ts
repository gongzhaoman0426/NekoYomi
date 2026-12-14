import { it } from 'node:test'
import assert from 'node:assert/strict'
import { rankSubtitles } from '../src/bili/subtitle-files'

it('selects episode 1 and 10 independently in four public catalog naming schemes', () => {
  for (const [first, tenth] of [
    [
      '[SubsPlease] Sousou no Frieren - 01 (1080p) [F02B9CEE] ja.srt',
      '[SubsPlease] Sousou no Frieren - 10 (1080p) [098F3650] ja.srt',
    ],
    [
      'SPY x FAMILY (2022) - S01E01 - OPERATION STRIX [HDTV-720p Proper][8bit][x264][AAC 2.0][JA]-SubsPlease.jpn.srt',
      'SPY×FAMILY.S01E10.【MISSION：10】.ドッジボール大作戦.WEBRip.Amazon.ja-jp[sdh].srt',
    ],
    [
      '[VCB-Studio] BOCCHI THE ROCK! [01][Ma10p 1080p][x265 flac].AT-X.ja.ass',
      'Bocchi the Rock! - S01E10 - After Dark HDTV-1080p.ja.srt',
    ],
    [
      '[Crunchyroll Retime] Kimetsu no Yaiba - S01E01.ja.srt',
      '鬼滅の刃.S01E10.ずっと一緒にいる.WEBRip.Netflix.ja[cc].srt',
    ],
  ]) {
    const files = [first, tenth]
    assert.deepEqual(rankSubtitles(files, 1), [first])
    assert.deepEqual(rankSubtitles(files, 10), [tenth])
    assert.deepEqual(rankSubtitles(files, 2), [])
  }
})

it('rejects other seasons and leaves absolute episode numbering intact', () => {
  const first = 'Show.S01E01.ja.srt',
    second = 'Show.S02E01.ja.srt',
    absolute = 'Show.S02E29.ja.srt'
  assert.deepEqual(rankSubtitles([first, second, 'Show - 01.ass'], 1), [first])
  assert.deepEqual(rankSubtitles([first, second, 'Show - 01.ass'], 1, 2), [second])
  assert.deepEqual(rankSubtitles([second, 'Show.S03E01.ja.srt'], 1), [])
  assert.deepEqual(rankSubtitles([second, absolute], 1), [second])
  assert.deepEqual(rankSubtitles([second, absolute], 29, 2), [absolute])
  assert.deepEqual(rankSubtitles([second, absolute], 1, 1), [])
  assert.deepEqual(rankSubtitles(['Show Season 2 - 01.srt'], 1, 1), [])
  assert.deepEqual(rankSubtitles(['Show Season 2 - 01.srt'], 1, 2), ['Show Season 2 - 01.srt'])
  assert.deepEqual(rankSubtitles(['Show.S01E10.1080p.ja.srt'], 10), ['Show.S01E10.1080p.ja.srt'])
  assert.deepEqual(rankSubtitles(['Show 第2季 第1話.ass'], 1, 2), ['Show 第2季 第1話.ass'])
  assert.deepEqual(rankSubtitles(['SPY×FAMILY Part 2 - S01E13.srt'], 1), [])
})

it('avoids trailers, specials, alternate languages, batches, fractional and technical numbers', () => {
  const rejects = [
    'Show - 01-04.srt',
    'Show S01E01-E04.srt',
    'Show S01E01 + 02.ass',
    'Show S01E01.5.srt',
    'Show - 01 TVSP.ass',
    'Show - 01[NCOP].srt',
    'Show - 01 [OVA].srt',
    'Show Preview 01.srt',
    'S1 E01 (OP & ED Lyrics).ass',
    'Show.S01E01.予告.vtt',
    'Show.S01E01.en.srt',
    'Show.S01E01.zh-Hans.srt',
    'Show - 01 [CHS, JPN].ass',
    'Show [01].ja-en.ass',
    'Show [01].JPSC.ass',
    'Show [01].eng.srt',
    '../Show - 01.srt',
    'Show - 01.mp4',
    'Show - 01.srt.bak',
    'Show - 01x.ass',
    'Show S01E11.ja.srt',
    'Show [1080p] [10bit].ass',
    'Show S01E10 [01].ass',
    'Show [01ABCD12].ass',
  ]
  assert.deepEqual(rankSubtitles(rejects, 1), [])
  assert.deepEqual(rankSubtitles(['Show.S01E10.1080p.ja.srt', 'Show.S01E11.ja.srt'], 1), [])
  assert.deepEqual(rankSubtitles(['01.srt'], 0), [])
  assert.deepEqual(rankSubtitles(['01.srt'], 1.5), [])
})

it('prefers plain Japanese SRT, supports labelled VTT and ASS, and preserves original paths', () => {
  const primary = 'Title S01E01v2.jpn.srt'
  const full = 'Ｔｉｔｌｅ 第０１話.vtt'
  const cc = 'Title S01E01.ja[cc].srt'
  const ass = 'Title - 01v2 (720p).ass'
  const files = [ass, full, cc, primary, primary]
  const ranked = rankSubtitles(files, 1)
  assert.equal(ranked[0], primary)
  assert.deepEqual(new Set(ranked), new Set(files))
  assert.equal(ranked.length, 4)
  assert.deepEqual(rankSubtitles(['01.srt', 'Episode 01.vtt', 'Show S1 E01.ass'], 1).length, 3)
})
