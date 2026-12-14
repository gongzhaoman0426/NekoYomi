import { useEffect, useState, useRef, useCallback } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { activeVideoKey, extractVideo, platform, resolveSubtitles, videoKey } from './video'
import { sample, type Lesson } from './lesson'
import { saveVideo } from './video-storage'
import { waitForCaptions } from './youtube/observer'
import { db } from './db'

export const isPanel = location.pathname.endsWith('/sidepanel.html')
export const isExtension = location.protocol === 'chrome-extension:'
const params = new URLSearchParams(location.search)
export const isReader = window.parent !== window && params.get('reader') === '1'
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
type Source = {
  lesson: Lesson
  tabId?: number
  error?: string
  busy?: boolean
  status?: string
  articleTab?: number
}
type Target = { tabId: number; key: string; url: string }
type View = 'study' | 'review' | 'grammar' | 'words'
const free: Lesson = { id: 'free', title: '自由对话', lines: [], updated: 0, source: 'import' }

function studyUrl(lessonId: string, view: View) {
  const url = new URL(isExtension ? browser.runtime.getURL('/study.html') : '/study.html', location.href)
  url.searchParams.set('lesson', lessonId === free.id ? sample.id : lessonId)
  url.searchParams.set('view', view)
  return url.href
}

export function openStudy(lessonId: string, view: View = 'study') {
  const url = studyUrl(lessonId, view)
  if (isExtension) void browser.tabs.create({ url })
  else window.open(url, '_blank', 'noopener,noreferrer')
}

function isStudyUrl(url: string) {
  return url.split(/[?#]/)[0] === browser.runtime.getURL('/study.html')
}

async function selectInStudy(tabId: number, lessonId: string) {
  const tab = await browser.tabs.get(tabId)
  // Never navigate away from an unrelated page if the learner just left the study tab.
  if (tab.active && isStudyUrl(tab.url ?? '')) {
    await browser.tabs.update(tabId, { url: studyUrl(lessonId, 'study') })
  }
}

function initialVideo({ key, url }: Target): Lesson {
  return { id: key, title: platform(key), url, lines: [], updated: 0, source: 'official' }
}

// Serialized into the top document's isolated world only after the user clicks
// “读取当前网页正文”. Do not transfer HTML, form fields or page scripts.
function articleText() {
  if (!/^https?:$/.test(location.protocol)) return
  const excluded = [
    'script,style,template,noscript,iframe,object,embed,canvas,svg,audio,video',
    'form,input,button,select,textarea,[contenteditable],nav,header,footer,aside',
    '[hidden],[aria-hidden=true],[role=navigation],[role=banner],[role=contentinfo]',
    '[role=dialog],[role=menu],rt,rp',
  ].join(',')
  const selection = window.getSelection()
  const excerpt = selection?.toString().trim()
  const selected = !!excerpt
  if (
    selected &&
    (document.activeElement?.closest('input,textarea,[contenteditable]') ||
      selection?.anchorNode?.parentElement?.closest('form,[contenteditable]'))
  )
    return
  const paragraphs: string[] = []
  let line = ''
  function flush() {
    const text = line.replace(/\s+/g, ' ').trim()
    if (text) paragraphs.push(text)
    line = ''
  }
  function visit(node: Node) {
    if (node.nodeType === Node.TEXT_NODE) {
      line += node.textContent ?? ''
      return
    }
    if (!(node instanceof Element) || node.matches(excluded)) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const block = node.tagName === 'BR' || /^(block|list-item|flex|grid|table-row)$/.test(style.display)
    if (block) flush()
    for (const child of node.childNodes) visit(child)
    if (block) flush()
  }
  if (excerpt) {
    for (const text of excerpt.split(/[\r\n]+/)) {
      line = text
      flush()
    }
  } else {
    const root =
      document.querySelector('main article') ??
      document.querySelector('article') ??
      document.querySelector('main,[role=main]') ??
      document.body
    if (root) visit(root)
    flush()
  }
  const title =
    document.title.trim() || document.querySelector('h1')?.textContent?.trim() || location.hostname
  return { title, href: location.href, paragraphs, selected }
}

function articleLine(text: string, i: number) {
  const letters = text.match(/\p{Letter}/gu)?.length ?? 0
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  // A Chinese paragraph may quote a Japanese title. Han characters alone
  // and incidental kana in otherwise unrelated prose are not evidence of Japanese.
  const ja = kana && kana >= letters * 0.08 ? text : ''
  const zh = !ja && han && han >= letters * 0.35 ? text : ''
  return { start: i * 4, end: i * 4 + 4, ja, zh, ...(!ja && !zh && { other: text }) }
}

async function extractArticle(tabId: number): Promise<Lesson> {
  const hint = '请在普通网页上点击 Chrome 工具栏的 NekoYomi 图标后重试，或直接粘贴原文。'
  const [frame] = await browser.scripting
    .executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func: articleText,
    })
    .catch(() => {
      throw new Error(hint)
    })
  const data = frame?.result
  if (!data || videoKey(data.href)) throw new Error(hint)
  if (!data.paragraphs.length) throw new Error('未找到正文，请先选中要学习的文字，或直接粘贴原文。')
  const url = new URL(data.href)
  const fingerprint = JSON.stringify([url.origin, url.pathname, data.selected, data.paragraphs])
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fingerprint))
  const id = 'article:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
  const saved = await db.lessons.get(id)
  const lesson: Lesson = {
    id,
    title: data.title + (data.selected ? ' · 选段' : ''),
    source: 'article',
    lines: saved?.lines ?? data.paragraphs.map(articleLine),
    updated: Date.now(),
  }
  if (saved?.source === 'translated') lesson.source = 'translated'
  return lesson
}

