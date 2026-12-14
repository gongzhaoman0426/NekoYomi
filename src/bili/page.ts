// Chrome serializes each MAIN function without its module scope. Keep runtime
// dependencies inside the function or pass them explicitly as arguments.
export interface Upload {
  aid?: number
  bvid?: string
  cid?: number
  title?: string
  pages?: { page?: number; cid?: number; part?: string }[]
}

export interface Episode {
  id?: number
  ep_id?: number
  aid?: number
  cid?: number
  title?: string
  show_title?: string
  duration?: number
  section_type?: number
  rights?: { area_limit?: number }
  long_title?: string
}

interface Player {
  getCurrentTime?(): number
  getDuration?(): number
  getState?(): string
  isPaused?(): boolean
  getVideoInfo?(): { cid?: number; epid?: number; ep_id?: number }
  seek?(time: number): void
  play?(): void | Promise<void>
  pause?(): void | Promise<void>
}

type BiliPage = Window & {
  player?: Player
  playerRaw?: Player
  __INITIAL_STATE__?: {
    videoData?: Upload
    epInfo?: Episode
    mediaInfo?: { season_id?: number; title?: string }
  }
  __playinfo__?: {
    result?: {
      arc?: { aid?: number; cid?: number }
      plugins?: { name?: string; config?: { is_block?: boolean } }[]
      play_check?: { play_detail?: string }
      play_video_type?: string
      supplement?: {
        ogv_episode_info?: { episode_id?: number; index_title?: string; long_title?: string }
        ogv_season_info?: { season_id?: number; season_type?: number }
      }
    }
  }
}

export function readPage() {
  const site = window as BiliPage
  const state = site.__INITIAL_STATE__
  const video = state?.videoData
  const play = site.__playinfo__?.result
  const episode = play?.supplement?.ogv_episode_info
  const ep = episode ? { ...play?.arc, id: episode.episode_id } : state?.epInfo
  // Only transfer the metadata needed to identify this part or episode.
  let current
  try {
    current = site.player?.getVideoInfo?.() ?? site.playerRaw?.getVideoInfo?.()
  } catch {
    /* The player is still loading. */
  }
  return {
    href: location.href,
    title: document.title,
    upload: video && {
      aid: video.aid,
      bvid: video.bvid,
      cid: video.cid,
      title: video.title,
      pages: video.pages?.map(({ page, cid, part }) => ({ page, cid, part })),
    },
    ep: ep && { id: ep.id ?? ep.ep_id, aid: ep.aid, cid: ep.cid },
    episodeTitle: [episode?.index_title, episode?.long_title].filter(Boolean).join(' '),
    seasonId: play?.supplement?.ogv_season_info?.season_id ?? state?.mediaInfo?.season_id,
    seasonType: play?.supplement?.ogv_season_info?.season_type,
    areaBlocked: play?.plugins?.some((p) => p.name === 'AreaLimitPanel' && p.config?.is_block === true),
    preview: play?.play_check?.play_detail === 'PLAY_PREVIEW' || play?.play_video_type === 'preview',
    canonical: document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href,
    currentCid: current?.cid,
    currentEp: current?.epid ?? current?.ep_id,
  }
}

export async function fetchPageData(url: string) {
  // Use the site's own browser session for API requests. Subtitle CDNs use
  // signed URLs and should never receive the user's credentials.
  try {
    const response = await fetch(url, {
      credentials: new URL(url).origin === 'https://api.bilibili.com' ? 'include' : 'omit',
      signal: AbortSignal.timeout(12_000),
    })
    // The dedicated player endpoint sends either a JSON envelope or a
    // Protobuf catalog. Chrome scripting results must be JSON-serializable.
    if (response.ok && new URL(url).pathname === '/x/v2/subtitle/web/view') {
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length > 1024 * 1024) return { href: location.href, body: undefined }
      const text = new TextDecoder().decode(bytes).trimStart()
      if (!text.startsWith('{')) return { href: location.href, body: undefined, protobuf: Array.from(bytes) }
      return { href: location.href, body: JSON.parse(text) as unknown }
    }
    const body: unknown = response.ok ? await response.json() : undefined
    return { href: location.href, body }
  } catch {
    return { href: location.href, body: undefined }
  }
}

export type Playback = { time: number; duration: number; playing: boolean; rate?: number; ended?: boolean }
export type Action = 'state' | 'seek' | 'play' | 'pause' | 'toggle'

export async function operatePlayer(action: Action, seconds: number): Promise<Playback | null> {
  const site = window as BiliPage
  const root =
    document.querySelector('.bpx-player-video-wrap, #bilibili-player, .bpx-player-container, #bofqi') ??
    document
  const area = root.querySelector('.bpx-player-video-wrap') ?? root
  const custom = area.querySelector<HTMLVideoElement>('bwp-video')
  const video =
    custom?.shadowRoot?.querySelector('video') ??
    custom?.querySelector('video') ??
    (typeof custom?.paused === 'boolean' ? custom : area.querySelector('video'))
  const api = (method: keyof Player) =>
    [site.player, site.playerRaw].find((p) => typeof p?.[method] === 'function')

  function paused() {
    if (typeof video?.paused === 'boolean') return video.paused || video.ended === true
    const value = api('isPaused')?.isPaused?.()
    if (typeof value === 'boolean') return value
    switch (api('getState')?.getState?.()?.toLowerCase()) {
      case 'playing':
      case 'buffering':
        return false
      case 'paused':
      case 'ended':
      case 'complete':
      case 'idle':
        return true
    }
  }

  try {
    if (action === 'toggle') {
      const stopped = paused()
      if (stopped == null) return null
      action = stopped ? 'play' : 'pause'
    }
    if (action === 'play' || action === 'pause') {
      const fallback = api(action)
      if (video?.[action]) {
        try {
          await video[action]()
        } catch {
          if (!fallback) return null
          await fallback[action]!()
        }
      } else if (fallback) await fallback[action]!()
      else return null
    }
    if (action === 'seek') {
      const player = api('seek')
      if (player) player.seek!(seconds)
      else if (video) video.currentTime = seconds
      else return null
    }
    const time =
      video && Number.isFinite(video.currentTime)
        ? video.currentTime
        : api('getCurrentTime')?.getCurrentTime?.()
    const duration =
      video && Number.isFinite(video.duration) ? video.duration : api('getDuration')?.getDuration?.()
    const stopped = paused()
    if (time == null || !Number.isFinite(time) || stopped == null) return null
    return {
      time,
      duration: duration && Number.isFinite(duration) ? duration : 0,
      playing: !stopped,
      ...(video && Number.isFinite(video.playbackRate) && { rate: video.playbackRate }),
      ...(typeof video?.ended === 'boolean' && { ended: video.ended }),
    }
  } catch {
    return null
  }
}
