import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Captions,
  CheckCheck,
  ChevronDown,
  LocateFixed,
  RefreshCw,
  Upload,
  Undo2,
  Sparkles,
  MousePointerClick,
  MessageCircleQuestion,
  Pencil,
  X,
} from 'lucide-react'
import { tokenizeLines, type Token } from './japanese'
import { clock, type Lesson, type Line } from './lesson'
import { db, markRead, undoRead, type Word as Record } from './db'
import { Word, type Selection } from './Word'
import { Player, usePlayer } from './Player'
import { SubtitleTiming } from './SubtitleTiming'
import { saveTranslations } from './timing'
import { saveVideoTranslation } from './whisper/transcript'
import { platform } from './video'
import { canProofread } from './youtube/editions'
import { Proofreader } from './youtube/Proofreader'
import { ChineseArticle } from './ChineseArticle'
import { Correction } from './whisper/Correction'
import { translate } from './ai'
import { requestChatGpt, stopSpeech } from './native'
import { JapaneseText, PauseForSpeech } from './JapaneseText'
import { Loader } from './ui'
import { message, type useSource } from './useSource'

const labels = {
  demo: '示例课',
  official: '原生字幕',
  community: 'AJATT 字幕',
  auto: '自动字幕',
  import: '导入材料',
  article: '网页文章',
  translated: '日语译文',
  whisper: '历史转写',
}
const modes = { ja: '日语', both: '双语', zh: '中文' }
type Mode = keyof typeof modes
type Props = {
  source: ReturnType<typeof useSource>
  ask: (quote?: string) => void
  words: Map<string, Record>
  settings: () => void
  library: () => void
  importText: () => void
}
const first = {
  token: { key: '海辺', text: '海辺', lemma: '海辺' },
  line: 0,
  quote: '海辺の駅で、君に出会った。',
}

function useTokens(lesson: Lesson) {
  const text = useMemo(() => JSON.stringify(lesson.lines.map((l) => l.ja)), [lesson.lines])
  const [result, set] = useState<{ text: string; tokens: Token[][] }>()
  useEffect(() => {
    let stopped = false
    if (lesson.lines.some((l) => l.ja)) {
      void tokenizeLines(JSON.parse(text)).then((tokens) => {
        if (!stopped) set({ text, tokens })
      })
    }
    return () => {
      stopped = true
    }
  }, [text])
  return result?.text === text ? result.tokens : undefined
}

