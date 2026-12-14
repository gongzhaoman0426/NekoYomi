import type { Track } from './captions'

// Also injected into already-open tabs by chrome.scripting.executeScript.
// Keep runtime dependencies local to the function.
export function installCaptions() {
  const page = window as Window & {
    __nekoYomiCaptions?: ((id: string) => Track[]) & { version?: number }
  }
  if (page.__nekoYomiCaptions?.version === 2) return
  const tracks: Track[] = []
  let originalJapanese: Track | undefined
  let active = { id: '' }
  function current() {
    const url = new URL(location.href)
    const id =
      (url.pathname === '/watch'
        ? url.searchParams.get('v')
        : url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})(?:\/|$)/)?.[1]) ?? ''
    if (active.id !== id) {
      tracks.length = 0
      originalJapanese = undefined
      active = { id }
    }
    return active
  }
  page.__nekoYomiCaptions = (id) => {
    if (!id || current().id !== id) return []
    const result = tracks.slice()
    if (originalJapanese) result.push(originalJapanese)
    return result
  }
  page.__nekoYomiCaptions.version = 2
  window.addEventListener('yt-navigate-finish', current)

  const limit = 5_000_000
  function observe(address: string) {
    if (!address.includes('/api/timedtext')) return
    let url: URL
    try {
      url = new URL(address, location.href)
    } catch {
      return
    }
    const video = current()
    const languageCode = url.searchParams.get('lang')
    if (
      !video.id ||
      !languageCode ||
      url.pathname !== '/api/timedtext' ||
      !/^https:\/\/(?:(?:www|m)\.)?youtube\.com$/.test(url.origin) ||
      url.username ||
      url.password ||
      url.searchParams.get('v') !== video.id ||
      url.searchParams.getAll('v').length !== 1 ||
      url.searchParams.getAll('lang').length !== 1
    )
      return
    const kind = url.searchParams.get('kind') ?? ''
    if (url.searchParams.has('tlang')) {
      // A translated response contains the target language, not Japanese.
      // Retain only an in-memory candidate for the original track. Avoid
      // re-encoding unrelated signed parameters when removing the translation.
      if (/^ja(?:-|$)/i.test(languageCode)) {
        url.search = url.search
          .slice(1)
          .split('&')
          .filter((p) => !new URLSearchParams(p).has('tlang'))
          .join('&')
        originalJapanese = { languageCode, kind, baseUrl: url.href }
      }
      return
    }
    return (body: string, responseUrl: string) => {
      // Discard redirects and responses from a previous visit to the same ID.
      if (current() !== video || (responseUrl && responseUrl !== url.href)) return
      if (body.length > limit || !/(?:"utf8"\s*:|<text\s|<p\s|WEBVTT)/.test(body)) return
      const index = tracks.findIndex((t) => t.languageCode === languageCode && t.kind === kind)
      if (index >= 0) tracks.splice(index, 1)
      tracks.unshift({ languageCode, kind, body })
      if (tracks.length > 4) tracks.pop()
      if (/^ja(?:-|$)/i.test(languageCode)) window.dispatchEvent(new Event('nekoyomi-japanese-cc'))
    }
  }

  const original = window.fetch
  window.fetch = async function (...args) {
    const input = args[0]
    const save = observe(input instanceof Request ? input.url : String(input))
    const response = await original.apply(this, args)
    if (save && response.ok && !response.redirected) {
      try {
        void response
          .clone()
          .text()
          .then((body) => save(body, response.url))
          .catch(() => {})
      } catch {
        /* Already consumed. */
      }
    }
    return response
  }

  const xhr = XMLHttpRequest.prototype
  const open = xhr.open
  xhr.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    const save = observe(String(url))
    if (save) {
      this.addEventListener(
        'loadend',
        () => {
          const address = this.responseURL
          if (this.status < 200 || this.status >= 300 || !address) return
          const value = this.response
          if (this.responseType === '' || this.responseType === 'text') save(this.responseText, address)
          if (this.responseType === 'json' && value) save(JSON.stringify(value), address)
          if (this.responseType === 'document' && this.responseXML)
            save(new XMLSerializer().serializeToString(this.responseXML), address)
          if (this.responseType === 'arraybuffer' && value && value.byteLength <= limit)
            save(new TextDecoder().decode(value), address)
          if (this.responseType === 'blob' && value && value.size <= limit)
            void (value as Blob)
              .text()
              .then((body) => save(body, address))
              .catch(() => {})
        },
        { once: true },
      )
    }
    return open.apply(this, [method, url, ...rest] as Parameters<typeof open>)
  }
}

// A slow player can return its first real CC response after the panel has
// finished loading. Wait only on a failed extraction, without polling YouTube.
export async function waitForCaptions(id: string) {
  const site = window as Window & { __nekoYomiCaptions?: (id: string) => Track[] }
  return new Promise<boolean>((resolve) => {
    const finish = (ready: boolean) => {
      clearTimeout(timer)
      window.removeEventListener('nekoyomi-japanese-cc', check)
      window.removeEventListener('yt-navigate-start', cancel)
      resolve(ready)
    }
    const cancel = () => finish(false)
    const check = () => {
      if (site.__nekoYomiCaptions?.(id).some((t) => t.body && /^ja(?:-|$)/i.test(t.languageCode ?? '')))
        finish(true)
    }
    const timer = setTimeout(cancel, 60_000)
    window.addEventListener('nekoyomi-japanese-cc', check)
    window.addEventListener('yt-navigate-start', cancel)
    check()
  })
}
