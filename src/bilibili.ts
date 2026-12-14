import { loginRequired, type Captions } from './bili/captions'
import { getCaptions, type EpisodeRef, type VideoIds } from './bili/catalog'
import { parseSubtitleView } from './bili/subtitle-view'
import {
  fetchPageData,
  operatePlayer,
  readPage,
  type Action,
  type Episode,
  type Playback,
  type Upload,
} from './bili/page'

export type { Cue } from './bili/captions'
export type { Playback }
export type BiliVideo = Captions & {
  id: string
  title: string
  url: string
  episode?: EpisodeRef
  community?: { folder: string; file: string; offset: number }
}

const web = 'https://www.bilibili.com'
const api = 'https://api.bilibili.com'
const stale = '页面已切换，请重新读取当前视频。'
const unavailable = '无法读取 B 站视频信息，请刷新页面后重试。'

function positive(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : undefined
}

function identify(href: string) {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return
  }
  if (url.protocol !== 'https:' || !/^(?:www\.|m\.)?bilibili\.com$/i.test(url.hostname)) return
  const path = url.pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2,4})?(?=\/(video|bangumi)\/)/i, '')
  const vid = path.match(/^\/video\/(BV[a-z0-9]{10}|av[1-9]\d*)\/?$/i)?.[1]
  if (vid) {
    const video = (/^bv/i.test(vid) ? 'BV' : 'av') + vid.slice(2)
    const part = positive(url.searchParams.get('p')) ?? 1
    return {
      id: video + ':' + part,
      url: web + '/video/' + video + (part > 1 ? '?p=' + part : ''),
      video,
      part,
    }
  }
  const match = path.match(/^\/bangumi\/play\/(ep|ss)([1-9]\d*)\/?$/i)
  if (!match || !positive(match[2])) return
  const isSeason = match[1].toLowerCase() === 'ss'
  const ep = isSeason ? positive(url.searchParams.get('ep_id')) : Number(match[2])
  const ss = isSeason ? Number(match[2]) : undefined
  const id = ep ? 'ep' + ep : 'ss' + ss
  return { id, url: web + '/bangumi/play/' + id, ep, ss }
}

export function videoKey(url: string): string | undefined {
  return identify(url)?.id
}

type Source = NonNullable<ReturnType<typeof identify>>
type Page = ReturnType<typeof readPage>
type GetJson = (url: string) => Promise<unknown>
type Season = {
  media_id?: number
  type?: number
  season_id?: number
  title?: string
  episodes?: Episode[]
  section?: { episodes?: Episode[] }[]
}

function pageTitle(page: Page) {
  return page.title
    .replace(/\s*[-_](?:番剧|国创|电影|电视剧|纪录片)-.*$/i, '')
    .replace(/\s*[_-]\s*(哔哩哔哩|bilibili).*$/i, '')
    .trim()
}

function uploadPart(video: Upload | undefined, id: string, page: number): VideoIds | undefined {
  if (!video || !positive(video.aid)) return
  if (id.startsWith('BV') ? video.bvid !== id : Number(video.aid) !== Number(id.slice(2))) return
  const pages = video.pages ?? []
  const part = pages.some((p) => positive(p.page))
    ? pages.find((p) => Number(p.page) === page)
    : pages[page - 1]
  const cid = positive(part?.cid ?? (!pages.length && page === 1 ? video.cid : undefined))
  if (!cid) return
  const title =
    pages.length > 1 && part?.part && video.title
      ? video.title + ' · P' + page + ' ' + part.part
      : video.title
  return { aid: Number(video.aid), cid, title }
}

async function resolveIds(source: Source, page: Page, get: GetJson): Promise<VideoIds> {
  if (source.video) {
    const cached = uploadPart(page.upload, source.video, source.part)
    if (cached) return cached
    const query = source.video.startsWith('BV') ? 'bvid=' + source.video : 'aid=' + source.video.slice(2)
    const json = (await get(api + '/x/web-interface/view?' + query)) as
      { code?: number; data?: Upload } | undefined
    if (json?.code === -101) throw new Error(loginRequired)
    if (json?.code || !json?.data) throw new Error(unavailable)
    const video = uploadPart(json.data, source.video, source.part)
    if (!video) throw new Error('未找到第 ' + source.part + ' 分 P，请核对当前视频。')
    return video
  }

  const ep = source.ep
  // The initial page state may still identify the preceding episode after
  // switching in the player. Use the season catalog as the authority.
  const initial = page.ep
  const matches = ep && initial && positive(initial.id) === ep
  if (matches && page.areaBlocked) throw new Error('当前地区无法观看本集，请选择可播放的剧集。')
  if (!ep && !positive(page.currentCid)) throw new Error('请在 B 站选择要学习的单集后重试。')
  const query = ep ? 'ep_id=' + ep : 'season_id=' + source.ss
  const json = (await get(api + '/pgc/view/web/season?' + query)) as
    { code?: number; result?: Season } | undefined
  if (json?.code === -101) throw new Error(loginRequired)
  if (json?.code === -10403) throw new Error('当前账号无法播放本集，请在 B 站确认观看权限。')
  const season = json?.result
  if (json?.code || !season) {
    // A failed catalog request can use an exact, already loaded SSR match.
    // Never override an explicit denial or substitute another episode.
    if ((!json?.code || json.code >= 500) && matches && positive(initial.aid) && positive(initial.cid)) {
      const title = page.episodeTitle
        ? [pageTitle(page), page.episodeTitle].filter(Boolean).join(' · ')
        : undefined
      return {
        aid: Number(initial.aid),
        cid: Number(initial.cid),
        ep,
        ss: positive(page.seasonId),
        seasonType: positive(page.seasonType),
        title,
      }
    }
    throw new Error('无法读取番剧信息，请确认本集可播放。')
  }
  if (source.ss && season.season_id && Number(season.season_id) !== source.ss)
    throw new Error('番剧信息与当前季度不匹配，请重新选择剧集。')
  const episodes = [...(season.episodes ?? []), ...(season.section ?? []).flatMap((s) => s.episodes ?? [])]
  const selected = ep
    ? episodes.find((e) => positive(e.id ?? e.ep_id) === ep)
    : episodes.find((e) => positive(e.cid) === positive(page.currentCid))
  if (selected?.rights?.area_limit === 1) throw new Error('当前地区无法观看本集，请选择可播放的剧集。')
  if (
    !selected ||
    !positive(selected.aid) ||
    !positive(selected.cid) ||
    !positive(selected.id ?? selected.ep_id)
  )
    throw new Error('未找到当前剧集，请切换到单集播放页。')
  // Never assign a TV episode number to a trailer, special, compilation or
  // a fractional episode. Only the main episodes array supplies that order.
  const mediaId = positive(season.media_id)
  const number = /^\d+$/.test(String(selected.title)) ? positive(selected.title) : undefined
  const regular = season.type === 1 && !selected.section_type && season.episodes?.includes(selected)
  const duration = positive(selected.duration)
  return {
    episode:
      regular && mediaId && number
        ? { mediaId, number, duration: duration ? duration / 1000 : undefined }
        : undefined,
    aid: Number(selected.aid),
    cid: Number(selected.cid),
    ep: positive(selected.id ?? selected.ep_id),
    ss: positive(season.season_id),
    seasonType: positive(season.type) ?? positive(page.seasonType),
    title:
      season.title &&
      [season.title, selected.show_title || [selected.title, selected.long_title].filter(Boolean).join(' ')]
        .filter(Boolean)
        .join(' · '),
  }
}

