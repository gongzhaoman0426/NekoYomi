import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, LoaderCircle, Volume2, X } from 'lucide-react'
import { speak, stopSpeech } from './native'
import type { Gloss } from './db'
import { CardSentence } from './JapaneseText'

type DialogProps = {
  title: string
  children: ReactNode
  onClose: () => void
}

export function Dialog({ title, children, onClose, className }: DialogProps & { className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}

export function Modal({ title, children, onClose }: DialogProps) {
  return (
    <Dialog title={title} onClose={onClose}>
      <section className="modal-body">
        <div className="row spread">
          <h2>{title}</h2>
          <button className="icon" aria-label="关闭" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </Dialog>
  )
}

export function YouTubeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
      <rect x="1" y="4.5" width="22" height="15" rx="4.5" fill="currentColor" stroke="none" />
      <path d="M10 8.5v7l6-3.5z" fill="white" stroke="none" />
    </svg>
  )
}

export function BiliIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="2.2"
    >
      <rect x="2" y="6" width="20" height="15" rx="4" />
      <path d="m7 2 4 4m6-4-4 4m-5 6v3m8-3v3" />
    </svg>
  )
}

export function Loader({ children }: { children: ReactNode }) {
  return (
    <div className="row muted">
      <LoaderCircle className="spin" />
      {children}
    </div>
  )
}

export function Speech({ kana, auto = false }: { kana: string; auto?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [fallback, setFallback] = useState('')
  const counter = useRef(0)
  const owner = useRef<AbortController | undefined>(undefined)
  async function play() {
    const id = ++counter.current
    owner.current = new AbortController()
    setBusy(true)
    setFallback('')
    window.speechSynthesis?.cancel()
    try {
      await speak(kana, owner.current)
    } catch {
      if (id !== counter.current) return
      const failed = () => {
        if (id === counter.current) setFallback('发音失败，请检查设置')
      }
      if (!window.speechSynthesis) return failed()
      const utterance = new SpeechSynthesisUtterance(kana)
      utterance.lang = 'ja-JP'
      utterance.rate = 0.86
      utterance.onerror = ({ error }) => {
        if (error !== 'canceled' && error !== 'interrupted') failed()
      }
      speechSynthesis.speak(utterance)
      setFallback('系统发音')
    } finally {
      if (id === counter.current) setBusy(false)
    }
  }
  useEffect(() => {
    if (auto) void play()
    return () => {
      counter.current++
      if (owner.current) stopSpeech(owner.current)
      window.speechSynthesis?.cancel()
    }
  }, [kana, auto])
  return (
    <span className="speech">
      <button
        className="icon speak"
        onClick={play}
        disabled={busy}
        aria-label="播放发音"
        title="微软日语发音"
      >
        {busy ? <LoaderCircle className="spin" /> : auto ? <AudioLines /> : <Volume2 />}
      </button>
      {fallback && <small title="未能播放微软语音">{fallback}</small>}
    </span>
  )
}

export function Explanation({ word, title, lessonId }: { word: Gloss; title: string; lessonId?: string }) {
  return (
    <div className="explanation">
      <div className="row definition">
        <span className="tag">{word.pos}</span>
        <b>{word.meaning}</b>
      </div>
      <p>{word.usage}</p>
      <div className="example">
        <CardSentence text={word.example} romaji={word.exampleRomaji} title={title} lessonId={lessonId} />
        <p>{word.translation}</p>
      </div>
    </div>
  )
}