// Both the side panel and its reader can notice the same episode change.
// Serialize downloads across extension documents. A recently finished request
// (including a missing track) is reused by the other view without a second fetch.
async function loadVideo(target: Target, force: boolean, signal: AbortSignal, onSearch: () => void) {
  const { tabId, key } = target
  const slot = 'nekoyomi:source:' + tabId
  return navigator.locks.request(slot, { signal }, async (): Promise<Source | undefined> => {
    signal.throwIfAborted()
    const cached = await db.lessons.get(key)
    if (!force) {
      const recent = (await browser.storage.session.get(slot))[slot] as
        { key: string; title: string; error: string; at: number } | undefined
      const warning = recent?.key === key && recent.at > Date.now() - 30000 ? recent : undefined
      if (cached && cached.source !== 'whisper' && (isReader || cached.updated > Date.now() - 30000))
        return {
          lesson: cached,
          tabId,
          error: warning && cached.updated <= warning.at ? warning.error : undefined,
        }
      if ((!cached || cached.source === 'whisper') && warning)
        return { lesson: { ...initialVideo(target), title: warning.title }, tabId, error: warning.error }
    }
    const native = await extractVideo(tabId, key)
    signal.throwIfAborted()
    if (native.id !== key) throw new Error('当前视频已切换，请重新读取。')
    const video = await resolveSubtitles(native, cached, force, signal, onSearch)
    signal.throwIfAborted()
    const tab = await browser.tabs.get(tabId)
    if ((await activeVideoKey(tabId, tab.url ?? '')) !== key) throw new Error('当前视频已切换，请重新读取。')
    const lesson = await saveVideo(video, cached, signal)
    if (video.error)
      await browser.storage.session.set({
        [slot]: { key, title: video.title, error: video.error, at: Date.now() },
      })
    else await browser.storage.session.remove(slot)
    return { lesson, tabId, error: video.error }
  })
}

