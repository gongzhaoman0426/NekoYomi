// This object lives only in this extension's isolated top-frame world. No
// commands, tab IDs or lesson data are accepted from the page via postMessage.
type ReaderWorld = Window & {
  __nekoYomiReading?: {
    host: HTMLElement
    close: () => void
    attest: (nonce: string) => boolean
  }
}

// Chrome serializes this function. All runtime dependencies must be local.
async function mountReader(src: string): Promise<string> {
  const site = window as ReaderWorld
  function watchPage() {
    const { origin, pathname, search } = location
    if (/^https:\/\/(?:www\.|m\.)?bilibili\.com$/i.test(origin)) {
      if (/\/(?:video\/(?:BV[a-z0-9]{10}|av\d+)|bangumi\/play\/(?:ep|ss)\d+)\/?$/i.test(pathname))
        return 'bilibili'
      return
    }
    if (origin === 'https://youtu.be' && /^\/[\w-]{11}\/?$/.test(pathname)) return 'youtube'
    if (!/^https:\/\/(?:www\.|m\.)?youtube\.com$/i.test(origin)) return
    if (/^\/watch\/?$/.test(pathname) && /^[\w-]{11}$/.test(new URLSearchParams(search).get('v') ?? ''))
      return 'youtube'
    if (/^\/live\/[\w-]{11}\/?$/.test(pathname)) return 'youtube'
    if (/^\/shorts\/[\w-]{11}\/?$/.test(pathname)) return 'shorts'
  }
  const page = watchPage()
  if (!page) return '请先打开 B 站或 YouTube 视频播放页。'
  if (site.__nekoYomiReading?.host.isConnected) return ''
  site.__nekoYomiReading?.close()

  function findPlayer(mode: NonNullable<ReturnType<typeof watchPage>>) {
    if (mode === 'bilibili')
      return (
        document.querySelector<HTMLElement>(
          '#bilibili-player .bpx-player-container, .bpx-player-container',
        ) ??
        document.querySelector<HTMLElement>(
          '#bilibili-player, #bofqi, .bpx-player-video-wrap, bwp-video, video',
        )
      )
    // A previous watch page or a preloaded Short may still have a player.
    if (mode === 'shorts') {
      const reel = document.querySelector<HTMLElement>(
        'ytd-reel-video-renderer[is-active], ytm-reel-video-renderer[is-active], ytm-shorts-lockup-view-model[is-active]',
      )
      if (reel) return reel.querySelector<HTMLElement>('.html5-video-player') ?? reel.querySelector('video')
      const shorts = document.getElementById('shorts-player')
      if (shorts) return shorts
    }
    return (
      document.getElementById('movie_player') ??
      document.querySelector<HTMLElement>('ytd-player .html5-video-player, #player .html5-video-player') ??
      document.querySelector<HTMLVideoElement>('video.html5-main-video') ??
      document.querySelector<HTMLVideoElement>('#player video') ??
      document.querySelector('video')
    )
  }
  if (!findPlayer(page)) return '播放器尚未就绪，请在视频加载完成后重试。'

  // A retired extension context may have left its styles behind after reload.
  document
    .querySelectorAll('html > div[data-nekoyomi-dock=reader], html > style[data-nekoyomi-dock=style]')
    .forEach((element) => element.remove())
  for (const name of ['data-nekoyomi-video', 'data-nekoyomi-ancestor']) {
    document.querySelectorAll('[' + name + ']').forEach((element) => element.removeAttribute(name))
  }
  const root = document.documentElement
  const host = document.createElement('div')
  const style = document.createElement('style')
  host.dataset.nekoyomiDock = 'reader'
  style.dataset.nekoyomiDock = 'style'
  const shadow = host.attachShadow({ mode: 'closed' })
  const frame = document.createElement('iframe')
  const origin = new URL(src).origin
  frame.title = 'NekoYomi 字幕学习'
  frame.src = src
  frame.allow = 'autoplay'
  frame.referrerPolicy = 'no-referrer'

  // Keep the live player in its original DOM tree. Neutralize only ancestors
  // that could otherwise clip or reposition fixed content. No inline player
  // style is replaced, so the site's own layout changes survive closing.
  const pane = 'clamp(340px,44vw,740px)'
  const stack = '(max-width: 740px) and (orientation: portrait)'
  const height = 'min(40vh,56.25vw)'
  const inner = document.createElement('style')
  inner.textContent = `
    :host { all:initial!important; position:fixed!important; inset:0!important;
      display:block!important; background:#121925!important; z-index:2147483645!important; }
    iframe { border:0; position:absolute; top:0; right:0; width:${pane}; height:100%; background:#f7f8fa; }
    @media ${stack} {
      iframe { top:${height}; width:100%; height:calc(100% - ${height}); }
      :host([data-nekoyomi-shorts]) iframe { top:50vh; height:50vh; }
    }
  `
  style.textContent = `
    html:has(> [data-nekoyomi-dock=reader]) { overflow:hidden!important; }
    [data-nekoyomi-ancestor] {
      position:static!important; z-index:auto!important; overflow:visible!important;
      transform:none!important; contain:none!important; perspective:none!important;
      filter:none!important; backdrop-filter:none!important; isolation:auto!important;
      will-change:auto!important; content-visibility:visible!important;
      clip:auto!important; clip-path:none!important; opacity:1!important;
      container-type:normal!important;
    }
    [data-nekoyomi-video] {
      position:fixed!important; z-index:2147483646!important; background:black!important;
      inset:50% auto auto 0!important; transform:translateY(-50%)!important;
      margin:0!important; padding:0!important; width:calc(100vw - ${pane})!important;
      height:min(100vh,calc((100vw - ${pane}) * 9 / 16))!important;
      min-width:0!important; min-height:0!important; max-width:none!important; max-height:none!important;
      overflow:hidden!important; border-radius:0!important;
    }
    [data-nekoyomi-video] :is(.bpx-player-primary-area,.bpx-player-video-area,.bpx-player-video-perch,.bpx-player-video-wrap) {
      width:100%!important; height:100%!important;
    }
    [data-nekoyomi-video] :is(.bpx-player-sending-area,.bpx-player-sending-bar) { display:none!important; }
    [data-nekoyomi-video] :is(video,bwp-video) {
      width:100%!important; height:100%!important; object-fit:contain!important;
    }
    [data-nekoyomi-video=shorts] { height:100vh!important; }
    [data-nekoyomi-video] :is(.html5-video-container,video.html5-main-video) {
      position:absolute!important; inset:0!important; width:100%!important; height:100%!important;
    }
    [data-nekoyomi-video] video.html5-main-video {
      visibility:visible!important; opacity:1!important; transform:none!important;
    }
    @media ${stack} {
      [data-nekoyomi-video] {
        inset:0 auto auto 0!important; transform:none!important; width:100vw!important; height:${height}!important;
      }
      [data-nekoyomi-video=shorts] { height:50vh!important; }
    }
    :fullscreen [data-nekoyomi-video], [data-nekoyomi-video]:fullscreen {
      inset:0!important; transform:none!important; width:100vw!important; height:100vh!important;
    }
  `

  return new Promise((resolve) => {
    let player: HTMLElement | null = null
    let ancestors: HTMLElement[] = []
    let timer: number
    function resetPlayer() {
      player?.removeAttribute('data-nekoyomi-video')
      for (const el of ancestors) el.removeAttribute('data-nekoyomi-ancestor')
      ancestors = []
      player = null
    }
    function close() {
      clearTimeout(timeout)
      clearInterval(timer)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('pagehide', close)
      host.remove()
      style.remove()
      resetPlayer()
      delete site.__nekoYomiReading
      resolve('未能加载阅读视图，请刷新视频页后重试。')
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.fullscreenElement) close()
    }
    function arrange() {
      const mode = watchPage()
      if (!host.isConnected || !mode) return close()
      host.toggleAttribute('data-nekoyomi-shorts', mode === 'shorts')
      const next = findPlayer(mode)
      if (
        player &&
        next === player &&
        player.dataset.nekoyomiVideo === mode &&
        player.parentElement === ancestors[0] &&
        ancestors.every((el, i) => el.parentElement === (ancestors[i + 1] ?? root))
      )
        return
      resetPlayer()
      player = next
      if (!player) return
      player.dataset.nekoyomiVideo = mode
      for (let el = player.parentElement; el && el !== root; el = el.parentElement) {
        ancestors.push(el)
        el.dataset.nekoyomiAncestor = ''
      }
    }
    const timeout = window.setTimeout(close, 10000)
    site.__nekoYomiReading = {
      host,
      close,
      attest(nonce) {
        if (!host.isConnected || !frame.contentWindow || !watchPage()) return false
        // Only this shadow root's iframe receives the challenge. Extra frames
        // embedded by the site never see the nonce, even during a real session.
        frame.contentWindow.postMessage({ type: 'NEKO_READER_NONCE', nonce }, origin)
        if (!style.isConnected) {
          clearTimeout(timeout)
          root.appendChild(style)
          shadow.prepend(inner)
          arrange()
          timer = window.setInterval(arrange, 600)
          resolve('')
        }
        return true
      },
    }
    // Hide the frame until its script runs. A CSP failure leaves the site usable.
    host.style.display = 'none'
    shadow.appendChild(frame)
    root.appendChild(host)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('pagehide', close)
  })
}

