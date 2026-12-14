import { loginRequired, readCaptions, type Captions, type PlayerData, type Track } from './captions'

export type EpisodeRef = { mediaId: number; number: number; duration?: number }
export type VideoIds = {
  episode?: EpisodeRef
  aid: number
  cid: number
  ep?: number
  ss?: number
  seasonType?: number
  title?: string
}
type Get = (url: string) => Promise<unknown>
const api = 'https://api.bilibili.com'
const failed = '未能读取 B 站字幕列表，请检查网络或刷新后重试。'

function catalogs(ids: VideoIds) {
  // yt-dlp's BiliBiliBangumiIE resolves ep_id first. _get_subtitles sends
  // only aid and cid to the player, never the season ID or episode number.
  const query = new URLSearchParams({ aid: String(ids.aid), cid: String(ids.cid) })
  const paths = ['/x/player/wbi/v2?' + query]
  if (ids.ep) {
    const view = new URLSearchParams({
      oid: String(ids.cid),
      pid: String(ids.aid),
      type: '1',
      context_ext: JSON.stringify({ video_type: 2, season_type: ids.seasonType ?? 1 }),
    })
    paths.push('/x/v2/subtitle/web/view?' + view)
    // Retain the older episode-aware request as a last fallback.
    query.set('ep_id', String(ids.ep))
    if (ids.ss) query.set('season_id', String(ids.ss))
  }
  paths.push('/x/player/v2?' + query)
  return paths
}

function listFrom(data?: PlayerData) {
  const list = data?.subtitle?.subtitles
  if (!Array.isArray(list)) return
  return list.filter(
    (t): t is Track =>
      !!t &&
      typeof t.subtitle_url === 'string' &&
      typeof t.lan === 'string' &&
      !!t.lan.trim() &&
      (t.lan_doc == null || typeof t.lan_doc === 'string'),
  )
}

export async function getCaptions(ids: VideoIds, get: Get): Promise<Captions> {
  const catalogsToTry = catalogs(ids)
  const tracks: Track[] = []
  // The two catalogs often point at the same file. A new signed URL for the
  // same track remains eligible if the earlier download failed.
  const files = new Map<string, Promise<unknown>>()
  function load(url: string) {
    const cached = files.get(url)
    if (cached) return cached
    const request = get(url)
    files.set(url, request)
    return request
  }
  let result: Captions | undefined
  let incomplete = false
  for (const path of catalogsToTry) {
    const json = (await get(api + path)) as
      { code?: number; data?: PlayerData; result?: PlayerData } | undefined
    if (json?.code === -101 || json?.code === -10403) {
      if (result?.language) return result
      throw new Error(json.code === -101 ? loginRequired : '当前账号无法读取本集，请先在 B 站确认观看权限。')
    }
    const data = json?.data ?? json?.result
    if (json?.code || !data) {
      incomplete = true
      continue
    }
    if (
      (data.cid != null && Number(data.cid) !== ids.cid) ||
      (data.aid != null && Number(data.aid) !== ids.aid)
    )
      throw new Error('字幕与当前分集不匹配，请刷新后重试。')
    const list = listFrom(data)
    if (data.need_login_subtitle && !list?.length) {
      if (result?.language) return result
      throw new Error(loginRequired)
    }
    if (!list || (!list.length && data.subtitle?.subtitles?.length)) {
      incomplete = true
      continue
    }
    tracks.push(...list)
    result = await readCaptions(
      { subtitle: { subtitles: tracks }, need_login_subtitle: data.need_login_subtitle },
      load,
    )
    if (data.need_login_subtitle || !ids.ep || (result.ja.length && !result.auto)) return result
    // No more work if both the preferred API and the dedicated catalog
    // succeeded and at least one readable track was found.
    if (path.startsWith('/x/v2/subtitle/') && result.language && !incomplete) return result
  }
  if (result && (result.language || tracks.length || !incomplete)) return result
  throw new Error(failed)
}