export function useSource(readerTab?: number) {
  const [source, set] = useState<Source>({ lesson: isExtension && isPanel ? free : sample, busy: true })
  const ticket = useRef(0)
  const current = useRef<Target | undefined>(undefined)
  const loading = useRef<AbortController | undefined>(undefined)
  const retried = useRef<Target | undefined>(undefined)
  const studyTab = useRef<number | undefined>(undefined)
  const shared = useLiveQuery(() => db.lessons.get(source.lesson.id), [source.lesson.id])

  const connect = useCallback(async (target: Target, force = false) => {
    const seq = ++ticket.current
    loading.current?.abort()
    const controller = new AbortController()
    loading.current = controller
    const initial = { lesson: initialVideo(target), tabId: target.tabId }
    set({ ...initial, busy: true })
    try {
      const result = await loadVideo(target, force, controller.signal, () => {
        if (seq === ticket.current) set({ ...initial, busy: true, status: '正在匹配 AJATT 日语字幕…' })
      })
      if (result && seq === ticket.current) set(result)
    } catch (e) {
      if (seq === ticket.current && !controller.signal.aborted) set({ ...initial, error: message(e) })
    }
  }, [])

  useEffect(() => {
    let stopped = false
    function showStored(id: string | null) {
      const seq = ++ticket.current
      if (!id || id === sample.id) {
        set({ lesson: sample })
        return
      }
      // Keep the chat mounted when moving between two views of one lesson.
      set((prev) => (prev.lesson.id === id ? { lesson: prev.lesson } : { lesson: free, busy: true }))
      void db.lessons
        .get(id)
        .then((lesson) => {
          if (ticket.current === seq) set({ lesson: lesson ?? free })
        })
        .catch((error) => {
          if (ticket.current === seq) set({ lesson: free, error: message(error) })
        })
    }
    if (!isExtension || (!isPanel && !isReader) || (isPanel && params.has('lesson'))) {
      showStored(params.get('lesson'))
      return () => {
        ticket.current++
      }
    }
    if (isReader && readerTab == null) return
    let last = '',
      running = false
    async function refresh() {
      if (stopped || running) return
      running = true
      try {
        // Readers stay pinned to the verified parent tab, even while another
        // video is playing in a different tab. Only chat follows the active tab.
        const tab =
          readerTab != null
            ? await browser.tabs.get(readerTab)
            : (await browser.tabs.query({ active: true, currentWindow: true }))[0]
        if (stopped) return
        const url = tab?.url ?? ''
        const tabId = tab?.id
        const study = isStudyUrl(url)
        const ownId = study ? new URL(url).searchParams.get('lesson') || sample.id : undefined
        const video = videoKey(url)
        if (video && tab?.status === 'loading') {
          // Mounting the reader iframe can put the same top-level tab back
          // into "loading". Do not discard its conversation or an in-flight answer.
          const live = current.current
          if (live && live.tabId === tabId && videoKey(live.url) === video) return
          const pending = tabId + '/loading/' + video
          if (last !== pending) {
            loading.current?.abort()
            last = pending
            ticket.current++
            current.current = undefined
            studyTab.current = undefined
            set({ lesson: free, busy: true })
          }
          return
        }
        const key = tabId != null && video ? await activeVideoKey(tabId, url) : undefined
        if (stopped) return
        const uid = tabId + (key ? '/video/' + key : ownId ? '/study/' + ownId : '/free/' + url)
        if (uid === last) return
        last = uid
        studyTab.current = study ? tabId : undefined
        if (key && tabId != null) {
          current.current = { tabId, key, url }
          void connect(current.current)
        } else {
          loading.current?.abort()
          current.current = undefined
          if (ownId) showStored(ownId)
          else {
            ticket.current++
            const ordinary = !url || /^https?:/.test(url)
            set({ lesson: free, articleTab: ordinary ? tabId : undefined })
          }
        }
      } catch (e) {
        if (!stopped) {
          loading.current?.abort()
          last = ''
          ticket.current++
          current.current = undefined
          studyTab.current = undefined
          set({ lesson: free, error: message(e) })
        }
      } finally {
        running = false
      }
    }
    void refresh()
    // Bilibili can change episodes without changing the season URL.
    const timer = setInterval(refresh, 1000)
    if (isPanel) browser.tabs.onActivated.addListener(refresh)
    browser.tabs.onUpdated.addListener(refresh)
    return () => {
      stopped = true
      loading.current?.abort()
      ticket.current++
      clearInterval(timer)
      if (isPanel) browser.tabs.onActivated.removeListener(refresh)
      browser.tabs.onUpdated.removeListener(refresh)
    }
  }, [connect, readerTab])

  // Do not let a cached miss hide a late native Japanese track. The panel
  // and reader share the saved lesson, and each can retry at most once.
  useEffect(() => {
    const target = current.current
    if (
      !target?.key.startsWith('yt:') ||
      target.key !== source.lesson.id ||
      source.busy ||
      !source.error ||
      retried.current === target ||
      source.lesson.lines.some((l) => l.ja) ||
      shared?.lines.some((l) => l.ja)
    )
      return
    let stopped = false
    void browser.scripting
      .executeScript({
        target: { tabId: target.tabId },
        world: 'MAIN',
        func: waitForCaptions,
        args: [target.key.slice(3)],
      })
      .then(([frame]) => {
        if (stopped || current.current !== target || !frame?.result) return
        retried.current = target
        void connect(target, true)
      })
      .catch(() => {})
    return () => {
      stopped = true
    }
  }, [connect, source, shared])

  function choose(lesson: Lesson) {
    const live = current.current
    if (live && live.key !== lesson.id) {
      // A different lesson must not seek or replace the current Bilibili video.
      openStudy(lesson.id)
      if (isReader) return
    }
    const seq = ++ticket.current
    if (isPanel && studyTab.current != null) {
      void selectInStudy(studyTab.current, lesson.id).catch((e) => {
        if (seq === ticket.current) set({ lesson, error: message(e) })
      })
    } else if (isPanel && params.has('lesson')) {
      const url = new URL(location.href)
      url.searchParams.set('lesson', lesson.id)
      history.replaceState(null, '', url)
    } else if (!isPanel && !isReader) {
      history.replaceState(null, '', studyUrl(lesson.id, 'study'))
    }
    set({ lesson, tabId: live?.key === lesson.id ? live.tabId : undefined })
  }
  function update(lesson: Lesson) {
    set((prev) => (prev.lesson.id === lesson.id ? { ...prev, lesson } : prev))
  }
  async function readArticle() {
    const tabId = source.articleTab
    if (tabId == null) throw new Error('请在普通网页上打开侧栏，或直接粘贴原文。')
    const seq = ticket.current
    const lesson = await extractArticle(tabId)
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (seq !== ticket.current || tab?.id !== tabId) throw new Error('当前页面已切换，请重新读取。')
    await db.lessons.put(lesson)
    if (seq === ticket.current) set({ lesson, articleTab: tabId })
  }
  const newer =
    !source.busy &&
    shared?.id === source.lesson.id &&
    shared.updated > source.lesson.updated &&
    !(source.tabId != null && shared.source === 'whisper')
  return {
    ...source,
    ...(newer && { lesson: shared, error: undefined }),
    choose,
    update,
    readArticle,
    canReadArticle: source.articleTab != null,
    live: current.current,
    reload: () => current.current && connect(current.current, true),
  }
}

export function openVideo(url = 'https://www.bilibili.com/anime/') {
  if (!isExtension) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  // Opening a panel needs an immediate user gesture in the current window.
  if (!isPanel) void browser.sidePanel.open({ windowId: browser.windows.WINDOW_ID_CURRENT }).catch(() => {})
  void browser.tabs.create({ url })
}
