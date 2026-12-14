import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { LoaderCircle, Square, Volume2 } from 'lucide-react'
import type { Word } from './db'
import { tokenizeLines, type Token } from './japanese'
import { sentences } from './japanese/sentences'
import { speakSentence, stopSpeech } from './native'

export const PauseForSpeech = createContext<(() => Promise<void>) | undefined>(undefined)

export type CardSelection = { token: Token; quote: string; title: string; lessonId?: string }
export const VocabularyContext = createContext<{
  words: Map<string, Word>
  lookup: (selection: CardSelection) => void
} | null>(null)

export function useVocabulary() {
  const value = useContext(VocabularyContext)
  if (!value) throw new Error('缺少单词记录')
  return value
}

export function CardSentence({
  text,
  romaji,
  title,
  lessonId,
}: {
  text: string
  romaji?: string
  title: string
  lessonId?: string
}) {
  const { lookup } = useVocabulary()
  const pause = useContext(PauseForSpeech)
  const [result, setResult] = useState<{ text: string; tokens?: Token[] }>()
  useEffect(() => {
    let current = true
    void tokenizeLines([text]).then(([tokens]) => {
      if (current) setResult({ text, tokens })
    })
    return () => {
      current = false
    }
  }, [text])
  return (
    <>
      <p lang="ja">
        <JapaneseText
          text={text}
          tokens={result?.text === text ? result.tokens : undefined}
          onWord={(token, quote) => {
            stopSpeech()
            window.speechSynthesis?.cancel()
            void pause?.()
            lookup({ token, quote: quote.trim(), title, lessonId })
          }}
        />
      </p>
      {romaji && (
        <p className="romaji" lang="ja-Latn">
          {romaji}
        </p>
      )}
    </>
  )
}

function SentenceButton({ text }: { text: string }) {
  const pause = useContext(PauseForSpeech)
  const current = useRef<AbortController | undefined>(undefined)
  const [state, setState] = useState<'loading' | 'playing' | 'idle'>('idle')
  const [error, setError] = useState('')
  useEffect(
    () => () => {
      if (current.current) stopSpeech(current.current)
    },
    [],
  )
  async function toggle() {
    if (current.current) {
      stopSpeech(current.current)
      return
    }
    const controller = new AbortController()
    current.current = controller
    setError('')
    setState('loading')
    try {
      await speakSentence(text, controller, () => setState('playing'), pause)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '微软朗读失败，请重试。')
    } finally {
      current.current = undefined
      setState('idle')
    }
  }
  const title = state === 'loading' ? '取消朗读' : state === 'playing' ? '停止朗读' : '用微软语音朗读这句'
  return (
    <>
      <button
        type="button"
        className="sentence-speech"
        aria-label={title}
        title={title}
        data-state={state}
        onClick={toggle}
      >
        {state === 'loading' ? (
          <LoaderCircle className="spin" />
        ) : state === 'playing' ? (
          <Square fill="currentColor" />
        ) : (
          <Volume2 />
        )}
      </button>
      {error && (
        <small role="alert" className="sentence-error" lang="zh">
          {error}
        </small>
      )}
    </>
  )
}

const punctuation = /^[。、！？?!」』）】”’"]+$/u
export function JapaneseText({
  text,
  tokens,
  selectedKey,
  onWord,
}: {
  text: string
  tokens?: Token[]
  selectedKey?: string
  onWord?: (token: Token, sentence: string) => void
}) {
  const { words } = useVocabulary()
  const parts = useMemo(() => sentences(text, tokens), [text, tokens])
  return parts.map((part, i) => {
    // Keep punctuation with the preceding word, and the speaker with the
    // final word. A stable last element also survives the tokenizer loading.
    const groups: { token: Token; suffix: string }[] = []
    for (const token of part.tokens) {
      const prior = groups.at(-1)
      if (prior?.token.key && !token.key && punctuation.test(token.text)) prior.suffix += token.text
      else groups.push({ token, suffix: '' })
    }
    return (
      <Fragment key={i}>
        {groups.map(({ token, suffix }, j) => {
          const last = j === groups.length - 1
          const word =
            token.key && onWord ? (
              <button
                type="button"
                data-state={words.get(token.key)?.status ?? 'new'}
                className={token.key === selectedKey ? 'token selected' : 'token'}
                onClick={() => onWord(token, part.text)}
              >
                {token.text}
              </button>
            ) : (
              token.text
            )
          if (!last && !suffix) return <Fragment key={j}>{word}</Fragment>
          return (
            <span key={last ? 'end' : j} className={token.key ? 'jp-ending' : undefined}>
              {word}
              {suffix}
              {last && /[\p{L}\p{N}]/u.test(part.text) && <SentenceButton key={part.text} text={part.text} />}
            </span>
          )
        })}
      </Fragment>
    )
  })
}
