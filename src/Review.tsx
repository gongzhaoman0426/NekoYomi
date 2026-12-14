import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Check, ChevronDown, Headphones, Layers, Search } from 'lucide-react'
import type { Grade } from 'ts-fsrs'
import { gradeCard, learn, nextReview, retire, type Review, type Word } from './db'
import { orderWords, schedule, type ReviewPlan } from './review-queue'
import { useReviewCard } from './useReviewCard'
import { CardSentence } from './JapaneseText'
import { Speech, Explanation } from './ui'
import { DeleteEntry, DeleteSourceWords } from './DeleteEntry'
import { indexWords } from './word-sources'
import { message } from './useSource'

const ratings = ['忘了', '困难', '记得', '简单']
function interval(ms: number) {
  if (ms < 3600000) return Math.max(1, Math.round(ms / 60000)) + ' 分钟'
  if (ms < 86400000) return Math.round(ms / 3600000) + ' 小时'
  return Math.round(ms / 86400000) + ' 天'
}

function Empty({ title, detail, go }: { title: string; detail: string; go: () => void }) {
  return (
    <div className="empty">
      <img src="/neko.svg" width="62" alt="" />
      <h2>{title}</h2>
      <p>{detail}</p>
      <button className="primary" onClick={go}>
        回到字幕学习
      </button>
    </div>
  )
}

