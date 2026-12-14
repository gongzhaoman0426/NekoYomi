import { useEffect, useState } from 'react'
import { BookOpen, ChevronDown, Search } from 'lucide-react'
import type { Grade } from 'ts-fsrs'
import { nextReview } from './db'
import { availableAt, dailyShuffle, type ReviewPlan } from './review-queue'
import { useReviewCard } from './useReviewCard'
import { CardSentence } from './JapaneseText'
import { gradeGrammar, type GrammarCard } from './grammar'
import { DeleteEntry } from './DeleteEntry'
import './grammar.css'

const ratings = ['忘了', '困难', '记得', '简单']
function interval(ms: number) {
  if (ms < 3600000) return Math.max(1, Math.round(ms / 60000)) + ' 分钟'
  if (ms < 86400000) return Math.round(ms / 3600000) + ' 小时'
  return Math.round(ms / 86400000) + ' 天'
}

function Explanation({ card }: { card: GrammarCard }) {
  return (
    <div className="grammar-answer">
      <h3>{card.meaning}</h3>
      <dl>
        <dt>接续</dt>
        <dd>{card.formation}</dd>
        <dt>用法</dt>
        <dd>{card.usage}</dd>
      </dl>
      <div className="example">
        <CardSentence
          title={card.title}
          lessonId={card.lessonId}
          text={card.example}
          romaji={card.exampleRomaji}
        />
        <p>{card.exampleZh}</p>
      </div>
    </div>
  )
}

function Browse({ cards, now }: { cards: GrammarCard[]; now: Date }) {
  const [query, search] = useState('')
  const [expanded, expand] = useState('')
  const [limit, setLimit] = useState(60)
  const text = query.trim().normalize('NFKC')
  const matches = cards
    .filter((c) =>
      [c.pattern, c.meaning, c.level, c.title, c.quote, ...(c.aliases ?? [])].some((s) =>
        s.normalize('NFKC').includes(text),
      ),
    )
    .sort((a, b) => b.added - a.added)

  return (
    <>
      <label className="search grammar-search">
        <Search />
        <input value={query} onChange={(e) => search(e.target.value)} placeholder="搜索句型、释义或材料" />
      </label>
      {matches.length ? (
        <section className="box words">
          {matches.slice(0, limit).map((card) => (
            <article key={card.id}>
              <div className="entry-row">
                <button
                  className="entry"
                  aria-expanded={expanded === card.id}
                  onClick={() => expand(expanded === card.id ? '' : card.id)}
                >
                  <b lang="ja">{card.pattern}</b>
                  <span>{card.meaning}</span>
                  <ChevronDown className="right" />
                </button>
                <DeleteEntry entry={card} list />
              </div>
              {expanded === card.id && (
                <div className="details">
                  <div className="row">
                    <span className="level">{card.level}</span>
                    <small>
                      {availableAt(card) <= now.getTime()
                        ? '待复习'
                        : '下次复习在 ' + new Date(availableAt(card)).toLocaleString('zh-CN')}
                    </small>
                  </div>
                  <div className="quote">
                    <CardSentence
                      title={card.title}
                      lessonId={card.lessonId}
                      text={card.quote}
                      romaji={card.quoteRomaji}
                    />
                    <p>{card.translation}</p>
                    <small>{card.title}</small>
                  </div>
                  <Explanation card={card} />
                </div>
              )}
            </article>
          ))}
          {matches.length > limit && (
            <button className="soft full" onClick={() => setLimit(limit + 60)}>
              显示更多
            </button>
          )}
        </section>
      ) : (
        <p className="empty">没有找到匹配的语法卡</p>
      )}
    </>
  )
}

function Practice({ plan, now, go }: { plan: ReviewPlan<GrammarCard>; now: Date; go: () => void }) {
  const { due, next, newToday } = plan
  const [revealed, reveal] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const [error, setError] = useState('')
  const card = useReviewCard(dailyShuffle(due, now))
  const back = !!card && revealed === card.id

  async function rate(grade: Grade) {
    if (!card || !back || busy) return
    setBusy(true)
    setError('')
    try {
      if (await gradeGrammar(card, grade)) setDone((value) => value + 1)
      reveal('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能保存评分，请重试。')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        document.querySelector('dialog[open], .chat-drawer') ||
        !card ||
        e.repeat ||
        e.isComposing ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.defaultPrevented ||
        (e.target instanceof HTMLElement &&
          e.target.closest('textarea, input, [contenteditable], .delete-entry'))
      )
        return
      if (!back && e.code === 'Space') {
        if (e.target instanceof HTMLElement && e.target.closest('.token, .sentence-speech')) return
        e.preventDefault()
        reveal(card.id)
      }
      if (back && /^[1-4]$/.test(e.key)) void rate(Number(e.key) as Grade)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  if (!card)
    return (
      <div className="empty">
        <img src="/neko.svg" width="62" alt="" />
        <h2>{newToday && !done ? '暂无到期卡片' : '本轮语法复习已完成'}</h2>
        {next && (
          <p>
            下次复习在{' '}
            {next.toLocaleString('zh-CN', {
              month: 'numeric',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
        )}
        <button className="primary" onClick={go}>
          去对话
        </button>
      </div>
    )

  return (
    <section className="box flash grammar-flash" key={card.id}>
      <div className="row muted review-heading">
        <BookOpen />
        <span className="level">{card.level}</span>
        <span className="right">
          已复习 {done} 张 · 剩余 {due.length} 张
        </span>
        <DeleteEntry entry={card} disabled={busy} />
      </div>
      <div className="grammar-prompt">
        <h2 lang="ja">{card.pattern}</h2>
        <CardSentence
          title={card.title}
          lessonId={card.lessonId}
          text={card.quote}
          romaji={card.quoteRomaji}
        />
        {back && <p className="muted">{card.translation}</p>}
        <small>{card.title}</small>
      </div>
      {back ? (
        <div className="back">
          <Explanation card={card} />
          <div className="ratings">
            {ratings.map((label, i) => {
              const grade = (i + 1) as Grade
              return (
                <button key={grade} disabled={busy} onClick={() => void rate(grade)}>
                  {label}
                  <small>{interval(nextReview(card, grade, now).due.getTime() - now.getTime())}</small>
                </button>
              )
            })}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <button className="primary full" onClick={() => reveal(card.id)}>
          显示答案
        </button>
      )}
    </section>
  )
}

export function GrammarReview({
  cards,
  now,
  plan,
  go,
}: {
  cards: GrammarCard[]
  now: Date
  plan: ReviewPlan<GrammarCard>
  go: () => void
}) {
  const [browse, showAll] = useState(false)
  if (!cards.length)
    return (
      <div className="empty">
        <img src="/neko.svg" width="62" alt="" />
        <h2>还没有语法卡</h2>
        <p>在侧栏请 ChatGPT 总结当前材料的语法并制卡，确认后就能在这里复习。</p>
        <button className="primary" onClick={go}>
          去对话
        </button>
      </div>
    )
  return (
    <section className="grammar-deck" aria-label="语法牌组">
      <div className="segments card-filter">
        <button aria-pressed={!browse} onClick={() => showAll(false)}>
          待复习 {plan.due.length}
        </button>
        <button aria-pressed={browse} onClick={() => showAll(true)}>
          全部语法 {cards.length}
        </button>
      </div>
      {browse ? <Browse cards={cards} now={now} /> : <Practice plan={plan} now={now} go={go} />}
    </section>
  )
}
