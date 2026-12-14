import { parseCaptions } from '../lesson'
import type { Cue } from './captions'
import type { EpisodeRef } from './catalog'
import { folderSeason, rankSubtitles } from './subtitle-files'

const repository = 'https://api.github.com/repos/Ajatt-Tools/kitsunekko-mirror/git'
const maxBytes = 1024 * 1024
const failed = '暂时无法读取 AJATT 日语字幕，请检查网络后重新读取。'
class RateLimitError extends Error {}
const sessionKey = 'nekoyomi:ajatt:verified'

type Series = Record<number, { anilist: number }>
type Folders = Record<number, string>
type Directory = { folder: string; anilist: number; files: Map<string, string>; expires: number }
type Tree = {
  truncated?: boolean
  tree?: { type: string; mode?: string; path: string; sha: string; size?: number }[]
}
type BlobData = { encoding: string; content: string }

// The indexes are packaged in the extension. No search query, Bilibili URL,
// account, cookie or page content is sent to the subtitle provider.
let indexes: [Series, Folders] | undefined
let recent: Directory | undefined
type SessionDirectory = Omit<Directory, 'files'> & { files: [string, string][] }

// Keep only the last verified season. An episode switch can be noticed by
// either the panel or the embedded reader, in separate JavaScript contexts.
async function cachedDirectory(folder: string, anilist: number) {
  if (recent?.folder === folder && recent.anilist === anilist && recent.expires > Date.now())
    return recent.files
  const storage = browser.storage?.session
  if (!storage) return
  const data = await storage.get(sessionKey).catch(() => undefined)
  const saved = data?.[sessionKey] as SessionDirectory | undefined
  if (
    saved?.folder !== folder ||
    saved.anilist !== anilist ||
    !(saved.expires > Date.now()) ||
    !Array.isArray(saved.files) ||
    !saved.files.every(
      (pair) => Array.isArray(pair) && typeof pair[0] === 'string' && /^[a-f\d]{40}$/.test(pair[1]),
    )
  )
    return
  recent = { ...saved, files: new Map(saved.files) }
  return recent.files
}

async function request<T>(url: string, signal: AbortSignal): Promise<T | undefined> {
  const response = await fetch(url, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    signal,
  })
  if (response.status === 404) return
  if (response.status === 403 || response.status === 429) {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
    const time =
      reset > Date.now() && reset < Date.now() + 86400000
        ? new Date(reset).toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })
        : ''
    throw new RateLimitError(
      'AJATT 字幕查询已达到 GitHub 的访问限制，请' + (time ? '在 ' + time + ' 后' : '稍后') + '重试。',
    )
  }
  if (!response.ok) throw new Error(failed)
  return response.json()
}

// Only fetch an object ID from the verified repository. Never follow a URL
// supplied by the catalog. Some older Japanese subtitle files use Shift JIS.
async function readBlob(sha: string, signal: AbortSignal) {
  const blob = await request<BlobData>(repository + '/blobs/' + sha, signal)
  if (blob?.encoding !== 'base64' || typeof blob.content !== 'string' || blob.content.length > 2 * maxBytes)
    return
  try {
    const bytes = Uint8Array.from(atob(blob.content), (c) => c.charCodeAt(0))
    if (bytes.length > maxBytes) return
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return new TextDecoder('shift_jis', { fatal: true }).decode(bytes)
    }
  } catch {
    return
  }
}

async function directory(folder: string, anilist: number, signal: AbortSignal) {
  const cached = await cachedDirectory(folder, anilist)
  if (cached) return cached
  // A non-recursive Git tree avoids the Contents endpoint's 1,000-file cap.
  const path = '/trees/main:subtitles/anime_tv/' + encodeURIComponent(folder)
  const listing = await request<Tree>(repository + path, signal)
  if (!listing) return
  if (listing.truncated || !Array.isArray(listing.tree)) throw new Error(failed)
  const files = new Map<string, string>()
  for (const item of listing.tree) {
    if (
      item?.type === 'blob' &&
      (!item.mode || item.mode === '100644') &&
      typeof item.path === 'string' &&
      typeof item.sha === 'string' &&
      /^[a-f\d]{40}$/.test(item.sha) &&
      (item.size == null || (item.size > 0 && item.size <= maxBytes))
    )
      files.set(item.path, item.sha)
  }
  const metadata = files.get('.kitsuinfo.json')
  if (!metadata) return
  const raw = await readBlob(metadata, signal)
  if (!raw) return
  // A title match is a hint, not a series identity. Cross-check the ID from
  // this exact tree before loading any subtitle, even for a unique title.
  const info = JSON.parse(raw)
  if (info?.entry_type !== 'anime_tv' || info.anilist_id !== anilist) return
  recent = { folder, anilist, files, expires: Date.now() + 60 * 60 * 1000 }
  if (browser.storage?.session && files.size < 4000)
    await browser.storage.session.set({ [sessionKey]: { ...recent, files: [...files] } }).catch(() => {})
  return files
}

function japaneseTrack(raw: string, duration?: number): Cue[] | undefined {
  // parseCaptions also supports untimed article imports, which are unsuitable
  // here. An unlabelled file in a matching folder may be in another language.
  if (!/(?:^Dialogue:|\d\s*-->\s*\d)/im.test(raw) || raw.trimStart().startsWith('{')) return
  const cues = parseCaptions(raw)
  if (cues.length < 2 || cues.length > 6000) return
  const kana = cues.filter((c) => /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c.text))
  if (kana.length < cues.length * 0.3) return
  const end = cues.at(-1)!.end
  if (duration && (end < duration * 0.7 || end > duration + Math.min(60, duration * 0.06))) return
  return cues
}

export async function findCommunity(episode: EpisodeRef, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { mediaId, number, duration } = episode
  if (![mediaId, number].every((n) => Number.isSafeInteger(n) && n > 0)) return
  const deadline = AbortSignal.timeout(16000)
  const active = signal ? AbortSignal.any([deadline, signal]) : deadline
  try {
    indexes ??= await Promise.all([
      fetch(browser.runtime.getURL('/series.json'), { signal: active }).then(
        (r) => r.json() as Promise<Series>,
      ),
      fetch(browser.runtime.getURL('/folders.json'), { signal: active }).then(
        (r) => r.json() as Promise<Folders>,
      ),
    ])
    const folder = indexes[1][mediaId]
    const id = indexes[0][mediaId]?.anilist
    if (!folder || !id || /[/\\]/.test(folder) || /^\.{1,2}$/.test(folder)) return
    const files = await directory(folder, id, active)
    if (!files) return
    const candidates = rankSubtitles([...files.keys()], number, folderSeason(folder))
    // Limit the number of retries on repositories with many releases.
    for (const file of candidates.slice(0, 3)) {
      const raw = await readBlob(files.get(file)!, active)
      active.throwIfAborted()
      const ja = raw && japaneseTrack(raw, duration)
      if (ja) return { ja, community: { folder, file, offset: 0 } }
    }
  } catch (e) {
    signal?.throwIfAborted()
    if (deadline.aborted) throw new Error('连接 AJATT 字幕库超时，请稍后重新读取。')
    if (e instanceof RateLimitError) throw e
    throw new Error(failed)
  }
}