export function Study({ source, words, settings, library, importText, ask }: Props) {
  const { lesson, tabId } = source
  const { lines, title } = lesson
  const demo = lesson.source === 'demo'
  const article = lesson.id.startsWith('article:')
  const preference = 'mode:' + lesson.id
  const [mode, setMode] = useState<Mode>(() => {
    const saved = sessionStorage.getItem(preference)
    return saved === 'both' || saved === 'zh' || saved === 'ja' ? saved : demo ? 'both' : 'ja'
  })
  const [follow, setFollow] = useState(true)
  const [selection, select] = useState<Selection | undefined>(demo && mode !== 'zh' ? first : undefined)
  const [sheet, show] = useState(false)
  const [undo, setUndo] = useState<{ batch: string; count: number }>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState('')
  const [editing, edit] = useState<Line>()
  const abort = useRef<AbortController | undefined>(undefined)
  const scroll = useRef<HTMLDivElement>(null)
  const tokens = useTokens(lesson)
  const player = usePlayer(lesson, tabId)
  const pause = useCallback(() => player.command('pause'), [lesson.id, tabId, demo])
  const keys = useMemo(
    () => new Set(tokens?.flatMap((row) => row.flatMap((t) => (t.key ? [t.key] : [])))),
    [tokens],
  )
  const { unseen, learning } = useMemo(() => {
    let unseen = 0,
      learning = 0
    for (const key of keys) {
      const word = words.get(key)
      if (!word) unseen++
      else if (word.status === 'learning') learning++
    }
    return { unseen, learning }
  }, [keys, words])
  const active = player.active
  const hasJa = lines.some((l) => !!l.ja)
  const missingJa = mode !== 'zh' && lines.some((l) => !l.ja)
  const missingZh = mode === 'both' && lines.some((l) => !l.zh)
  const target = missingJa ? 'ja' : missingZh ? 'zh' : null
  const scrolled = useRef(0)
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => {
    if (selection && lines[selection.line]?.ja !== selection.quote) {
      select(undefined)
      show(false)
    }
  }, [lines, selection])
  useEffect(() => {
    const el = scroll.current
    if (!el || !follow) return
    const row = el.querySelector<HTMLElement>('[data-active="true"]')
    if (!row) return
    const y = row.offsetTop
    if (y < el.scrollTop + 30 || y + row.offsetHeight > el.scrollTop + el.clientHeight - 48)
      el.scrollTo({ top: Math.max(0, y - el.clientHeight * 0.28), behavior: 'smooth' })
  }, [active, mode, follow, tokens])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        select(undefined)
        show(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  async function fill(lang: 'ja' | 'zh') {
    const controller = new AbortController()
    abort.current = controller
    setError('')
    setWorking('正在请求 ChatGPT…')
    try {
      await translate(requestChatGpt, lesson, lang, controller.signal, async (next, done, total) => {
        if (lesson.source === 'community' && lesson.community && lang === 'zh')
          next = await saveTranslations(lesson, next)
        else if (lesson.url) next = await saveVideoTranslation(lesson, next)
        else await db.lessons.put(next)
        if (controller.signal.aborted) return
        source.update(next)
        setWorking('已翻译 ' + done + ' / ' + total + ' 句')
      })
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e))
    } finally {
      setWorking('')
    }
  }
  function lookup(token: Token, index: number) {
    stopSpeech()
    if (tabId != null || demo) void player.command('pause')
    select({ token, line: index, quote: lines[index]!.ja })
    show(true)
  }
  function setReading(next: Mode) {
    setMode(next)
    sessionStorage.setItem(preference, next)
    show(false)
    setError('')
    if (next === 'zh') select(undefined)
  }
  // Playback polls frequently. Keep all subtitle DOM stable between line changes.
  const rows = useMemo(
    () =>
      mode === 'zh'
        ? null
        : lines.map((line, i) => (
            <div key={i} className="line" data-active={i === active}>
              <button
                className="timestamp"
                title={article ? '定位到这一段' : '从这一句播放'}
                onClick={() => {
                  setFollow(true)
                  void player.seek(line.start, true)
                }}
              >
                {article ? i + 1 : clock(line.start)}
              </button>
              <div className="text">
                {line.ja && (
                  <p lang="ja">
                    <JapaneseText
                      text={line.ja}
                      tokens={tokens?.[i]}
                      selectedKey={selection?.line === i ? selection.token.key : undefined}
                      onWord={(token) => lookup(token, i)}
                    />
                  </p>
                )}
                {mode !== 'ja' && line.zh && <p className="zh">{line.zh}</p>}
                {mode === 'ja' && !line.ja && line.zh && <p className="zh">{line.zh}</p>}
                {!line.ja && !line.zh && line.other && <p>{line.other}</p>}
              </div>
              <div className={lesson.source === 'whisper' ? 'line-tools' : 'right'}>
                <button
                  className="icon ask-line"
                  title="引用这句提问"
                  onClick={() => {
                    if (tabId != null || demo) void player.command('pause')
                    ask(line.ja || line.zh || line.other)
                  }}
                >
                  <MessageCircleQuestion />
                </button>
                {lesson.source === 'whisper' && (
                  <button
                    type="button"
                    className="icon ask-line"
                    title="修改这句转写"
                    onClick={() => {
                      if (tabId != null) void player.command('pause')
                      setFollow(false)
                      edit(line)
                    }}
                  >
                    <Pencil />
                  </button>
                )}
              </div>
            </div>
          )),
    [
      lines,
      mode,
      active,
      tokens,
      selection,
      words,
      player.loop,
      tabId,
      player.duration,
      article,
      lesson.source,
    ],
  )
  const word = selection && (
    <Word
      key={JSON.stringify([selection.token.key, selection.quote, selection.token.text])}
      title={title}
      lessonId={lesson.id}
      demo={demo}
      selection={selection}
      record={words.get(selection.token.key!)}
      settings={settings}
      close={() => {
        select(undefined)
        show(false)
      }}
    />
  )
  const titleBox = (
    <div className="row lesson-title">
      <button className="title-button" title={title} onClick={library}>
        <h1>{title}</h1>
        <ChevronDown />
      </button>
      {!source.busy &&
        lines.length > 0 &&
        (lesson.source === 'community' && lesson.community ? (
          <SubtitleTiming
            key={JSON.stringify([lesson.community.folder, lesson.community.file])}
            lesson={lesson}
            tabId={tabId}
            selected={selection?.line ?? player.active}
            update={source.update}
          />
        ) : canProofread(lesson) ? (
          <Proofreader lesson={lesson} update={source.update} disabled={!!working} />
        ) : (
          <span className="tag">
            {lesson.source === 'official' ? platform(lesson.id) + ' 字幕' : labels[lesson.source]}
          </span>
        ))}
      {source.live && (
        <button className="icon right" title="重新读取字幕" onClick={source.reload}>
          <RefreshCw />
        </button>
      )}
    </div>
  )
  return (
    <PauseForSpeech.Provider value={tabId != null || demo ? pause : undefined}>
      <main className="study">
        <div className="media">
          {titleBox}
          {(mode !== 'zh' || demo || player.live) && (
            <Player lesson={lesson} player={player} reading={mode === 'zh'} />
          )}
          <div className={'lookup' + (word && sheet ? ' sheet' : '')}>
            {word && sheet && (
              <button
                className="scrim"
                onClick={() => {
                  select(undefined)
                  show(false)
                }}
                aria-label="收起查词"
              />
            )}
            {word || (
              <div className="lookup-tip box">
                <MousePointerClick />
                <b>{mode === 'zh' ? '中文阅读模式' : '点击日语单词查词'}</b>
                <p>
                  {mode === 'zh' ? '切换到日语或双语模式即可查词。' : '结合当前台词查看释义、用法和例句。'}
                </p>
              </div>
            )}
          </div>
        </div>
        <section className="transcript box">
          <div className="row toolbar">
            <div className="row transcript-title">
              <Captions />
              <h2>{mode === 'zh' ? '文章' : article ? '正文' : '字幕'}</h2>
            </div>
            <div className="segments">
              {(Object.keys(modes) as Mode[]).map((m) => (
                <button key={m} aria-pressed={mode === m} onClick={() => setReading(m)}>
                  {modes[m]}
                </button>
              ))}
            </div>
            {!article && mode !== 'zh' && (
              <button
                title={follow ? '关闭字幕跟随' : '开启字幕跟随'}
                aria-pressed={follow}
                className="icon follow"
                onClick={() => setFollow(!follow)}
              >
                <LocateFixed />
              </button>
            )}
          </div>
          {source.busy ? (
            <div className="empty">
              <Loader>{source.status || '正在读取 ' + platform(lesson.id) + ' 字幕…'}</Loader>
            </div>
          ) : !lines.length ? (
            <div className="empty">
              <Captions />
              <h2>暂时没有字幕</h2>
              <p>{source.error}</p>
              <button className="primary" onClick={importText}>
                <Upload />
                导入字幕
              </button>
              <button className="link" onClick={source.reload}>
                重新读取
              </button>
            </div>
          ) : (
            <>
              {source.error && (
                <div className="notice">
                  {hasJa && '正在阅读本地缓存。'}
                  {source.error}
                </div>
              )}
              {(working || target || error) && (
                <div className="notice">
                  {working ? (
                    <div className="row spread">
                      <Loader>{working}</Loader>
                      <button className="icon" title="停止翻译" onClick={() => abort.current?.abort()}>
                        <X />
                      </button>
                    </div>
                  ) : (
                    target && (
                      <div className="row spread" style={{ flexWrap: 'wrap' }}>
                        <span>
                          {target === 'ja'
                            ? '缺少日语原文'
                            : article
                              ? '部分段落缺少中文'
                              : '部分台词缺少中文'}
                        </span>
                        <button className="link" onClick={() => void fill(target)}>
                          <Sparkles />
                          {target === 'ja' ? '生成日语译文' : '翻译成中文'}
                        </button>
                      </div>
                    )
                  )}
                  {error && (
                    <div className="error">
                      {error}{' '}
                      <button className="link" onClick={settings}>
                        检查设置
                      </button>
                    </div>
                  )}
                </div>
              )}
              {mode === 'zh' ? (
                <ChineseArticle
                  lesson={lesson}
                  disabled={!!working}
                  settings={settings}
                  ask={(text) => {
                    if (tabId != null || demo) void player.command('pause')
                    ask(text)
                  }}
                />
              ) : (
                <div
                  ref={scroll}
                  className={'lines mode-' + mode}
                  onWheel={(e) => {
                    if (Math.abs(e.deltaY) > 1 && player.state.playing) setFollow(false)
                  }}
                  onTouchStart={(e) => {
                    scrolled.current = e.touches[0]?.clientY ?? 0
                  }}
                  onTouchMove={(e) => {
                    if (Math.abs((e.touches[0]?.clientY ?? 0) - scrolled.current) > 10) setFollow(false)
                  }}
                >
                  {rows}
                </div>
              )}
              {hasJa && mode !== 'zh' && (
                <footer className="read row spread">
                  {undo && undo.count > 0 ? (
                    <button
                      className="link"
                      onClick={() => void undoRead(undo.batch).then(() => setUndo(undefined))}
                    >
                      <Undo2 />
                      撤销已读 · {undo.count}
                    </button>
                  ) : (
                    <div className="legend">
                      <span>
                        <i />
                        未读 {unseen}
                      </span>
                      <span>
                        <i />
                        学习中 {learning}
                      </span>
                    </div>
                  )}
                  <button
                    className="read-button"
                    disabled={!tokens || unseen === 0 || !!working}
                    onClick={() =>
                      tokens &&
                      void markRead(tokens, lesson)
                        .then(setUndo)
                        .catch((e) => setError(message(e)))
                    }
                  >
                    <CheckCheck />
                    {!tokens ? '分词中…' : unseen ? 'Mark all as read' : '全部已读'}
                  </button>
                </footer>
              )}
            </>
          )}
        </section>
        {editing && (
          <Correction
            lessonId={lesson.id}
            line={editing}
            update={source.update}
            close={() => edit(undefined)}
          />
        )}
      </main>
    </PauseForSpeech.Provider>
  )
}