export function Reviews({
  words,
  cards,
  plan,
  now,
  go,
}: {
  words: Map<string, Word>
  cards: Review[]
  plan: ReviewPlan<Review>
  now: Date
  go: () => void
}) {
  const [filter, choose] = useState('all')
  const [revealed, reveal] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const { due } = plan
  const selected =
    filter === 'all'
      ? plan
      : schedule(
          cards.filter((c) => c.kind === filter),
          now,
        )
  const { queue, heldUntil } = orderWords(selected.due, cards, now)
  const card = useReviewCard(queue)
  const record = card && words.get(card.key)
  const word = record?.gloss
  const back = card && revealed === card.id
  const later = selected.next
  async function rate(grade: Grade) {
    if (!card || busy) return
    setBusy(true)
    setError('')
    try {
      if (await gradeCard(card, grade)) setDone((d) => d + 1)
      reveal('')
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open],.chat-drawer') || !card || e.repeat) return
      if (e.target instanceof HTMLElement && e.target.closest('.delete-entry')) return
      if (!back && e.code === 'Space') {
        e.preventDefault()
        reveal(card.id)
      }
      if (back && /^[1-4]$/.test(e.key)) void rate(Number(e.key) as Grade)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return (
    <>
      <div className="segments card-filter">
        {[
          ['all', '全部'],
          ['written', '日文'],
          ['romaji', '听音'],
        ].map(([id, name]) => (
          <button
            key={id}
            aria-pressed={filter === id}
            onClick={() => {
              choose(id!)
              reveal('')
            }}
          >
            {name} {due.filter((c) => id === 'all' || c.kind === id).length}
          </button>
        ))}
      </div>
      {card && word && record ? (
        <section className="box flash" key={card.id}>
          <div className="row muted review-heading">
            {card.kind === 'written' ? <BookOpen /> : <Headphones />}
            {card.kind === 'written' ? '日文识义' : '听音辨词'}
            <span className="right">
              已复习 {done} 张 · 剩余 {queue.length} 张
            </span>
            <DeleteEntry entry={record} disabled={busy} />
          </div>
          <div className="question">
            <h1 lang="ja">{card.kind === 'written' ? word.written : word.romaji}</h1>
            <Speech key={card.id} kana={word.kana} auto />
          </div>
          {back ? (
            <div className="back">
              <div className="row">
                <h2 lang="ja">{word.written}</h2>
                <span>
                  {word.kana} · {word.romaji}
                </span>
                <span className="level">{word.level}</span>
              </div>
              <Explanation word={word} title={record.title} lessonId={record.lessonId} />
              <div className="quote">
                <CardSentence
                  text={record.quote}
                  romaji={word.quoteRomaji}
                  title={record.title}
                  lessonId={record.lessonId}
                />
                <small>{record.title}</small>
              </div>
              <div className="ratings">
                {ratings.map((label, i) => {
                  const grade = (i + 1) as Grade
                  const time = new Date()
                  return (
                    <button key={grade} disabled={busy} onClick={() => void rate(grade)}>
                      {label}
                      <small>{interval(nextReview(card, grade, time).due.getTime() - time.getTime())}</small>
                    </button>
                  )
                })}
              </div>
              {error && <p className="error">{error}</p>}
            </div>
          ) : (
            <button className="primary full" onClick={() => reveal(card.id)}>
              显示答案
            </button>
          )}
        </section>
      ) : heldUntil ? (
        <Empty
          go={go}
          title="同一个词，稍后再练"
          detail={`刚复习过这个词的另一张卡。先练其他单词，或等 ${interval(heldUntil.getTime() - now.getTime())} 再继续。`}
        />
      ) : (
        <Empty
          go={go}
          title={!cards.length ? '还没有复习卡' : selected.newToday && !done ? '暂无到期卡片' : '本轮已完成'}
          detail={
            later
              ? '下次复习在 ' +
                later.toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : '在日语字幕中点击单词，选择「学习单词」即可生成两张卡片。'
          }
        />
      )}
    </>
  )
}

export function Vocabulary({
  words,
  go,
  review,
}: {
  words: Map<string, Word>
  go: () => void
  review: () => void
}) {
  const [tab, setTab] = useState('learning')
  const [search, query] = useState('')
  const [expanded, expand] = useState('')
  const [sourceKey, setSourceKey] = useState('')
  const [deleted, setDeleted] = useState(0)
  const [limit, setLimit] = useState(80)
  const { all, sources } = useMemo(() => indexWords(words.values()), [words])
  const source = sources.get(sourceKey)
  const scoped = source?.words ?? all
  const list = scoped.filter(
    (w) =>
      w.status === tab &&
      [w.key, w.gloss?.kana, w.gloss?.meaning, w.gloss?.romaji].some((v) => v?.includes(search.trim())),
  )
  function chooseSource(key: string) {
    const group = sources.get(key)
    setSourceKey(key)
    if (group && !group.words.some((word) => word.status === tab)) setTab(group.words[0]!.status)
    query('')
    expand('')
    setLimit(80)
    setDeleted(0)
  }
  useEffect(() => {
    if (sourceKey && !source) setSourceKey('')
  }, [sourceKey, source])
  useEffect(() => {
    if (!deleted) return
    const timer = setTimeout(() => setDeleted(0), 4000)
    return () => clearTimeout(timer)
  }, [deleted])
  return (
    <main className="narrow">
      <div className="row spread page-title">
        <h1>单词本</h1>
        <button className="primary" onClick={review}>
          <Layers />
          去复习
        </button>
      </div>
      <div className="row book-filter">
        <div className="row word-sources">
          <label className="row">
            单词来源
            <select
              aria-label="单词来源"
              title={source?.label}
              value={source?.key ?? ''}
              onChange={(event) => chooseSource(event.target.value)}
            >
              <option value="">全部来源</option>
              {[...sources.values()].map((group) => (
                <option key={group.key} value={group.key}>
                  {group.label}（{group.words.length} 词）
                </option>
              ))}
            </select>
          </label>
          <DeleteSourceWords
            source={source}
            onDeleted={(count) => {
              chooseSource('')
              setDeleted(count)
            }}
          />
        </div>
        {deleted > 0 && (
          <p className="row source-deleted" role="status">
            <Check />
            已删除 {deleted} 个单词
          </p>
        )}
        <div className="segments">
          {['learning', 'read'].map((s) => (
            <button key={s} aria-pressed={tab === s} onClick={() => setTab(s)}>
              {s === 'learning' ? '学习中' : '已读'} {scoped.filter((w) => w.status === s).length}
            </button>
          ))}
        </div>
        <label className="search">
          <Search />
          <input value={search} onChange={(e) => query(e.target.value)} placeholder="搜索单词或释义" />
        </label>
      </div>
      {list.length ? (
        <section className="box words">
          {list.slice(0, limit).map((w) => {
            const g = w.gloss
            return (
              <article key={w.key}>
                <div className="entry-row">
                  <button
                    className="entry"
                    onClick={() => expand(expanded === w.key ? '' : w.key)}
                    aria-expanded={expanded === w.key}
                  >
                    <b lang="ja">{w.key}</b>
                    <span className="muted">{g?.kana}</span>
                    <span>{g?.meaning || w.quote}</span>
                    <ChevronDown className="right" />
                  </button>
                  <DeleteEntry entry={w} list />
                </div>
                {expanded === w.key && (
                  <div className="details">
                    {g && (
                      <>
                        <div className="row">
                          <Speech kana={g.kana} />
                          {g.romaji}
                          <span className="level">{g.level}</span>
                        </div>
                        <Explanation word={g} title={w.title} lessonId={w.lessonId} />
                      </>
                    )}
                    <div className="quote">
                      <CardSentence
                        text={w.quote}
                        romaji={g?.quoteRomaji}
                        title={w.title}
                        lessonId={w.lessonId}
                      />
                      <small>{w.title}</small>
                    </div>
                    {g &&
                      (tab === 'learning' ? (
                        <button className="soft" onClick={() => void retire(w.key)}>
                          <Check />
                          已掌握，移出复习
                        </button>
                      ) : (
                        <button
                          className="soft"
                          onClick={() =>
                            void learn(w.key, g, w.quote, { title: w.title, lessonId: w.lessonId })
                          }
                        >
                          重新学习
                        </button>
                      ))}
                  </div>
                )}
              </article>
            )
          })}
          {list.length > limit && (
            <button className="soft full" onClick={() => setLimit((l) => l + 80)}>
              显示更多
            </button>
          )}
        </section>
      ) : (
        <Empty
          go={go}
          title={search ? '没有找到匹配的单词' : tab === 'read' ? '还没有已读词' : '还没有学习中的单词'}
          detail={
            search
              ? '换个关键词试试。'
              : tab === 'read'
                ? '读完后点击字幕底部的 Mark all as read。'
                : '点击字幕中的蓝色单词，查看词义并加入学习。'
          }
        />
      )}
    </main>
  )
}
