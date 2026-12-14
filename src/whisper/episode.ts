import { videoKey } from '../bilibili'

const limit = 38 * 1024 * 1024
const fallback = '可选择「边播边转」。'
const unavailable = '当前页面没有可用的整集音轨。' + fallback
const changed = '视频已切换，请在当前剧集重新转写。'
const denied = '本集仅可试看、播放受限或受保护，请在 B 站确认完整播放权限。'

type Audio = {
  base_url?: string
  baseUrl?: string
  codecs?: string
  mime_type?: string
  mimeType?: string
  bandwidth?: number
  size?: number
  is_drm?: boolean
}
type PlayInfo = {
  code?: number
  result?: {
    play_video_type?: string
    play_check?: { play_detail?: string }
    plugins?: { config?: { is_block?: boolean } }[]
    arc?: { cid?: number }
    supplement?: {
      ogv_episode_info?: { episode_id?: number }
      ogv_season_info?: { season_id?: number }
    }
    is_preview?: boolean
    is_drm?: boolean
    video_info?: { is_preview?: boolean; is_drm?: boolean; dash?: { audio?: Audio[] } }
  }
}
type Player = { getVideoInfo?: () => { cid?: number; epid?: number; ep_id?: number } }

// MAIN only reads what the player already negotiated. Do not query a different
// play URL, or fall back to old hydration data after a denial or episode switch.
function playerAudio() {
  const site = window as Window & {
    __playinfo__?: PlayInfo
    __PLAYURL_HYDRATE_DATA__?: PlayInfo
    player?: Player
    playerRaw?: Player
  }
  const info = site.__playinfo__ ?? site.__PLAYURL_HYDRATE_DATA__
  const play = info?.result
  const video = play?.video_info
  if (!info) return
  if (
    info.code !== 0 ||
    play?.play_video_type !== 'whole' ||
    play.play_check?.play_detail !== 'PLAY_WHOLE' ||
    play.is_preview ||
    play.is_drm ||
    video?.is_drm ||
    video?.is_preview ||
    play.plugins?.some((plugin) => plugin.config?.is_block)
  )
    return { denied: true } as const

  const current = site.player?.getVideoInfo?.() ?? site.playerRaw?.getVideoInfo?.()
  return {
    denied: false,
    href: location.href,
    canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href,
    episode: play.supplement?.ogv_episode_info?.episode_id,
    season: play.supplement?.ogv_season_info?.season_id,
    cid: play.arc?.cid,
    currentCid: current?.cid,
    currentEp: current?.epid ?? current?.ep_id,
    tracks: video?.dash?.audio?.map((track) => ({
      url: track.base_url ?? track.baseUrl,
      mime: track.mime_type ?? track.mimeType,
      codec: track.codecs,
      bandwidth: track.bandwidth,
      size: track.size,
      drm: track.is_drm,
    })),
  } as const
}

type Target = { tabId: number; documentIds?: string[] }
async function inspect(target: Target, key: string) {
  const [frame] = await browser.scripting
    .executeScript({ target, world: 'MAIN', func: playerAudio })
    .catch(() => {
      throw new Error(changed)
    })
  const data = frame?.result
  if (!data) throw new Error(unavailable)
  if (data.denied) throw new Error(denied)
  const page = videoKey(data.href)
  const canonical = data.canonical && videoKey(data.canonical)
  if (
    !page ||
    (page !== key && page !== 'ss' + data.season) ||
    (canonical?.startsWith('ep') && canonical !== key) ||
    'ep' + data.episode !== key ||
    !Number.isSafeInteger(data.cid) ||
    !data.cid ||
    data.cid < 0 ||
    (data.currentCid && Number(data.currentCid) !== data.cid) ||
    (data.currentEp && 'ep' + data.currentEp !== key)
  )
    throw new Error(changed)
  const tracks = data.tracks?.filter((track) => {
    if (track.drm || track.mime !== 'audio/mp4' || !/^mp4a\.40\./i.test(track.codec ?? '')) return false
    try {
      const url = new URL(track.url ?? '')
      return (
        url.protocol === 'https:' &&
        !url.port &&
        !url.username &&
        !url.password &&
        /(^|\.)bilivideo\.(com|cn)$/i.test(url.hostname) &&
        /\.m4s$/i.test(url.pathname)
      )
    } catch {
      return false
    }
  })
  const track = tracks?.sort((a, b) => (a.bandwidth || Infinity) - (b.bandwidth || Infinity))[0]
  if (!track?.url) throw new Error(unavailable)
  if (Number(track.size) > limit) throw new Error('整集音轨超过 38 MiB。' + fallback)
  return { documentId: frame.documentId, cid: data.cid, url: track.url, size: Number(track.size) || 0 }
}

