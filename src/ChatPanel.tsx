import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  FileText,
  GalleryVerticalEnd,
  History,
  Languages,
  ListTree,
  MessageCircleQuestion,
  Quote,
  RefreshCw,
  Settings2,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { db } from './db'
import { CardSentence } from './JapaneseText'
import { receiveQuotes } from './ask'
import { grammarQuestion, reply, type ChatMessage } from './chat'
import { answerText, splitSentence } from './chat-sentence'
import { addGrammar, uniqueDrafts, type GrammarDraft } from './grammar'
import { clock, currentLine, type Lesson } from './lesson'
import { controlVideo, platform } from './video'
import { requestChatGpt } from './native'
import { ModelButton } from './ModelSettings'
import { openReader, closeReader, readerOpen } from './reader'
import { message, isExtension, openStudy, openVideo, type useSource } from './useSource'
import { Loader, Modal, YouTubeIcon } from './ui'
import './chat.css'

function subtitleSummary(lesson: Lesson) {
  const name = {
    community: 'AJATT 日语字幕',
    import: '已导入的字幕',
    translated: '日语译文',
    auto: platform(lesson.id) + (lesson.proofread?.active ? ' 校对字幕' : ' 自动字幕'),
    official: platform(lesson.id) + ' 日语字幕',
    whisper: '历史转写',
    article: '文章',
    demo: '示例课',
  }[lesson.source]
  return name + ' · ' + lesson.lines.length + ' 句'
}

type Props = {
  source: ReturnType<typeof useSource>
  settings: () => void
  library: () => void
  importText: () => void
  close?: () => void
  initialQuote?: string
  goTo?: (view: 'study' | 'grammar' | 'review' | 'words') => void
}

// Only tokenize the drafts that have been opened, even in long conversations.
function DraftDetails({ draft: d, lesson, saved }: { draft: GrammarDraft; lesson: Lesson; saved: boolean }) {
  const [expanded, expand] = useState(false)
  return (
    <details onToggle={(event) => expand(event.currentTarget.open)}>
      <summary>
        <div className="row">
          <span className="draft-pattern">
            <b lang="ja">{d.pattern}</b>
            {d.patternRomaji && <span lang="ja-Latn">（{d.patternRomaji}）</span>}
          </span>
          {saved ? <small>已入组</small> : <span className="level">{d.level}</span>}
          <ChevronDown className="right" />
        </div>
        <p>{d.meaning}</p>
      </summary>
      {expanded && (
        <div className="draft-answer">
          <CardSentence title={lesson.title} lessonId={lesson.id} text={d.quote} romaji={d.quoteRomaji} />
          <p>{d.translation}</p>
          <p>
            <b>接续</b> {d.formation}
          </p>
          <p>
            <b>用法</b> {d.usage}
          </p>
          <div className="example">
            <CardSentence
              title={lesson.title}
              lessonId={lesson.id}
              text={d.example}
              romaji={d.exampleRomaji}
            />
            <p>{d.exampleZh}</p>
          </div>
        </div>
      )}
    </details>
  )
}

