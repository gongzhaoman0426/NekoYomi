export type Cue = {
  start: number
  end: number
  text: string
  anchors?: { offset: number; time: number }[]
}
export type Captions = {
  ja: Cue[]
  zh: Cue[]
  fallback?: Cue[]
  language?: string
  auto?: boolean
  error?: string
}

export type Track = {
  lan?: string
  lan_doc?: string
  ai_status?: number
  ai_type?: number
  subtitle_url?: string
}

export interface PlayerData {
  aid?: number
  cid?: number
  need_login_subtitle?: boolean
  subtitle?: { subtitles?: Track[] }
}

function normalize(track: Track) {
  const raw = track.lan?.trim() ?? ''
  const name = track.lan_doc?.trim() ?? ''
  const code = raw
    .toLowerCase()
    .replace(/^ai[-_]/, '')
    .replaceAll('_', '-')
  const base = code.split('-')[0]
  const unknown = !base || base === 'und' || base === 'unknown'
  let lang = code || 'und'
  if (/^(ja|jp|jpn|japanese)$/.test(base) || (unknown && /日[文语語]|日本語|japanese/i.test(name)))
    lang = 'ja'
  if (/^(zh|cn|chs|cht|cmn|chi|zho)$/.test(base) || (unknown && /中文|汉语|普通话|chinese/i.test(name)))
    lang = 'zh'
  const auto =
    (track.ai_status ?? 0) > 0 ||
    (track.ai_type ?? 0) > 0 ||
    /^ai[-_]/i.test(raw) ||
    /\bAI\b|自动|自動|生成|auto.generated/i.test(name)
  const translated = /翻[译譯]|translat/i.test(name)
  const simplified = /hans|chs|zh-cn|简体|簡體/.test(code + name)
  const rank = (auto ? 0 : 4) + (translated ? 0 : 2) + (simplified ? 1 : 0)
  return { lang, auto, rank, url: track.subtitle_url }
}

function cuesFrom(body: unknown): Cue[] {
  if (!Array.isArray(body)) return []
  const seen = new Set<string>()
  const cues: Cue[] = []
  for (const row of body) {
    if (typeof row?.content !== 'string' || row.from == null) continue
    const text = row.content
      .replace(/[^\S\r\n]+/g, ' ')
      .replace(/ *[\r\n]+ */g, '\n')
      .trim()
    const start = Number(row.from)
    const end = Number(row.to)
    const key = start + '\0' + text
    if (!text || !Number.isFinite(start) || start < 0 || seen.has(key)) continue
    seen.add(key)
    cues.push({ start, end: Number.isFinite(end) && end > start ? end : start + 2, text })
  }
  return cues.sort((a, b) => a.start - b.start)
}

export const loginRequired = '请在 B 站登录后重新读取本集字幕。'
export const noTracks = '本次没有可读取的独立字幕轨。可以导入日语字幕文件。'

export async function readCaptions(
  data: PlayerData,
  getJson: (url: string) => Promise<unknown>,
): Promise<Captions> {
  const tracks = (data.subtitle?.subtitles ?? []).map(normalize).sort((a, b) => b.rank - a.rank)
  const tried = new Set<string>()

  async function download(group: 'ja' | 'zh' | 'other') {
    for (const track of tracks) {
      const lang = track.lang === 'ja' || track.lang === 'zh' ? track.lang : 'other'
      if (lang !== group || !track.url) continue
      let url: URL
      try {
        url = new URL(track.url, 'https://www.bilibili.com')
      } catch {
        continue
      }
      if (
        url.protocol !== 'https:' ||
        !/(^|\.)(hdslb\.com|bilibili\.com|bilivideo\.(com|cn))$/i.test(url.hostname)
      )
        continue
      if (tried.has(url.href)) continue
      tried.add(url.href)
      const document = (await getJson(url.href)) as { body?: unknown } | undefined
      const cues = cuesFrom(document?.body)
      if (cues.length) return { cues, lang: track.lang, auto: track.auto }
    }
  }

  const ja = await download('ja')
  const zh = await download('zh')
  const fallback = ja || zh ? undefined : await download('other')
  const primary = ja ?? zh ?? fallback
  if (!primary) {
    const error = data.need_login_subtitle
      ? loginRequired
      : tracks.length
        ? '未能下载字幕内容，请稍后重试。'
        : noTracks
    return { ja: [], zh: [], error }
  }
  return {
    ja: ja?.cues ?? [],
    zh: zh?.cues ?? [],
    fallback: fallback?.cues,
    language: primary.lang,
    auto: primary.auto,
  }
}
