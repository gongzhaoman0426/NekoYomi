import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpenText, MessageCircleQuestion, Sparkles, X } from 'lucide-react'
import { articleInput, articleKey, existingParagraphs, writeArticle, type Article } from './article'
import { db } from './db'
import type { Lesson } from './lesson'
import { requestChatGpt } from './native'
import { Loader } from './ui'
import { message } from './useSource'
import './article.css'

type Props = { lesson: Lesson; ask: (text: string) => void; settings: () => void; disabled: boolean }

export function ChineseArticle({ lesson, ask, settings, disabled }: Props) {
  const input = useMemo(() => articleInput(lesson), [lesson])
  const local = useMemo(() => existingParagraphs(lesson), [lesson])
  const [article, setArticle] = useState<Article>()
  const [working, setWorking] = useState(false)
  const [error, fail] = useState('')
  const job = useRef<AbortController | undefined>(undefined)
  const done = article?.done ?? 0
  const paragraphs = done ? article!.paragraphs : local
  const complete = done >= input.length || lesson.source === 'demo'
  const partial = !lesson.chinese?.length && lesson.lines.some((l) => !l.zh)
  useEffect(() => {
    let stopped = false
    setArticle(undefined)
    setWorking(false)
    fail('')
    void articleKey(lesson.id, input)
      .then(async (id) => {
        const saved = await db.articles.get(id)
        if (!stopped) setArticle(saved ?? { id, paragraphs: [], done: 0 })
      })
      .catch((e) => {
        if (!stopped) fail(message(e))
      })
    return () => {
      stopped = true
      job.current?.abort()
    }
  }, [lesson.id, input])
  async function generate() {
    if (!article || working) return
    const task = new AbortController()
    job.current = task
    setWorking(true)
    fail('')
    try {
      await navigator.locks.request('nekoyomi:article:' + article.id, { signal: task.signal }, async () => {
        const saved = (await db.articles.get(article.id)) ?? article
        task.signal.throwIfAborted()
        setArticle(saved)
        await writeArticle(requestChatGpt, input, saved, task.signal, async (next) => {
          task.signal.throwIfAborted()
          await db.articles.put(next)
          if (!task.signal.aborted) setArticle(next)
        })
      })
    } catch (e) {
      if (!task.signal.aborted) fail(message(e))
    } finally {
      if (job.current === task) setWorking(false)
    }
  }
  const generateButton = (
    <button
      className={paragraphs.length ? 'link' : 'primary'}
      disabled={disabled || !article}
      onClick={() => void generate()}
    >
      <Sparkles />
      {done ? '继续生成' : paragraphs.length ? '整理为书面语' : '生成中文文章'}
    </button>
  )
  return (
    <>
      {working ? (
        <div className="article-tools row spread" role="status">
          <Loader>
            正在整理 · 已处理 {done} / {input.length} 条
          </Loader>
          <button className="icon" aria-label="停止生成中文文章" onClick={() => job.current?.abort()}>
            <X />
          </button>
        </div>
      ) : (
        !complete &&
        paragraphs.length > 0 && (
          <div className="article-tools row spread">
            <small>{done ? '文章尚未写完' : partial ? '仅显示已有译文' : '已有中文 · 按段排版'}</small>
            {generateButton}
          </div>
        )
      )}
      {error && (
        <div className="notice error" role="alert">
          {error}{' '}
          <button className="link" onClick={settings}>
            检查设置
          </button>
        </div>
      )}
      {paragraphs.length ? (
        <div className="lines mode-zh article-scroll">
          <article lang="zh-Hans" className="reading-prose" aria-label="中文文章">
            {paragraphs.map((p, i) => (
              <div key={i} className="reading-paragraph">
                <p className="zh">{p}</p>
                <button className="icon" title="引用本段提问" onClick={() => ask(p)}>
                  <MessageCircleQuestion />
                </button>
              </div>
            ))}
          </article>
        </div>
      ) : (
        <div className="empty article-intro">
          <BookOpenText />
          <h2>中文阅读</h2>
          <p>
            用 ChatGPT 将{lesson.url ? '字幕' : '原文'}
            整理为连贯的中文文章，保留情节和细节。双语模式仍可逐句对照。
          </p>
          {!working && generateButton}
        </div>
      )}
    </>
  )
}
