import type { Track } from './captions'

type PlayerTrack = Track & {
  url?: string
  vss_id?: string
  translationLanguage?: { languageCode?: string }
}
type ResponseInfo = {
  videoDetails?: { videoId?: string; title?: string }
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: PlayerTrack[] } }
}
type YouTubeWindow = Window & {
  ytInitialPlayerResponse?: ResponseInfo
  __nekoYomiCaptions?: ((id: string) => Track[]) & { version?: number }
}
type Player = Element & {
  getPlayerResponse?(): ResponseInfo
  getVideoData?(): { video_id?: string; title?: string }
  getAudioTrack?(): { captionTracks?: PlayerTrack[] }
  getOption?(module: 'captions', option: 'tracklist' | 'track'): PlayerTrack[] | PlayerTrack | undefined
  setOption?(module: 'captions', option: 'track', track: PlayerTrack): void
}

// Chrome serializes MAIN-world functions independently. All runtime helpers
// must be local and all results must be plain data, never player objects.
export async function readPage(id: string, retryCC: boolean) {
  const site = window as YouTubeWindow
  const current = () => {
    const url = new URL(location.href)
    return (
      (url.pathname === '/watch'
        ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1]) === id
    )
  }
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  function tryRead<T>(read: () => T) {
    try {
      return read()
    } catch {
      return undefined
    }
  }
  const captured = () => tryRead(() => site.__nekoYomiCaptions?.(id)) ?? []
  const japanese = (t: PlayerTrack) => /^ja(?:[-_]|$)/i.test(t.languageCode ?? '')
  const auto = (t: PlayerTrack) =>
    t.kind === 'asr' ||
    /^a\./.test(t.vss_id ?? t.vssId ?? '') ||
    /[?&]kind=asr(?:&|$)/.test(t.url ?? t.baseUrl ?? '')
  const player = () =>
    (location.pathname.startsWith('/shorts/') &&
      document.querySelector<Player>(
        'ytd-reel-video-renderer[is-active] .html5-video-player, ytm-reel-video-renderer[is-active] .html5-video-player',
      )) ||
    (location.pathname.startsWith('/shorts/') && document.querySelector<Player>('#shorts-player')) ||
    document.querySelector<Player>('#movie_player') ||
    document.querySelector<Player>('.html5-video-player')
  const match = (info?: ResponseInfo) => (info?.videoDetails?.videoId === id ? info : undefined)
  const list = (tracks?: PlayerTrack[]) =>
    Array.isArray(tracks) ? tracks.filter((t) => t && !t.translationLanguage) : []
  const metadata = (info?: ResponseInfo) =>
    list(info?.captions?.playerCaptionsTracklistRenderer?.captionTracks)

  // An inline assignment may be followed by arbitrary JS. Do not evaluate
  // the script or split on a semicolon inside the title/description.
  function embedded() {
    for (const script of document.scripts) {
      const text = script.textContent ?? ''
      const mark = /ytInitialPlayerResponse(?:["']\])?\s*=\s*(?=\{)/g
      if (!mark.test(text)) continue
      let quoted = false,
        depth = 0
      for (let i = mark.lastIndex; i < text.length; i++) {
        const c = text[i]
        if (quoted && c === '\\') i++
        else if (c === '"') quoted = !quoted
        else if (!quoted && c === '{') depth++
        else if (!quoted && c === '}' && --depth === 0) {
          const info = tryRead(() => match(JSON.parse(text.slice(mark.lastIndex, i + 1))))
          if (info) return info
          break
        }
      }
    }
  }

  let initial = match(site.ytInitialPlayerResponse)
  function snapshot() {
    const p = player()
    const video = tryRead(() => p?.getVideoData?.())
    const response = tryRead(() => p?.getPlayerResponse?.())
    const info = match(response)
    initial ??= match(site.ytInitialPlayerResponse)
    const active =
      !!p &&
      !p.matches?.('.ad-showing, .ad-interrupting') &&
      (!video?.video_id || video.video_id === id) &&
      (!response?.videoDetails?.videoId || !!info)
    const options = active ? tryRead(() => p.getOption?.('captions', 'tracklist')) : undefined
    const menu = list(Array.isArray(options) ? options : undefined)
    // The initialized audio track exposes current URLs that can differ from
    // ytInitialPlayerResponse, especially on playlist navigation.
    const audio = active ? list(tryRead(() => p.getAudioTrack?.()?.captionTracks)) : []
    const cache = captured()
    const candidates = [...audio, ...menu, ...metadata(info), ...metadata(initial)]
    const tracks: Track[] = [...cache]
    for (const t of candidates) {
      const baseUrl = t.url || t.baseUrl
      if (typeof baseUrl !== 'string' && !t.languageCode) continue
      tracks.push({ baseUrl, languageCode: t.languageCode, vssId: t.vss_id ?? t.vssId, kind: t.kind })
    }
    if (active && (info || initial || video?.video_id === id)) {
      for (const track of p.querySelector('video')?.textTracks ?? []) {
        if (!track.cues?.length || !['captions', 'subtitles'].includes(track.kind)) continue
        tracks.push({
          languageCode: track.language,
          kind: /automatic|auto-generated|自動|自动/i.test(track.label) ? 'asr' : undefined,
          cues: Array.from(track.cues, (cue) => ({
            start: cue.startTime,
            end: cue.endTime,
            text: (cue as VTTCue).text,
          })),
        })
      }
    }
    const ready = tracks.some((t) => japanese(t) && (t.body || t.cues?.length))
    const runtime = audio.some((t) => t.url || t.baseUrl)
    const cc = active ? p.querySelector<HTMLButtonElement>('.ytp-subtitles-button') : null
    const title =
      info?.videoDetails?.title ||
      (active && video?.title) ||
      initial?.videoDetails?.title ||
      document.title.replace(/\s*-\s*YouTube\s*$/i, '')
    return {
      p,
      active,
      ready,
      runtime,
      menu,
      candidates,
      tracks,
      cc,
      title,
      matched: !!(info || initial || video?.video_id === id),
    }
  }
  let state = snapshot()
  if (!retryCC && !initial && !state.tracks.length) initial = embedded()
  // The title/video ID often appears before the track list. Give runtime
  // tracks a short head start, and wait longer if there are no URLs at all.
  for (let i = 0; !retryCC && i < 20 && current() && !state.ready; i++) {
    if (
      state.tracks.some((t) => t.baseUrl || t.cues?.length) &&
      (state.runtime || !state.p?.getAudioTrack || i >= 6)
    )
      break
    await wait(150)
    state = snapshot()
  }
  if (!current()) return

  const { p, cc, active } = state
  if (retryCC && active && p && !state.ready) {
    const pressed = () => cc?.getAttribute('aria-pressed')
    const original = pressed()
    const canToggle =
      cc &&
      !cc.disabled &&
      cc.getAttribute('aria-disabled') !== 'true' &&
      (original === 'true' || original === 'false')
    const selected = tryRead(() => p.getOption?.('captions', 'track'))
    const previous = selected && !Array.isArray(selected) ? { ...selected } : undefined
    const stillHere = () =>
      current() &&
      player() === p &&
      (tryRead(() => p.getVideoData?.()?.video_id) ?? id) === id &&
      !p.matches?.('.ad-showing, .ad-interrupting')
    let switched = false
    try {
      // Reopening CC alone requests the previous language, which may be an
      // automatic translation of the Japanese track. Select the source track.
      if (canToggle && original === 'false') {
        cc.click()
        await wait(100)
      }
      if (!stillHere()) return
      state = snapshot()
      const preferred = state.candidates
        .filter(japanese)
        .sort(
          (a, b) =>
            Number(auto(a)) - Number(auto(b)) ||
            Number(state.menu.includes(b)) - Number(state.menu.includes(a)),
        )[0]
      if (!state.ready && preferred && p.setOption && (previous || original === 'false')) {
        const choice = state.menu.includes(preferred)
          ? preferred
          : {
              languageCode: preferred.languageCode,
              ...(auto(preferred) && { kind: 'asr' }),
            }
        switched =
          tryRead(() => {
            p.setOption!('captions', 'track', choice)
            return true
          }) ?? false
      }
      if (!switched && !state.ready && canToggle && original === 'true') {
        cc.click()
        await wait(80)
        if (stillHere() && cc.isConnected && pressed() === 'false') cc.click()
      }
      if (switched || canToggle) {
        for (let n = 0; n < 22 && stillHere() && !state.ready; n++) {
          await wait(125)
          state = snapshot()
        }
      }
    } finally {
      if (stillHere()) {
        if (switched) tryRead(() => p.setOption?.('captions', 'track', previous ?? {}))
        if (canToggle && cc.isConnected && pressed() !== original) cc.click()
      }
    }
  }
  if (!current()) return
  return {
    title: state.title,
    href: location.href,
    tracks: state.tracks,
    matched: state.matched,
    cc: !!state.cc || !!(state.active && state.p?.setOption),
    observer: site.__nekoYomiCaptions?.version === 2,
  }
}

export async function fetchTrack(url: string, timeout: number) {
  const start = location.href
  try {
    const response = await fetch(url, {
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
    })
    const body = response.ok && response.status !== 204 ? await response.text() : ''
    return { start, href: location.href, status: response.status, body: body.length <= 5_000_000 ? body : '' }
  } catch {
    return { start, href: location.href, status: 0, body: '' }
  }
}