function Drafts({
  turn,
  lesson,
  deck,
  review,
}: {
  turn: ChatMessage
  lesson: Lesson
  deck: GrammarDraft[]
  review: () => void
}) {
  const [excluded, exclude] = useState<Set<string>>(new Set())
  const [saving, save] = useState(false)
  const [error, setError] = useState('')
  const [notice, show] = useState('')
  useEffect(() => {
    if (!notice) return
    const id = window.setTimeout(() => show(''), 3500)
    return () => clearTimeout(id)
  }, [notice])
  const drafts = turn.drafts ?? []
  const fresh = useMemo(() => uniqueDrafts(drafts, deck), [drafts, deck])
  const chosen = fresh.filter((d) => !excluded.has(d.pattern))
  async function commit() {
    save(true)
    setError('')
    try {
      const count = await addGrammar(chosen, lesson)
      show(count ? '已加入 ' + count + ' 张' : '语法牌组中已存在')
    } catch (e) {
      setError(message(e))
    } finally {
      save(false)
    }
  }
  function toggle(d: GrammarDraft) {
    const next = new Set(excluded)
    if (next.has(d.pattern)) next.delete(d.pattern)
    else next.add(d.pattern)
    exclude(next)
  }
  return (
    <section className="drafts">
      <div className="row spread draft-heading">
        <b>{fresh.length ? '语法卡草稿' : '语法牌组'}</b>
        <button className="link" onClick={review}>
          查看牌组
          <ArrowUpRight />
        </button>
      </div>
      {!!turn.skipped && <small>已过滤 {turn.skipped} 个重复语法点</small>}
      {drafts.map((d) => {
        const saved = !fresh.some((item) => item.pattern === d.pattern)
        return (
          <div className="draft" key={d.pattern}>
            <div>
              {saved ? (
                <Check className="saved" />
              ) : (
                <input
                  type="checkbox"
                  aria-label={'选择 ' + d.pattern}
                  checked={!excluded.has(d.pattern)}
                  onChange={() => toggle(d)}
                />
              )}
            </div>
            <DraftDetails draft={d} lesson={lesson} saved={saved} />
          </div>
        )
      })}
      {fresh.length > 0 && (
        <button className="primary full" disabled={!chosen.length || saving} onClick={() => void commit()}>
          加入语法牌组 · {chosen.length} 张
        </button>
      )}
      {!!notice && (
        <div className="row saved" role="status">
          <Check />
          {notice}
        </div>
      )}
      {!drafts.length && <p className="muted">这次没有需要加入的新语法卡。</p>}
      {error && <p className="error">{error}</p>}
    </section>
  )
}

function Question({ question, quote }: Pick<ChatMessage, 'question' | 'quote'>) {
  return (
    <div className="chat-question">
      {quote && <blockquote>{quote}</blockquote>}
      {question}
    </div>
  )
}

// Markdown soft breaks, hard breaks and separate paragraphs can all represent
// the same three lines. Keep ordinary headings and blockquotes as Markdown.
function blockText(node: ExtraProps['node']): string {
  if (!node) return ''
  if (node.tagName === 'br') return '\n'
  return node.children
    .map((child) => (child.type === 'text' ? child.value : child.type === 'element' ? blockText(child) : ''))
    .join('')
    .trim()
}