type Block = { error?: 'network' | 'large' | 'timeout'; data?: string; done?: boolean }
type Transfer = { stop: () => void; next: () => Promise<Block> }
type AudioWorld = Window & { __nekoYomiAudio?: Map<string, Transfer> }

// Run the request in the isolated world with normal page CORS and referrer.
// The stream and its abort handle only live in this document. Small IPC
// blocks avoid sending one huge JSON result across Chrome's scripting API.
async function transfer(id: string, first?: { url: string; size: number; limit: number }): Promise<Block> {
  const site = window as AudioWorld
  const jobs = (site.__nekoYomiAudio ??= new Map())
  if (!first) return jobs.get(id)?.next() ?? { error: 'timeout' }
  const controller = new AbortController()
  const timer = setTimeout(stop, 90_000)
  function stop() {
    clearTimeout(timer)
    jobs.delete(id)
    controller.abort()
  }
  let count = 0
  let reader: ReadableStreamDefaultReader<Uint8Array>
  let tail = ''
  async function next(): Promise<Block> {
    try {
      let text = tail
      let done = false
      while (text.length < 1536 * 1024) {
        const part = await reader.read()
        if (part.done) {
          done = true
          break
        }
        count += part.value.length
        if (count > first!.limit) {
          stop()
          return { error: 'large' }
        }
        for (let i = 0; i < part.value.length; i += 16384)
          text += String.fromCharCode(...part.value.subarray(i, i + 16384))
      }
      // Concatenated base64 may only have padding on the last block.
      const end = done ? text.length : text.length - (text.length % 3)
      tail = text.slice(end)
      if (done) {
        stop()
        if (!count || (first!.size && first!.size !== count)) return { error: 'network' }
      }
      return { data: btoa(text.slice(0, end)), done }
    } catch {
      const timeout = controller.signal.aborted
      stop()
      return { error: timeout ? 'timeout' : 'network' }
    }
  }
  jobs.set(id, { stop, next })
  try {
    const response = await fetch(first.url, {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    })
    if (response.status !== 200 || !response.body) {
      stop()
      return { error: 'network' }
    }
    if (Number(response.headers.get('content-length')) > first.limit) {
      stop()
      return { error: 'large' }
    }
    reader = response.body.getReader()
    return next()
  } catch {
    const timeout = controller.signal.aborted
    stop()
    return { error: timeout ? 'timeout' : 'network' }
  }
}

export async function episodeAudio(tabId: number, key: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  // Ordinary uploads do not reliably identify the active part in __playinfo__.
  if (!/^ep[1-9]\d*$/.test(key)) throw new Error(unavailable)
  const { documentId, cid, url, size } = await inspect({ tabId }, key)
  signal.throwIfAborted()
  const target = documentId ? { tabId, documentIds: [documentId] } : { tabId }
  const id = crypto.randomUUID()
  function cancel() {
    void browser.scripting
      .executeScript({
        target,
        world: 'ISOLATED',
        func: (token: string) => (window as AudioWorld).__nekoYomiAudio?.get(token)?.stop(),
        args: [id],
      })
      .catch(() => {})
  }
  const blocks: string[] = []
  signal.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      const [frame] = await browser.scripting
        .executeScript({
          target,
          world: 'ISOLATED',
          func: transfer,
          args: blocks.length ? [id] : [id, { url, size, limit }],
        })
        .catch(() => {
          throw new Error(changed)
        })
      signal.throwIfAborted()
      const part = frame?.result
      if (part?.error === 'large') throw new Error('整集音轨超过 38 MiB。' + fallback)
      if (part?.error === 'timeout') throw new Error('读取整集音轨超时，请稍后重试。' + fallback)
      if (!part || part.data == null) throw new Error('未能完整读取本集音轨，请刷新视频页重试。' + fallback)
      blocks.push(part.data)
      if (part.done) break
    }
    if ((await inspect(target, key)).cid !== cid) throw new Error(changed)
    signal.throwIfAborted()
    return blocks.join('')
  } catch (error) {
    signal.throwIfAborted()
    cancel()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
