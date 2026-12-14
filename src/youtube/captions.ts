import type { Captions, Cue } from '../bili/captions'
import { parseCaptions } from '../lesson'

export type Track = {
  baseUrl?: string
  languageCode?: string
  vssId?: string
  kind?: string
  body?: string
  cues?: Cue[]
}

type Segment = { utf8?: string; tOffsetMs?: number }
type CaptionEvent = { tStartMs?: number; dDurationMs?: number; segs?: Segment[] }

// Parse in the extension document. YouTube's page can enforce Trusted Types,
// which otherwise prevent DOMParser from reading the XML caption formats.
export function parseTimedText(body: string): Cue[] {
  const raw = body.trim()
  if (!raw || raw.length > 5_000_000) return []
  try {
    if (raw.startsWith('WEBVTT') && raw.includes('-->')) return parseCaptions(raw)
    const cues: Cue[] = []
    const clean = (value: string) =>
      value
        .replace(/\u200b/g, '')
        .replace(/[^\S\r\n]+/g, ' ')
        .replace(/ *[\r\n]+ */g, '\n')
        .trim()
    function add(start: number, duration: number, value: string, segments?: Segment[]) {
      const text = clean(value)
      if (!text || !Number.isFinite(start) || start < 0) return
      const end = start + (Number.isFinite(duration) && duration > 0 ? duration : 2)
      // YouTube ASR often timestamps individual fragments within an event.
      // Keep the offsets against the same cleaned text used by the reader.
      const anchors: NonNullable<Cue['anchors']> = []
      let cursor = 0
      for (const seg of segments ?? []) {
        const word = clean(seg?.utf8 ?? '')
        if (!word) continue
        const offset = text.indexOf(word, cursor)
        if (offset < 0) continue
        cursor = offset + word.length
        const time = (Math.round(start * 1000) + Number(seg.tOffsetMs)) / 1000
        if (offset > 0 && time > (anchors.at(-1)?.time ?? start) && time < end) anchors.push({ offset, time })
      }
      cues.push({ start, end, text, ...(anchors.length && { anchors }) })
    }
    if (raw.startsWith('{')) {
      const { events } = JSON.parse(raw) as { events?: CaptionEvent[] }
      for (const event of events ?? []) {
        if (!Array.isArray(event?.segs)) continue
        add(
          Number(event.tStartMs ?? 0) / 1000,
          Number(event.dDurationMs) / 1000,
          event.segs.map((s) => s?.utf8 ?? '').join(''),
          event.segs,
        )
      }
    } else if (raw.startsWith('<') && !/<!DOCTYPE/i.test(raw)) {
      const doc = new DOMParser().parseFromString(raw, 'text/xml')
      for (const node of doc.querySelectorAll('transcript > text[start], timedtext > body > p[t]')) {
        const ms = node.hasAttribute('t')
        const start = Number(node.getAttribute(ms ? 't' : 'start')) / (ms ? 1000 : 1)
        const duration = Number(node.getAttribute(ms ? 'd' : 'dur')) / (ms ? 1000 : 1)
        const value = node.textContent ?? ''
        add(
          start,
          duration,
          ms
            ? value
            : value
                .replace(/&#39;|&apos;/g, "'")
                .replace(/&quot;/g, '"')
                .replace(/&amp;/g, '&'),
          ms
            ? Array.from(node.querySelectorAll('s'), (s) => ({
                utf8: s.textContent ?? '',
                tOffsetMs: Number(s.getAttribute('t')),
              }))
            : undefined,
        )
      }
    }
    return cues
  } catch {
    return []
  }
}

function normalize(cues: Cue[], auto: boolean) {
  const sorted = cues
    .filter(
      (c) =>
        Number.isFinite(c?.start) &&
        c.start >= 0 &&
        Number.isFinite(c.end) &&
        c.end > c.start &&
        typeof c.text === 'string' &&
        c.text.trim(),
    )
    .sort((a, b) => a.start - b.start)
  const rows: Cue[] = []
  for (const cue of sorted) {
    const previous = rows.at(-1)
    if (previous && previous.start === cue.start && previous.text === cue.text) continue
    // ASR timestamps include a display window that often extends through the
    // next utterance. Keep separate sentence starts for accurate seeking.
    if (auto && previous && previous.start < cue.start && previous.end > cue.start) previous.end = cue.start
    rows.push({ ...cue })
  }
  return rows
}

export function rankTracks(tracks: Track[], id: string) {
  return tracks
    .flatMap((track) => {
      let url: URL | undefined
      if (track.baseUrl) {
        try {
          url = new URL(track.baseUrl, 'https://www.youtube.com')
        } catch {
          return []
        }
        const video = url.searchParams.get('v')
        if (
          !/^https:\/\/(?:(?:www|m)\.)?youtube\.com$/.test(url.origin) ||
          url.username ||
          url.password ||
          url.pathname !== '/api/timedtext' ||
          (video != null && video !== id) ||
          url.searchParams.getAll('v').length > 1 ||
          url.searchParams.getAll('lang').length > 1 ||
          url.searchParams.has('tlang')
        )
          return []
      }
      const code = (url?.searchParams.get('lang') || track.languageCode || '')
        .toLowerCase()
        .replaceAll('_', '-')
      const base = code.split('-')[0]
      if (!base) return []
      const lang = /^ja$|^jp$|^jpn$/.test(base) ? 'ja' : /^(?:zh|cmn|yue)$/.test(base) ? 'zh' : code
      const auto =
        track.kind === 'asr' ||
        /^a\.|\.asr\b/.test(track.vssId ?? '') ||
        url?.searchParams.get('kind') === 'asr'
      const rank =
        (auto ? 0 : 4) +
        (/^zh-(?:hans|cn|sg)/.test(code) || lang === 'en' ? 2 : 0) +
        (track.body || track.cues ? 1 : 0)
      return [{ ...track, url: url?.href, lang, auto, rank }]
    })
    .sort((a, b) => b.rank - a.rank)
}

// Try the untouched URL first. A 200 response can contain HTML, an empty
// JSON window or an empty XML document. Only parsed cues count as success.
function formats(url: string) {
  const address = new URL(url)
  const variants = new Set([url])
  for (const fmt of ['json3', 'srv3']) {
    address.searchParams.set('fmt', fmt)
    variants.add(address.href)
  }
  return variants
}

export async function readTracks(
  tracks: ReturnType<typeof rankTracks>,
  get?: (url: string) => Promise<string>,
): Promise<Captions> {
  async function first(group: 'ja' | 'zh' | 'other') {
    const seen = new Set<string>()
    for (const track of tracks) {
      if ((track.lang === 'ja' || track.lang === 'zh' ? track.lang : 'other') !== group) continue
      let raw = track.cues ?? parseTimedText(track.body ?? '')
      if (!raw.length && get && track.url && !seen.has(track.url) && seen.size < 3) {
        seen.add(track.url)
        for (const address of formats(track.url)) {
          raw = parseTimedText(await get(address))
          if (raw.length) break
        }
      }
      const cues = normalize(raw, track.auto)
      if (cues.length) return { cues, lang: track.lang, auto: track.auto }
    }
  }
  const [ja, zh] = await Promise.all([first('ja'), first('zh')])
  const fallback = ja || zh ? undefined : await first('other')
  const primary = ja ?? zh ?? fallback
  return {
    ja: ja?.cues ?? [],
    zh: zh?.cues ?? [],
    fallback: fallback?.cues,
    language: primary?.lang,
    auto: primary?.auto,
  }
}