export async function openReader(tabId: number): Promise<void> {
  const [result] = await browser.scripting.executeScript({
    target: { tabId },
    world: 'ISOLATED',
    func: mountReader,
    args: [browser.runtime.getURL('/study.html') + '?reader=1'],
  })
  if (result?.result !== '') throw new Error(result?.result || '无法打开阅读视图，请刷新视频页后重试。')
}

export async function closeReader(tabId: number): Promise<void> {
  await browser.scripting.executeScript({
    target: { tabId },
    world: 'ISOLATED',
    func: () => (window as ReaderWorld).__nekoYomiReading?.close(),
  })
}

export async function readerOpen(tabId: number): Promise<boolean> {
  const [result] = await browser.scripting.executeScript({
    target: { tabId },
    world: 'ISOLATED',
    func: () => !!(window as ReaderWorld).__nekoYomiReading?.host.isConnected,
  })
  return !!result?.result
}

/** Authenticate this exact iframe before mounting the extension UI. */
export async function getReaderTab(): Promise<number | undefined> {
  if (window.top === window || window.parent !== window.top || location.search !== '?reader=1') return
  const tab = await browser.tabs.getCurrent()
  const tabId = tab?.id
  if (tabId == null || !tab?.url) return
  const origin = new URL(tab.url).origin
  if (!/^https:\/\/(?:(?:www\.|m\.)?(?:bilibili|youtube)\.com|youtu\.be)$/i.test(origin)) return
  const nonce = crypto.randomUUID()
  const controller = new AbortController()
  let timer: number | undefined
  const ack = new Promise<boolean>((resolve) => {
    timer = window.setTimeout(() => resolve(false), 3000)
    window.addEventListener(
      'message',
      (event) => {
        if (
          event.source === window.parent &&
          event.origin === origin &&
          event.data?.type === 'NEKO_READER_NONCE' &&
          event.data.nonce === nonce
        )
          resolve(true)
      },
      { signal: controller.signal },
    )
  })
  try {
    const [response] = await browser.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: (challenge: string) => (window as ReaderWorld).__nekoYomiReading?.attest(challenge) ?? false,
      args: [nonce],
    })
    if (!response?.result || !(await ack)) return
    window.addEventListener(
      'keydown',
      (event) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          document.querySelector('dialog[open],.lookup.sheet')
        )
          return
        void closeReader(tabId).catch(() => {})
      },
      true,
    )
    return tabId
  } catch {
    return
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}