class ChangedPage extends Error {}

// A season link can stay unchanged as playback advances. The canonical link
// and OGV page metadata identify the actual episode on current Bilibili pages.
// Older player versions sometimes expose only the playing CID.
const byCid = new Map<string, VideoIds>()
async function inspectTab(tabId: number) {
  const [frame] = await browser.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: readPage })
  const page = frame?.result
  const source = page && identify(page.href)
  if (!page || !source) throw new Error('请打开 B 站视频或番剧播放页。')

  // Pin requests to a single document. A same-document episode change also
  // invalidates the job, even if a previous network response arrives later.
  const target = frame.documentId ? { tabId, documentIds: [frame.documentId] } : { tabId }
  const get = async (endpoint: string) => {
    const [response] = await browser.scripting
      .executeScript({
        target,
        world: 'MAIN',
        func: fetchPageData,
        args: [endpoint],
      })
      .catch(() => {
        throw new ChangedPage(stale)
      })
    if (!response?.result || videoKey(response.result.href) !== source.id) throw new ChangedPage(stale)
    if (response.result.protobuf) {
      const data = parseSubtitleView(Uint8Array.from(response.result.protobuf))
      return data ? { code: 0, data } : undefined
    }
    return response.result.body
  }
  if (source.ss && !source.ep) {
    const cid = positive(page.currentCid)
    const canonical = page.canonical && identify(page.canonical)
    const initial = positive(page.seasonId) === source.ss ? positive(page.ep?.id) : undefined
    let ep = positive(page.currentEp)
    if (!ep && (!cid || cid === positive(page.ep?.cid))) ep = (canonical && canonical.ep) || initial
    let ids: VideoIds | undefined
    if (!ep && cid) {
      const key = source.id + ':' + cid
      ids = byCid.get(key) ?? (await resolveIds(source, page, get))
      if (ids.ep) byCid.set(key, ids)
      ep = ids.ep
    }
    if (ep) {
      const url = web + '/bangumi/play/ep' + ep
      return { source: { ...source, id: 'ep' + ep, url, ep }, page, get, ids }
    }
  }
  return { source, page, get }
}

export async function activeVideoKey(tabId: number, url: string): Promise<string | undefined> {
  const source = identify(url)
  if (!source?.ss || source.ep) return source?.id
  return (await inspectTab(tabId)).source.id
}

export async function extractVideo(tabId: number): Promise<BiliVideo> {
  const { source, page, get, ids: knownIds } = await inspectTab(tabId)
  const { id, url } = source
  const result: BiliVideo = { id, url, ja: [], zh: [], title: pageTitle(page) || id }
  try {
    const ids = knownIds ?? (await resolveIds(source, page, get))
    if (ids.title) result.title = ids.title
    const captions = await getCaptions(ids, get)
    if (ids.episode && !page.preview) result.episode = ids.episode
    if (ids.ep && ids.ep === positive(page.ep?.id) && page.preview && !captions.language)
      captions.error = '当前仅可试看，请先在 B 站确认账号的完整观看权限后重新读取字幕。'
    Object.assign(result, captions)
  } catch (error) {
    if (error instanceof ChangedPage) throw error
    result.error = error instanceof Error ? error.message : unavailable
  }
  if (source.ss && (await activeVideoKey(tabId, page.href)) !== id) throw new ChangedPage(stale)
  return result
}

export async function controlVideo(tabId: number, action: Action, seconds = 0): Promise<Playback> {
  if (!Number.isFinite(seconds)) throw new Error('时间无效。')
  const [frame] = await browser.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: operatePlayer,
    args: [action, Math.max(0, seconds)],
  })
  if (!frame?.result) throw new Error('未能操作 B 站播放器，请在视频页开始播放后重试。')
  return frame.result
}
