import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, Check, Plus, Sparkles, X } from 'lucide-react'
import { toRomaji, type Token } from './japanese'
import { VocabularyContext, type CardSelection } from './JapaneseText'
import { hasReadings } from './japanese/card-readings'
import { explain } from './ai'
import { db, learn, markKnown, type Gloss, type Word as WordRecord } from './db'
import { DeleteEntry } from './DeleteEntry'
import { sampleWord } from './sample-words'
import { requestChatGpt } from './native'
import { Dialog, Explanation, Loader, Speech } from './ui'
import { message } from './useSource'

export type Selection = { token: Token; line: number; quote: string }

// A single dictionary dialog keeps the card mounted, including when a learner
// follows a second word inside the first definition's example.
export function VocabularyProvider({ children, settings }: { children: ReactNode; settings: () => void }) {
  const [trail, setTrail] = useState<CardSelection[]>([])
  const rows = useLiveQuery(() => db.words.toArray(), [])
  const vocabulary = useMemo(
    () => ({
      words: new Map(rows?.map((w) => [w.key, w])),
      lookup: (next: CardSelection) =>
        setTrail((prev) => {
          const index = prev.findIndex(
            ({ token, quote, lessonId }) =>
              lessonId === next.lessonId &&
              token.key === next.token.key &&
              token.text === next.token.text &&
              quote === next.quote,
          )
          return index < 0 ? [...prev, next] : prev.slice(0, index + 1)
        }),
    }),
    [rows],
  )
  const active = trail.at(-1)
  const close = () => setTrail([])
  return (
    <VocabularyContext.Provider value={vocabulary}>
      {children}
      {active && (
        <Dialog className="word-dialog" title="例句查词" onClose={close}>
          <Word
            key={trail.length}
            title={active.title}
            lessonId={active.lessonId}
            selection={active}
            demo={!!sampleWord(active.token.key!, active.quote)}
            record={vocabulary.words.get(active.token.key!)}
            settings={settings}
            back={trail.length > 1 ? () => setTrail((prev) => prev.slice(0, -1)) : undefined}
            close={close}
          />
        </Dialog>
      )}
    </VocabularyContext.Provider>
  )
}

export function Word({
  selection,
  title,
  lessonId,
  demo,
  record,
  close,
  back,
  settings,
}: {
  selection: Pick<Selection, 'token' | 'quote'>
  title: string
  lessonId?: string
  demo: boolean
  record?: WordRecord
  close: () => void
  back?: () => void
  settings: () => void
}) {
  const { token, quote } = selection
  const key = token.key!
  const learning = record?.status === 'learning'
  const known = record?.status === 'read'
  const panel = useRef<HTMLElement>(null)
  const [word, setWord] = useState<Gloss | undefined>(() => (demo ? sampleWord(key, quote) : undefined))
  const [error, setError] = useState('')
  const [refresh, request] = useState(0)
  const [busy, setBusy] = useState(!word)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    async function lookup() {
      const id = JSON.stringify([key, token.text, quote])
      if (!refresh) {
        const saved = await db.lookups.get(id)
        if (signal.aborted) return
        if (saved && hasReadings(saved.gloss)) {
          setWord(saved.gloss)
          return
        }
        if (demo && sampleWord(key, quote)) return
      }
      const gloss = await explain(requestChatGpt, token, quote, signal)
      if (signal.aborted) return
      setWord(gloss)
      await db.lookups.put({ id, gloss })
    }
    setError('')
    setBusy(true)
    void lookup()
      .catch((e) => {
        if (!signal.aborted) setError(message(e))
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false)
      })
    return () => abort.abort()
  }, [refresh, token, quote, demo, key])

  async function save(action: 'known' | 'learn') {
    if (saving || learning) return
    setSaving(true)
    try {
      if (action === 'known') {
        const marked = await markKnown(key, quote, { title, lessonId })
        if (marked && panel.current) (back ?? close)()
      } else if (word) await learn(key, word, quote, { title, lessonId })
    } catch (e) {
      setError(message(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section ref={panel} className="word-box box" aria-label="词义与用法">
      <div className="row word-header">
        {back && (
          <button className="icon" aria-label="返回上一个词" onClick={back}>
            <ArrowLeft />
          </button>
        )}
        <h2 lang="ja">{word?.written || key}</h2>
        {word && (
          <>
            <span className="romaji" lang="ja-Latn" title={word.kana}>
              {word.romaji || toRomaji(word.kana)}
            </span>
            <Speech key={word.kana} kana={word.kana} />
            <span className="level" title="JLPT 参考等级">
              {word.level}
            </span>
          </>
        )}
        <button className="icon right" aria-label="关闭查词" onClick={close}>
          <X />
        </button>
      </div>
      {word && <Explanation word={word} title={title} lessonId={lessonId} />}
      {busy && <Loader>ChatGPT 正在结合这句台词查词…</Loader>}
      {error && (
        <div className="error">
          {error}{' '}
          <button className="link" onClick={settings}>
            检查设置
          </button>
        </div>
      )}
      <div className="row spread word-actions">
        <button className="soft" disabled={busy} onClick={() => request((n) => n + 1)}>
          <Sparkles />
          {error ? '重新查询' : demo ? '问 ChatGPT' : '重新解释'}
        </button>
        <div className="row">
          {record && <DeleteEntry entry={record} disabled={saving} />}
          {!learning && (
            <button className="soft known" disabled={known || saving} onClick={() => void save('known')}>
              <Check />
              {known ? '已认识' : '认识'}
            </button>
          )}
          {word && (
            <button
              className={learning ? 'learned' : 'primary'}
              disabled={learning || saving}
              onClick={() => void save('learn')}
            >
              {learning ? <Check /> : <Plus />}
              {learning ? '学习中' : '学习单词'}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