const answerComponents: Components = {
  h3({ node, children }) {
    const title = blockText(node).match(/^(.+?)\s*[（(]([\p{sc=Latin}\p{M}\p{P} 0-9]+)[）)]$/u)
    if (
      !title ||
      !/[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u.test(title[1]) ||
      !/\p{sc=Latin}/u.test(title[2])
    )
      return <h3>{children}</h3>
    return (
      <h3 className="grammar-keyword">
        <span lang="ja">{title[1]}</span>
        <span lang="ja-Latn">{title[2]}</span>
      </h3>
    )
  },
  blockquote({ node, children }) {
    const lines = blockText(node)
      .split(/\n+/)
      .map((line) => line.trim())
    const { sentence } = splitSentence(lines.join('\n'))
    if (lines.length !== 3 || !sentence) return <blockquote>{children}</blockquote>
    return (
      <blockquote className="grammar-example">
        <div lang="ja">{sentence.ja}</div>
        <div lang="ja-Latn">{sentence.romaji}</div>
        <div lang="zh-CN">{lines[2]}</div>
      </blockquote>
    )
  },
}

const Answer = memo(function Answer({ text }: { text: string }) {
  const { sentence, explanation } = splitSentence(text)
  return (
    <div className="chat-answer">
      {sentence && (
        <div className="answer-source">
          <div lang="ja">{sentence.ja}</div>
          <div className="quote-reading" lang="ja-Latn">
            {sentence.romaji}
          </div>
        </div>
      )}
      {explanation && (
        <div className="answer-explanation">
          <Markdown
            components={answerComponents}
            remarkPlugins={[remarkGfm]}
            skipHtml
            disallowedElements={['img', 'input', 'a']}
            unwrapDisallowed
          >
            {explanation}
          </Markdown>
        </div>
      )}
    </div>
  )
})

function QuotePicker({
  lesson,
  pick,
  close,
}: {
  lesson: Lesson
  pick: (text: string) => void
  close: () => void
}) {
  const [query, set] = useState('')
  return (
    <Modal title="引用原句" onClose={close}>
      <input placeholder="搜索日文或中文" value={query} onChange={(e) => set(e.target.value)} />
      <div className="quote-picker">
        {lesson.lines.map((line, i) => {
          const text = line.ja || line.zh || line.other
          return (
            text &&
            (text + line.zh).includes(query.trim()) && (
              <button key={i} onClick={() => pick(text)}>
                <small>{lesson.url || lesson.id === 'demo' ? clock(line.start) : i + 1}</small>
                <span>
                  {text}
                  {line.ja && line.zh && <small>{line.zh}</small>}
                </span>
              </button>
            )
          )
        })}
      </div>
    </Modal>
  )
}

export default function ChatPanel({
  source,
  settings,
  library,
  importText,
  close,
  initialQuote,
  goTo,
}: Props) {
  const { lesson, tabId } = source
  const free = lesson.id === 'free'
  const youtube = lesson.id.startsWith('yt:')
  const available = !!lesson.lines.length
  const japanese = lesson.lines.some((l) => l.ja.trim())
  const deck = useLiveQuery(() => db.grammar.toArray(), [])
  const turns = useLiveQuery(
    () => db.messages.where('lessonId').equals(lesson.id).sortBy('created'),
    [lesson.id],
  )
  const [input, setInput] = useState('')
  const [quote, setQuote] = useState(initialQuote)
  const [pending, setPending] = useState<{ question: string; quote?: string }>()
  const [streaming, stream] = useState('')
  const [error, setError] = useState('')
  const [menu, showMenu] = useState(false)
  const [pick, showPicker] = useState(false)
  const [deleting, confirm] = useState(false)
  const [reading, setReading] = useState(false)
  const [switching, wait] = useState(false)
  const [copied, copy] = useState('')
  const abort = useRef<AbortController | undefined>(undefined)
  const field = useRef<HTMLTextAreaElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const menuRef = useRef<HTMLDivElement>(null)
  const hasMessages = !!turns?.length
  const disabled = !!source.busy || !turns
  function view(page: 'study' | 'review' | 'grammar' | 'words') {
    if (goTo) goTo(page)
    else openStudy(lesson.id, page)
  }
  function select(text: string) {
    setQuote(text)
    showPicker(false)
    field.current?.focus()
  }
  useEffect(() => receiveQuotes(lesson.id, select), [lesson.id])
  useEffect(() => () => abort.current?.abort(), [])
  useLayoutEffect(() => {
    if (field.current) {
      field.current.style.height = 'auto'
      field.current.style.height = field.current.scrollHeight + 'px'
    }
  }, [input])
  useLayoutEffect(() => {
    if (follow.current && pane.current) pane.current.scrollTop = pane.current.scrollHeight
  }, [turns, streaming, pending, !!deck])
  useEffect(() => {
    if (!menu) return
    const onOutside = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) showMenu(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showMenu(false)
    }
    document.addEventListener('pointerdown', onOutside)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onOutside)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])
  useEffect(() => {
    if (tabId == null) return
    let live = true
    const sync = () =>
      void readerOpen(tabId)
        .then((status) => {
          if (live) setReading(status)
        })
        .catch(() => {})
    sync()
    const timer = setInterval(sync, 1200)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [tabId])
  async function readArticle() {
    setError('')
    wait(true)
    try {
      await source.readArticle()
    } catch (e) {
      setError(message(e))
    } finally {
      wait(false)
    }
  }
  async function read() {
    if (tabId == null) return view('study')
    setError('')
    wait(true)
    try {
      const opened = await readerOpen(tabId)
      if (opened) await closeReader(tabId)
      else await openReader(tabId)
      setReading(!opened)
    } catch (e) {
      setError(message(e))
    } finally {
      wait(false)
    }
  }

  async function send(text: string, selected?: string, forceCards = false, history = turns) {
    if (!isExtension) {
      setError('当前为本机预览，请在 Chrome 中加载 NekoYomi 扩展后使用 ChatGPT。')
      return
    }
    const question = text.trim() || (selected ? '这句是什么意思？结合语境讲讲它的语法和语气。' : '')
    if (!question || !history || disabled || abort.current) return
    const controller = new AbortController()
    const signal = controller.signal
    abort.current = controller
    setError('')
    setInput('')
    setQuote(undefined)
    stream('')
    follow.current = true
    setPending({ question, quote: selected })
    try {
      const existing = deck ?? (await db.grammar.toArray())
      signal.throwIfAborted()
      const result = await reply(requestChatGpt, {
        lesson,
        question,
        quote: selected,
        history,
        existing,
        forceCards,
        signal,
        onText: stream,
      })
      signal.throwIfAborted()
      await db.messages.add(result)
    } catch (e) {
      if (!signal.aborted) setError(message(e))
      setInput((value) => value || question)
      setQuote((value) => value ?? selected)
    } finally {
      setPending(undefined)
      stream('')
      abort.current = undefined
    }
  }
  async function current() {
    if (tabId == null) {
      showPicker(true)
      return
    }
    try {
      const state = await controlVideo(tabId, lesson.id, 'state')
      const line = lesson.lines[currentLine(lesson.lines, state.time)]
      if (line) select(line.ja || line.zh || line.other || '')
    } catch {
      showPicker(true)
    }
  }
  const readingLabel = reading ? '关闭阅读视图' : '阅读视图'
  function action(fn: () => void) {
    showMenu(false)
    fn()
  }
  return (
    <div className="chat-panel" data-ready={!source.busy}>
      <div className="chat-bar">
        <button className="chat-title" title={lesson.title} onClick={library}>
          <h1>{source.busy ? '正在读取…' : lesson.title}</h1>
          <ChevronDown />
        </button>
        {!free && (
          <button
            className="icon"
            disabled={switching || source.busy}
            title={readingLabel}
            aria-pressed={reading}
            onClick={() => void read()}
          >
            <BookOpen />
          </button>
        )}
        <button className="chat-review" title="复习" onClick={() => view('review')}>
          <GalleryVerticalEnd />
          复习
        </button>
        <div className="chat-options" ref={menuRef}>
          <button className="icon" title="更多选项" aria-expanded={menu} onClick={() => showMenu(!menu)}>
            <Ellipsis />
          </button>
          {menu && (
            <div className="chat-menu box">
              {!free && (
                <button onClick={() => action(read)}>
                  <BookOpen />
                  {readingLabel}
                </button>
              )}
              <button onClick={() => action(() => view('grammar'))}>
                <Languages />
                语法牌组
              </button>
              <button onClick={() => action(library)}>
                <History />
                学习记录
              </button>
              <button onClick={() => action(() => openVideo('https://www.youtube.com/'))}>
                <YouTubeIcon />
                打开 YouTube
              </button>
              {source.canReadArticle && (
                <button disabled={switching || !!pending} onClick={() => action(readArticle)}>
                  <FileText />
                  读取当前网页正文
                </button>
              )}
              <button onClick={() => action(importText)}>
                <Upload />
                导入文章或字幕
              </button>
              {source.live && (
                <button onClick={() => action(source.reload)}>
                  <RefreshCw />
                  重新读取字幕
                </button>
              )}
              <button onClick={() => action(settings)}>
                <Settings2 />
                设置
              </button>
              <button
                className="danger"
                disabled={!hasMessages || !!pending}
                onClick={() => action(() => confirm(true))}
              >
                <Trash2 />
                删除当前对话
              </button>
            </div>
          )}
        </div>
        {close && (
          <button className="icon" title="关闭对话" onClick={close}>
            <X />
          </button>
        )}
      </div>
      {source.error && !source.busy && tabId != null && (hasMessages || pending) && (
        <div className="notice row spread" role="status">
          <span>{source.error}</span>
          <button type="button" className="link" onClick={source.reload}>
            重新读取
          </button>
        </div>
      )}
      <div
        className="chat-flow"
        ref={pane}
        onScroll={(e) => {
          const box = e.currentTarget
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
        }}
      >
        {source.busy ? (
          <div className="empty">
            <Loader>{source.status || '正在读取当前材料…'}</Loader>
          </div>
        ) : !hasMessages && !pending ? (
          <div className="chat-start">
            <img width="57" height="57" src="/neko.svg" alt="" />
            <h2>{free ? '自由对话' : available ? '想从哪里开始？' : '还没有可用的字幕'}</h2>
            <p>
              {free
                ? '直接问日语问题，或打开 B 站、YouTube 视频一起学。'
                : source.error ||
                  (!available
                    ? '导入字幕后可以结合原句提问。'
                    : tabId != null && japanese
                      ? subtitleSummary(lesson)
                      : '可以问一句台词，也可以让 ChatGPT 总结整篇材料。')}
            </p>
            {available ? (
              <div className="starters">
                <button
                  onClick={() =>
                    void send(
                      youtube
                        ? '用自然连贯的中文概括视频内容，结合一句实用的日语口语解释。'
                        : lesson.url
                          ? '用自然连贯的中文讲讲本集的主要人物、剧情和关键转折。'
                          : '用一两段自然连贯的中文概括全文。',
                    )
                  }
                >
                  <ListTree />
                  <span>{youtube ? '总结视频要点' : lesson.url ? '梳理本集剧情' : '概括全文'}</span>
                  <ArrowUpRight />
                </button>
                <button onClick={() => void current()}>
                  <MessageCircleQuestion />
                  <span>{tabId != null ? '引用当前台词提问' : '选一句原文提问'}</span>
                  <ArrowUpRight />
                </button>
                <button onClick={() => void send(grammarQuestion, undefined, true)} disabled={!japanese}>
                  <Languages />
                  <span>总结语法并制卡</span>
                  <ArrowUpRight />
                </button>
              </div>
            ) : (
              <div className="starters">
                {source.canReadArticle && (
                  <button disabled={switching} onClick={() => void readArticle()}>
                    <FileText />
                    <span>读取当前网页正文</span>
                    <ArrowUpRight />
                  </button>
                )}
                <button onClick={importText}>
                  <Upload />
                  <span>导入文章或字幕</span>
                  <ArrowUpRight />
                </button>
                <button onClick={source.live ? source.reload : library}>
                  <BookOpen />
                  <span>{source.live ? '重新读取字幕' : '选择学习材料'}</span>
                  <ArrowUpRight />
                </button>
              </div>
            )}
            {!isExtension && <p>本页可预览界面。请在 Chrome 扩展中使用 ChatGPT 对话和制卡。</p>}
            {available && !japanese && <p>请先在阅读视图生成日语译文，或导入日语原文，再制作语法卡。</p>}
          </div>
        ) : null}
        {turns?.map((turn) => (
          <article className="chat-turn" key={turn.id}>
            <Question quote={turn.quote} question={turn.question} />
            <Answer text={answerText(turn.answer, turn.sentence)} />
            {turn.drafts && deck && (
              <Drafts turn={turn} deck={deck} lesson={lesson} review={() => view('grammar')} />
            )}
            <div className="row chat-reply-actions">
              <button
                title="复制回答"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(answerText(turn.answer, turn.sentence))
                    copy(turn.id)
                    setTimeout(() => copy(''), 1500)
                  } catch {
                    setError('未能访问剪贴板，请选中回答后复制。')
                  }
                }}
              >
                {copied === turn.id ? <Check /> : <Copy />}
                {copied === turn.id ? '已复制' : '复制'}
              </button>
              {japanese && !turn.drafts && (
                <button
                  disabled={!!pending}
                  onClick={() =>
                    void send('根据这条回答，提取原文中的相关语法制卡。', turn.quote, true, [turn])
                  }
                >
                  <Languages />
                  语法制卡
                </button>
              )}
              <button
                title="编辑并重新提问"
                disabled={!!pending}
                onClick={() => {
                  setInput(turn.question)
                  setQuote(turn.quote)
                  field.current?.focus()
                }}
              >
                重新提问
              </button>
            </div>
          </article>
        ))}
        {pending && (
          <article className="chat-turn">
            <Question {...pending} />
            {streaming && <Answer text={streaming} />}
            <Loader>{streaming ? '正在生成…' : 'ChatGPT 正在思考…'}</Loader>
          </article>
        )}
      </div>
      {error && (
        <div role="alert" className="chat-error">
          <span>{error}</span>
          <button className="link" onClick={settings}>
            设置
          </button>
          <button className="icon" onClick={() => setError('')} title="关闭提示">
            <X />
          </button>
        </div>
      )}
      <div className="compose-dock">
        <form
          className="compose"
          onSubmit={(e) => {
            e.preventDefault()
            void send(input, quote)
          }}
        >
          {quote && (
            <div className="row attached">
              <Quote />
              <p>{quote}</p>
              <button type="button" className="icon" onClick={() => setQuote(undefined)} title="移除引用">
                <X />
              </button>
            </div>
          )}
          <textarea
            rows={2}
            ref={field}
            aria-label="学习提问或制卡要求"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={quote ? '针对这句原文提问…' : '输入问题，或描述你想做的语法卡…'}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.nativeEvent.keyCode !== 229
              ) {
                e.preventDefault()
                void send(input, quote)
              }
            }}
          />
          <div className="row compose-bottom">
            {available && (
              <button
                type="button"
                className="compose-tool"
                onClick={() => showPicker(true)}
                title="引用原句"
              >
                <Quote />
                引用
              </button>
            )}
            {japanese && (
              <button
                type="button"
                className="compose-tool"
                disabled={!!pending}
                title="语法制卡"
                onClick={() => {
                  if (input.trim()) void send(input.trim() + '。请结合原文总结相关语法并制卡。', quote, true)
                  else
                    void send(quote ? '请根据选中的原句总结相关语法并制卡。' : grammarQuestion, quote, true)
                }}
              >
                <Languages />
                语法制卡
              </button>
            )}
            {free && source.canReadArticle && hasMessages && (
              <button
                type="button"
                className="compose-tool"
                disabled={switching || !!pending}
                onClick={() => void readArticle()}
              >
                <FileText />
                读取正文
              </button>
            )}
            {!available && (
              <button type="button" className="compose-tool" onClick={importText}>
                <Upload />
                导入材料
              </button>
            )}
            {isExtension && <ModelButton open={settings} />}
            {pending ? (
              <button
                className="send"
                type="button"
                aria-label="停止生成"
                onClick={() => abort.current?.abort()}
              >
                <Square fill="currentColor" />
              </button>
            ) : (
              <button
                type="submit"
                className="send"
                title="发送"
                aria-label="发送"
                disabled={disabled || (!input.trim() && !quote)}
              >
                <ArrowUp />
              </button>
            )}
          </div>
        </form>
      </div>
      {pick && <QuotePicker lesson={lesson} pick={select} close={() => showPicker(false)} />}
      {deleting && (
        <Modal title="删除当前对话？" onClose={() => confirm(false)}>
          <p>将删除这份材料的问答和未保存的草稿，保留已加入牌组的卡片。</p>
          <div className="row spread">
            <button className="soft" onClick={() => confirm(false)}>
              取消
            </button>
            <button
              className="primary"
              onClick={async () => {
                await db.messages.where('lessonId').equals(lesson.id).delete()
                confirm(false)
              }}
            >
              删除对话
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
