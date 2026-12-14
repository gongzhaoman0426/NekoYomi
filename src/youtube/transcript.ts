import type { Cue } from '../bili/captions'
import type { Track } from './captions'

type Player = Element & {
  getVideoData?(): { video_id?: string }
  getPlayerResponse?(): {
    videoDetails?: { videoId?: string }
    captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: Track[] } }
  }
}

// Chrome serializes this function into the page's MAIN world. Keep all runtime
// helpers here, and use only controls belonging to the current watch page.
export async function readTranscript(id: string): Promise<{ href: string; track?: Track; reason?: string }> {
  const fail = (reason: string) => ({ href: location.href, reason })
  if (!/^[\w-]{11}$/.test(id)) return fail('无效的视频 ID')
  const selector = 'ytd-watch-flexy[video-id="' + id + '"]:not([hidden])'
  const watch = document.querySelector(selector)
  const player = () => document.querySelector<Player>('#movie_player')
  const current = () => {
    const url = new URL(location.href)
    const video =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : url.pathname.match(/^\/live\/([\w-]{11})(?:\/|$)/)?.[1]
    if (video !== id || document.querySelector(selector) !== watch) return false
    try {
      const playing =
        player()?.getPlayerResponse?.()?.videoDetails?.videoId ?? player()?.getVideoData?.()?.video_id
      return !playing || playing === id
    } catch {
      return false
    }
  }
  if (!watch) return fail('未找到当前视频的观看页')

  const segment =
    'transcript-segment-view-model, yt-transcript-segment-view-model, ytd-transcript-segment-renderer'
  const panelTag = 'ytd-engagement-panel-section-list-renderer'
  const expanded = panelTag + '[visibility="ENGAGEMENT_PANEL_VISIBILITY_EXPANDED"]'
  const panel = () =>
    watch.querySelector?.(expanded + '[target-id*="transcript" i], ' + expanded + ':has(' + segment + ')')
  const wait = () => new Promise<void>((resolve) => setTimeout(resolve, 100))
  const language = (view?: Element | null) =>
    view?.querySelector('ytd-transcript-footer-renderer #label-text')?.textContent?.trim()
  const isJapanese = (label: string) =>
    /^(?:日本語|日[语語文]|Japanese|ja(?:[-_]JP)?)(?:\s|[（(]|$)/i.test(label)
  const control = ':is(button, [role="button"]):not([disabled], [aria-disabled="true"])'
  const description = ':is(#description, #description-inline-expander, ytd-text-inline-expander)'
  const byName = (selector: string, pattern: RegExp) =>
    Array.from(watch.querySelectorAll<HTMLElement>(selector + control)).find((button) =>
      [button.textContent, button.getAttribute('aria-label')].some((text) =>
        pattern.test(text?.trim() ?? ''),
      ),
    )
  const showButton = () =>
    watch.querySelector?.<HTMLElement>('ytd-video-description-transcript-section-renderer ' + control) ??
    byName(
      '',
      /^(?:show transcript|显示(?:文字稿|字幕记录|转录文本|转写文稿|字幕文稿)|顯示(?:逐字稿|轉錄稿|文字稿)|文字起こしを表示)$/i,
    )

  // The legacy footer can offer several languages. Restrict clicks to its
  // own menu so another open YouTube popup cannot be mistaken for this one.
  async function choose(view: Element, accept: (name: string) => boolean) {
    const footer = view.querySelector('ytd-transcript-footer-renderer')
    const button = footer?.querySelector<HTMLElement>('yt-dropdown-menu :is(tp-yt-paper-button, button)')
    if (!footer || !button || button.getAttribute('aria-expanded') === 'true') return false
    button.click()
    await wait()
    if (!current() || panel() !== view) return false
    const controlled = button.getAttribute('aria-controls')
    const menu = (controlled && document.getElementById(controlled)) || footer
    for (const option of menu.querySelectorAll<HTMLElement>(
      'ytd-menu-service-item-renderer, tp-yt-paper-item, [role="option"]',
    )) {
      if (accept(option.textContent?.trim() ?? '')) {
        option.click()
        return true
      }
    }
    if (button.getAttribute('aria-expanded') !== 'false') button.click()
    return false
  }

  // Both layouts contain an accessibility label spelling out the time in
  // words. Reading the whole row would mix that label into the Japanese text.
  function parse(rows: HTMLElement[]) {
    const cues: Cue[] = []
    for (const row of rows) {
      const stamp = row
        .querySelector(
          '.segment-timestamp, .ytwTranscriptSegmentViewModelTimestamp, .ytTranscriptSegmentViewModelStartTime',
        )
        ?.textContent?.normalize('NFKC')
        .replace(/[\u200e\u200f\s]/g, '')
      const label =
        row.querySelector<HTMLElement>(
          '.segment-text, .ytAttributedStringHost, .ytTranscriptSegmentViewModelSegment',
        ) ?? row.querySelector<HTMLElement>('yt-formatted-string, [role="text"]:not([class*="Timestamp"])')
      const text = (label?.innerText ?? label?.textContent)?.replace(/\s+/g, ' ').trim()
      if (!text || !stamp || !/^(?:\d+:)?\d+:[0-5]\d$/.test(stamp)) continue
      const start = stamp.split(':').reduce((time, part) => time * 60 + Number(part), 0)
      if (!Number.isFinite(start)) continue
      const prev = cues.at(-1)
      if (prev) {
        if (start < prev.start) return []
        if (start === prev.start) {
          if (prev.text !== text) prev.text += text
          continue
        }
        prev.end = Math.min(start, prev.start + 10)
      }
      cues.push({ start, end: start + 3, text })
    }
    return cues
  }

  let opened = false
  let expandedDescription = false
  let originalLanguage: string | undefined
  const retrieve = async () => {
    if (!current()) return fail('视频已切换')
    const tracks =
      player()?.getPlayerResponse?.()?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
    const japanese = tracks.filter((t) => /^(?:ja|jp|jpn)(?:[-_]|$)/i.test(t.languageCode ?? ''))
    const manual = japanese.length === 1 && !japanese[0].kind && !japanese[0].vssId?.startsWith('a.')
    const deadline = Date.now() + 3000
    let descriptionDeadline = 0
    let previousCount = 0
    const retained = new Set<HTMLElement>()
    do {
      if (!current()) return fail('视频已切换')
      const visible = panel()
      const all = Array.from((visible ?? watch).querySelectorAll<HTMLElement>(segment))
      // A closed panel can still contain the previous video's rows. Trust an
      // expanded panel even under the reader overlay, never a collapsed one.
      const rows = visible
        ? all
        : all.filter(
            (row) =>
              !row.closest?.(panelTag + '[visibility]') &&
              (row.getClientRects().length || (opened && !retained.has(row))),
          )
      if (visible || rows.length) {
        if (
          visible
            ?.querySelector<HTMLInputElement>(
              'input[type="search"], ytd-transcript-search-box-renderer input',
            )
            ?.value.trim()
        )
          return fail('请先清空文字稿搜索框')
        const loading = visible?.querySelector(
          'ytd-continuation-item-renderer:not([hidden]), yt-content-loading-renderer:not([hidden])',
        )
        const label = language(visible)
        if (visible && label && !isJapanese(label) && !loading && !originalLanguage) {
          if (!(await choose(visible, isJapanese)))
            return fail('文字稿不是日语，请在 YouTube 文字稿中选择日语')
          originalLanguage = label
          previousCount = 0
          await wait()
          continue
        }
        if (rows.length && !loading && ((!opened && !originalLanguage) || previousCount === rows.length)) {
          const cues = parse(rows)
          if (!cues.length) return fail('未能读取文字稿时间戳')
          const kana = cues.filter((c) => /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c.text)).length
          if (kana && (label ? isJapanese(label) : kana * 4 >= cues.length))
            return {
              href: location.href,
              track: { languageCode: 'ja', kind: manual ? undefined : 'asr', cues },
            }
          if (!originalLanguage) return fail('文字稿不是日语，请在 YouTube 文字稿中选择日语')
        }
        previousCount = loading ? 0 : rows.length
      } else if (!opened) {
        const button = showButton()
        if (button) {
          for (const row of all) retained.add(row)
          opened = true
          button.click()
        } else if (!expandedDescription) {
          const expand =
            watch.querySelector?.<HTMLElement>(description + ' #expand:not([hidden])') ??
            byName(description + ' ', /^(?:\.{3}|…)?\s*(?:more|show more|更多|展开|顯示更多|もっと見る)$/i)
          if (!expand) return fail('未找到 YouTube 的“显示文字稿”按钮')
          expandedDescription = true
          descriptionDeadline = Date.now() + 600
          expand.click()
        } else if (Date.now() > descriptionDeadline) {
          return fail('未找到 YouTube 的“显示文字稿”按钮')
        }
      }
      await wait()
    } while (Date.now() < deadline)
    return fail('YouTube 文字稿加载超时')
  }
  const result = await retrieve().catch(() => fail('无法读取 YouTube 文字稿'))
  if (!opened && !expandedDescription && !originalLanguage) return result
  try {
    const view = originalLanguage && current() && panel()
    if (view && isJapanese(language(view) ?? '')) await choose(view, (name) => name === originalLanguage)
    if ((opened || expandedDescription) && current()) {
      if (opened)
        panel()
          ?.querySelector<HTMLElement>(
            '#visibility-button button, #dismiss-button button, button[aria-label="Close"], button[aria-label="关闭"], button[aria-label="閉じる"]',
          )
          ?.click()
      if (expandedDescription)
        (
          watch.querySelector<HTMLElement>(description + ' #collapse') ??
          byName(description + ' ', /^(?:show less|less|收起|顯示較少|一部を表示)$/i)
        )?.click()
    }
  } catch {
    // YouTube may have replaced the panel or player during navigation.
  }
  return current() ? result : fail('视频已切换')
}
