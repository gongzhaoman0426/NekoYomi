// Match a single episode in an already identified series directory. Keep the
// original filename (including any decomposed accent marks) for the actual URL.
type Candidate = { name: string; episode: number; season?: number; score: number }
const extras =
  /(?:^|[^a-z0-9])(?:sp|tvsp|specials?|ncop|nced|op|ed|opening|ending|ova|oad|ona|pv|cm|preview|trailer|lyrics|karaoke|recap|menu|signs|songs)\d*(?![a-z0-9])|予告|特別編|総集編|番外編|映像特典|ノンクレジット|片头|片尾/i
const foreign =
  /(?:^|[^a-z0-9])(?:eng|english|en[-_]?us|chs|cht|zh(?:cn|tw|hans|hant)?|chinese|cn|jpsc|jptc|korean|kor|fra|french|spa|deu|rus|por|ita|thai|arabic|es|pt|fr|ru|th|it|ar|vi|id)(?![a-z0-9])|中文|简体|繁体|双语|雙語|中日|日中|英語字幕/i
// Common romanized Japanese words ("Chi no", "de", "Ko") double as language
// tags. Check them after the episode number or inside an explicit tag.
const ambiguousLanguage = /(?:^|[^a-z0-9])(?:chi|de|ko|en)(?![a-z0-9])/i
const japanese = /(?:^|[^a-z0-9])(?:jp[n]?|ja|japanese)(?![a-z0-9])|日本語|日语/i
const accessibility = /(?:^|[^a-z0-9])(?:sdh|cc|hi)(?![a-z0-9])|聴覚障害/i
const batch = /^\d+(?:v\d+)?\s*(?:[-–—~〜+&]|to)\s*(?:s\d+)?(?:ep?)?\d+(?![a-z0-9])|\d[.]\d+話/i

function seasonsIn(text: string) {
  return [
    ...text.matchAll(
      /(?:^|[^a-z0-9])s(?:eason)?[ ._-]*(\d{1,2})(?=e|[^a-z0-9]|$)|第(\d{1,2})[季期]|\b(\d{1,2})(?:st|nd|rd|th)[ ._-]*season\b/gi,
    ),
  ].map((m) => Number(m[1] ?? m[2] ?? m[3]))
}

export function folderSeason(folder: string) {
  const seasons = new Set(seasonsIn(folder.normalize('NFKC')))
  if (seasons.size === 1) return [...seasons][0]
}

function parse(name: string): Candidate | undefined {
  const file = name.normalize('NFKC')
  const ext = /\.(srt|ass|vtt)$/i.exec(file)?.[1]?.toLowerCase()
  if (!ext || /[/\\\u0000-\u001f]/.test(file) || file.startsWith('.')) return
  const stem = file.slice(0, -4)
  if (extras.test(stem) || foreign.test(stem) || /\bbatch\b/i.test(stem)) return

  // Strong labels take precedence over numbers in titles, broadcast years,
  // checksums and release details. Never guess a relative/absolute episode offset.
  const seasons = seasonsIn(stem)
  if (new Set(seasons).size > 1 || seasons.includes(0)) return
  const pair = stem.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?![a-z0-9])/i)
  const explicit = [
    ...stem.matchAll(
      /(?:s\d{1,2}|^|[^a-z0-9])e(?:p(?:isode)?)?[ ._-]*(\d{1,4})(?:v\d+)?(?![a-z0-9])|第?\s*(\d{1,4})\s*[話话集]/gi,
    ),
  ]
  if (explicit.length > 1) return
  const label = explicit[0]
  const loose =
    stem.match(/(?:^|[-–—]\s*|\[|【)(\d{1,3})(?:v\d+)?(?=$|[^a-z0-9])/i) ??
    stem.match(/[ ._](\d{1,3})(?:v\d+)?(?=$|[._ -](?:ja|jp|jpn|cc|sdh|end)\b|\s*[[（(])/i)
  const number = label?.[1] ?? label?.[2] ?? pair?.[2] ?? loose?.[1]
  const full = label ?? pair ?? loose
  if (!number || !full) return
  const suffix = stem.slice((full.index ?? 0) + full[0].length)
  if (ambiguousLanguage.test(suffix) || stem.match(/\[[^\]]*\]/g)?.some((tag) => ambiguousLanguage.test(tag)))
    return
  if (/^\.\d+(?![a-z0-9])/i.test(suffix) || batch.test(number + suffix)) return
  const season = seasons[0] ?? (pair ? Number(pair[1]) : undefined)
  if (season === 0) return
  const score =
    (ext === 'srt' ? 30 : ext === 'vtt' ? 20 : 10) +
    (japanese.test(stem) ? 15 : 0) +
    (label || pair ? 6 : 0) +
    (season ? 4 : 0) -
    (accessibility.test(stem) ? 22 : 0)
  return { name, season, episode: Number(number), score }
}

export function rankSubtitles(names: string[], episode: number, season?: number): string[] {
  if (
    !Number.isSafeInteger(episode) ||
    episode < 1 ||
    (season != null && (!Number.isSafeInteger(season) || season < 1))
  )
    return []
  const candidates = [...new Set(names)].map(parse).filter((c): c is Candidate => c != null)
  const seasons = new Set(candidates.flatMap((c) => (c.season == null ? [] : [c.season])))
  const required = season ?? (seasons.size > 1 ? 1 : undefined)
  const unambiguous = seasons.size === 0 || (seasons.size === 1 && (season == null || seasons.has(season)))
  return candidates
    .filter(
      (c) =>
        c.episode === episode && (c.season == null ? unambiguous : required == null || c.season === required),
    )
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'ja'))
    .map((c) => c.name)
}
