import type { BiliVideo } from './bilibili'
import { rankTracks, readTracks } from './youtube/captions'
import { fetchTrack, readPage } from './youtube/page'
import { installCaptions } from './youtube/observer'
import { readTranscript } from './youtube/transcript'

export function youtubeKey(href: string): string | undefined {
  try {
    const url = new URL(href)
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return
    let id: string | null | undefined
    if (url.hostname === 'youtu.be') id = url.pathname.match(/^\/([\w-]{11})\/?$/)?.[1]
    else if (/^(?:(?:www|m)\.)?youtube\.com$/.test(url.hostname)) {
      id =
        url.pathname === '/watch'
          ? url.searchParams.get('v')
          : url.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1]
    }
    if (id && /^[\w-]{11}$/.test(id)) return 'yt:' + id
  } catch {
    /* Only complete YouTube video links have an identity. */
  }
}

const changed = 'YouTube 视频已切换，请重新读取当前视频。'

function captionError(
  tracks: ReturnType<typeof rankTracks>,
  page: { cc: boolean; matched: boolean },
  received: boolean,
  transcriptError?: string,
) {
  if (transcriptError && /日语|搜索框/.test(transcriptError)) return transcriptError + '后重新读取。'
  if (!page.matched && !tracks.length) return '播放器还没加载好，请等正片开始后重新读取。'
  const japanese = tracks.some((t) => t.lang === 'ja')
  let reason = tracks.length ? '当前视频未提供可读取的日语轨。' : '未检测到可用的 YouTube 字幕轨。'
  if (japanese) {
    reason = received
      ? '找到了日语轨，但 YouTube 没有返回可用的日语字幕。'
      : '找到了日语轨，但字幕请求未成功。'
  }
  return (
    reason +
    (japanese || page.cc ? '请在 CC 中选日语原文，或展开日语文字稿后重新读取。' : '可以导入带时间轴的字幕。')
  )
}

export async function extractYouTube(tabId: number, key: string): Promise<BiliVideo> {
  if (!/^yt:[\w-]{11}$/.test(key)) throw new Error('请打开 YouTube 视频播放页。')
  const id = key.slice(3)
  let target: { tabId: number; documentIds?: string[] } = { tabId }
  async function page(retry: boolean) {
    const [frame] = await browser.scripting
      .executeScript({ target, world: 'MAIN', func: readPage, args: [id, retry] })
      .catch(() => {
        throw new Error('无法读取 YouTube 页面，请刷新视频页后重试。')
      })
    if (!frame?.result || youtubeKey(frame.result.href) !== key) throw new Error(changed)
    if (frame.documentId) target = { tabId, documentIds: [frame.documentId] }
    return frame.result
  }
  const meta = await page(false)
  if (!meta.observer) {
    // On extension reload document_start did not run in existing video tabs.
    await browser.scripting.executeScript({ target, world: 'MAIN', func: installCaptions }).catch(() => {})
  }
  const attempted = new Set<string>()
  let deadline = Date.now() + 4000
  let received = false
  async function download(url: string) {
    const timeout = Math.min(2200, deadline - Date.now())
    if (timeout < 100 || attempted.has(url)) return ''
    attempted.add(url)
    const [frame] = await browser.scripting
      .executeScript({ target, world: 'MAIN', func: fetchTrack, args: [url, timeout] })
      .catch(() => {
        throw new Error(changed)
      })
    const response = frame?.result
    if (!response || youtubeKey(response.start) !== key || youtubeKey(response.href) !== key)
      throw new Error(changed)
    if (
      response.status >= 200 &&
      response.status < 300 &&
      new URL(url).searchParams.get('lang')?.startsWith('ja')
    )
      received = true
    return response.body
  }

  const tracks = rankTracks(meta.tracks, id)
  let captions = await readTracks(tracks, download)
  if (!captions.ja.length) {
    // The player can finish loading a track while the static URLs are being
    // tried, including on pages with no visible CC button.
    const next = await page(true)
    const refreshed = rankTracks(next.tracks, id)
    deadline = Date.now() + 2400
    const native = await readTracks(refreshed, download)
    if (native.ja.length || (!captions.zh.length && native.language)) {
      captions = { ...native, zh: captions.zh.length ? captions.zh : native.zh }
    }
    if (!captions.ja.length) {
      const [frame] = await browser.scripting
        .executeScript({ target, world: 'MAIN', func: readTranscript, args: [id] })
        .catch(() => {
          throw new Error(changed)
        })
      if (!frame?.result || youtubeKey(frame.result.href) !== key) throw new Error(changed)
      const { track, reason } = frame.result
      if (track) {
        const transcript = await readTracks(rankTracks([track], id))
        if (transcript.ja.length) captions = { ...transcript, zh: captions.zh }
      }
      if (!captions.ja.length)
        captions.error = captionError([...tracks, ...refreshed], next, received, reason)
    }
  }
  return {
    id: key,
    url: 'https://www.youtube.com/watch?v=' + id,
    title: meta.title || 'YouTube',
    ...captions,
  }
}
