import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import { deleteSourceWords, deleteWord, type Word } from './db'
import { deleteGrammar, type GrammarCard } from './grammar'
import type { WordGroup } from './word-sources'
import { Modal } from './ui'
import './delete-entry.css'

type Entry = Word | GrammarCard

function ConfirmDelete({
  title,
  remove,
  close,
  children,
}: {
  title: string
  remove: () => Promise<boolean>
  close: () => void
  children: ReactNode
}) {
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  async function confirm() {
    if (busy) return
    setBusy(true)
    try {
      if (await remove()) close()
      else fail('记录已变更，请关闭窗口后重新选择。')
    } catch {
      fail('未能删除，原有记录已保留，请稍后重试。')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(
    <Modal title={title} onClose={() => !busy && close()}>
      {children}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row right">
        <button type="button" className="soft" disabled={busy} onClick={close}>
          取消
        </button>
        <button
          type="button"
          className="primary delete-confirm"
          disabled={busy}
          onClick={() => void confirm()}
        >
          {busy ? '正在删除…' : '确认删除'}
        </button>
      </div>
    </Modal>,
    document.body,
  )
}

export function DeleteEntry({
  entry,
  disabled = false,
  list = false,
}: {
  entry: Entry
  disabled?: boolean
  list?: boolean
}) {
  // Remember exactly what the user selected while live queries update the page.
  const [target, select] = useState<Entry>()
  const label = 'pattern' in entry ? '删除语法卡' : '删除单词'
  return (
    <>
      <button
        type="button"
        className="icon delete-entry"
        title={label}
        aria-label={list ? label + ' ' + ('pattern' in entry ? entry.pattern : entry.key) : label}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => select(entry)}
      >
        <Trash2 />
      </button>
      {target && (
        <ConfirmDelete
          title={label + '？'}
          close={() => select(undefined)}
          remove={() => ('pattern' in target ? deleteGrammar(target) : deleteWord(target))}
        >
          <p className="delete-summary">
            「<strong lang="ja">{'pattern' in target ? target.pattern : target.key}</strong>」
            {'pattern' in target
              ? '的语法卡和复习进度将被删除。原文和对话会保留，以后可以重新制卡。'
              : target.status === 'learning'
                ? '的日文卡、听音卡和复习进度将一起删除。这个词会在所有材料中恢复蓝色。'
                : '的已读记录将被删除。这个词会在所有材料中恢复蓝色。'}
          </p>
        </ConfirmDelete>
      )}
    </>
  )
}

export function DeleteSourceWords({
  source,
  onDeleted,
}: {
  source?: WordGroup
  onDeleted: (count: number) => void
}) {
  const [target, select] = useState<WordGroup>()
  return (
    <>
      {source && (
        <button
          type="button"
          className="soft delete-source"
          aria-label="删除该来源全部单词"
          aria-haspopup="dialog"
          onClick={() => select(source)}
        >
          <Trash2 />
          删除全部 {source.words.length} 个词
        </button>
      )}
      {target && (
        <ConfirmDelete
          title="删除该来源全部单词？"
          close={() => select(undefined)}
          remove={async () => {
            const removed = await deleteSourceWords(target)
            if (removed) onDeleted(target.words.length)
            return removed
          }}
        >
          <p className="delete-summary">
            将删除「<strong>{target.label}</strong>」的全部 <strong>{target.words.length}</strong> 个词，
            包括学习中 {target.learning} 个、已读 {target.words.length - target.learning}{' '}
            个。搜索条件不影响删除范围。
          </p>
          {!target.lessonId && (
            <p className="legacy-source">旧记录只保存了标题，同名视频的旧词会一起删除。</p>
          )}
          <p>
            这些词会在所有材料中恢复蓝色，相关的日文卡、听音卡和复习进度也会清除。其他来源的词、语法卡和原文会保留。此操作无法撤销。
          </p>
        </ConfirmDelete>
      )}
    </>
  )
}
