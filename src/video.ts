import * as bili from './bilibili'
import { findCommunity } from './bili/community'
import type { Action, Playback } from './bili/page'
import { noTracks } from './bili/captions'
import type { Lesson } from './lesson'
import { extractYouTube, youtubeKey } from './youtube'

export const videoKey = (url: string) => youtubeKey(url) ?? bili.videoKey(url)
export const activeVideoKey = async (tabId: number, url: string) =>
  youtubeKey(url) ?? bili.activeVideoKey(tabId, url)

export function platform(id: string) {
  return id.startsWith('yt:') ? 'YouTube' : 'B 站'
}

// Only Bilibili's regular episode catalog can establish the series and
// episode number. Never send a creator's title or a video URL to AJATT.
export async function resolveSubtitles(
  video: bili.BiliVideo,
  cached: Lesson | undefined,
  force: boolean,
  signal: AbortSignal,
  onSearch: () => void,
  find = findCommunity,
): Promise<bili.BiliVideo> {
  if (video.ja.length || !video.episode || !/^ep\d+$/.test(video.id)) return video
  if (cached?.id === video.id && cached.lines.some((l) => l.ja)) {
    if (
      cached.source === 'import' ||
      cached.source === 'official' ||
      cached.source === 'auto' ||
      (cached.source === 'community' && !force)
    ) {
      return { ...video, error: video.error === noTracks ? undefined : video.error }
    }
  }
  signal.throwIfAborted()
  onSearch()
  try {
    const match = await find(video.episode, signal)
    signal.throwIfAborted()
    if (match?.ja.length) {
      return { ...video, ...match, language: 'ja', auto: false, fallback: undefined, error: undefined }
    }
    return {
      ...video,
      error:
        video.error && video.error !== noTracks
          ? video.error
          : '没有可读取的日语轨，AJATT 也未匹配到本集日语字幕。可以手动导入字幕。',
    }
  } catch (e) {
    signal.throwIfAborted()
    return { ...video, error: e instanceof Error ? e.message : '暂时无法查询 AJATT，请稍后重新读取。' }
  }
}

export async function extractVideo(tabId: number, key: string) {
  return key.startsWith('yt:') ? extractYouTube(tabId, key) : bili.extractVideo(tabId)
}

// Runs in the page. Shorts may keep several inactive players in the DOM.
async function operateYouTube(id: string, action: Action, seconds: number): Promise<Playback | null> {
  const url = new URL(location.href)
  const current = url.searchParams.get('v') ?? url.pathname.split('/').filter(Boolean).at(-1)
  if (current !== id) return null
  const root = url.pathname.startsWith('/shorts/')
    ? (document.querySelector('ytd-reel-video-renderer[is-active], ytm-reel-video-renderer[is-active]') ??
      document.getElementById('shorts-player') ??
      document)
    : document
  type Player = Element & {
    getVideoData?: () => { video_id?: string }
    seekTo?: (seconds: number, allowSeekAhead: boolean) => void
  }
  const mounted = root.querySelector<HTMLElement>('[data-nekoyomi-video]')
  const player =
    mounted?.closest<Player>('.html5-video-player') ??
    root.querySelector<Player>('#movie_player, .html5-video-player')
  if (player?.matches('.ad-showing, .ad-interrupting')) return null
  const playingId = player?.getVideoData?.()?.video_id
  if (playingId && playingId !== id) return null
  const scope = mounted ?? player ?? root
  const video =
    scope instanceof HTMLVideoElement
      ? scope
      : (scope.querySelector<HTMLVideoElement>('video.html5-main-video') ?? scope.querySelector('video'))
  if (!video) return null
  if (action === 'toggle') action = video.paused || video.ended ? 'play' : 'pause'
  if (action === 'play') await video.play()
  if (action === 'pause') video.pause()
  if (action === 'seek') {
    if (typeof player?.seekTo === 'function') player.seekTo(seconds, true)
    else video.currentTime = seconds
  }
  return {
    time: video.currentTime,
    duration: Number.isFinite(video.duration) ? video.duration : 0,
    playing: !video.paused && !video.ended,
    ended: video.ended,
    rate: video.playbackRate,
  }
}

export async function controlVideo(
  tabId: number,
  key: string,
  action: Action,
  seconds = 0,
): Promise<Playback> {
  if (!key.startsWith('yt:')) return bili.controlVideo(tabId, action, seconds)
  if (!Number.isFinite(seconds)) throw new Error('时间无效。')
  const [frame] = await browser.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: operateYouTube,
    args: [key.slice(3), action, Math.max(0, seconds)],
  })
  if (!frame?.result) throw new Error('请等 YouTube 正片开始播放后重试。')
  return frame.result
}
