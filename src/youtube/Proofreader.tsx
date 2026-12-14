import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { clock, type Lesson } from '../lesson'
import { requestChatGpt } from '../native'
import { Loader, Modal } from '../ui'
import { message } from '../useSource'
import { saveEdition, toggleEdition } from './editions'
import { applyProof, proofread, type Proof } from './proofread'
import './proofreader.css'

type Props = { lesson: Lesson; disabled: boolean; update: (lesson: Lesson) => void }

export function Proofreader({ lesson, disabled, update }: Props) {
  const [open, show] = useState(false)
  const [proof, setProof] = useState<Proof>()
  const [progress, setProgress] = useState('')
  const [saving, save] = useState(false)
  const [error, fail] = useState('')
  const [omitted, omit] = useState(new Set<number>())
  const controller = useRef<AbortController | undefined>(undefined)
  const snapshot = useRef(lesson)
  const active = lesson.proofread?.active
  const base = snapshot.current
  const input = base.proofread?.active ? base.proofread.alternate : base.lines
  const preview = useMemo(() => proof && applyProof(base, proof, omitted), [base, proof, omitted])
  useEffect(() => () => controller.current?.abort(), [])
  function close() {
    if (saving) return
    controller.current?.abort()
    setProgress('')
    setProof(undefined)
    omit(new Set())
    fail('')
    show(false)
  }
  async function start() {
    const task = new AbortController()
    controller.current = task
    fail('')
    try {
      const next = await proofread(requestChatGpt, base, task.signal, (done, total) =>
        setProgress('已校对 ' + done + ' / ' + total + ' 批'),
      )
      if (!task.signal.aborted) setProof(next)
    } catch (e) {
      if (!task.signal.aborted) fail(message(e))
    } finally {
      if (!task.signal.aborted) setProgress('')
    }
  }
  async function commit(toggle: boolean) {
    if (saving) return
    fail('')
    save(true)
    const task = new AbortController()
    controller.current = task
    try {
      const next = toggle ? await toggleEdition(lesson) : await saveEdition(base, preview!, task.signal)
      if (!task.signal.aborted) {
        update(next)
        close()
      }
    } catch (e) {
      if (!task.signal.aborted) {
        fail(message(e))
        show(true)
      }
    } finally {
      save(false)
    }
  }
  return (
    <>
      {lesson.proofread && !active ? (
        <button
          className="link proof-link"
          disabled={disabled || saving}
          onClick={() => {
            snapshot.current = lesson
            show(true)
          }}
        >
          <Sparkles />
          重新校对
        </button>
      ) : (
        <span className={'tag' + (active ? ' proof-badge' : '')}>{active ? '已校对' : '自动字幕'}</span>
      )}
      {lesson.proofread ? (
        <button className="link proof-link" disabled={disabled || saving} onClick={() => void commit(true)}>
          {active ? '查看原字幕' : '查看校对版'}
        </button>
      ) : (
        <button
          className="link proof-link"
          disabled={disabled}
          onClick={() => {
            snapshot.current = lesson
            show(true)
          }}
        >
          <Sparkles />
          AI 校对
        </button>
      )}
      {open && (
        <Modal title="校对日语自动字幕" onClose={close}>
          {base.proofread && <p>应用后会更新旧的校对版。原字幕不变。</p>}
          {proof && preview ? (
            <>
              <div className="row proof-total">
                <strong>{input.length} 条字幕</strong>
                <ArrowRight />
                <strong>{preview.length} 句日语</strong>
              </div>
              {proof.skipped > 0 && <p role="status">有 {proof.skipped} 条无法可靠对齐，已按原字幕保留。</p>}
              {proof.fixes.length > 0 && (
                <section className="proof-changes">
                  <h3>疑似识别错误 · {proof.fixes.length} 处</h3>
                  <p>取消勾选即可保留原词。</p>
                  <div className="proof-checks">
                    {proof.fixes.map(({ line, from, to }, i) => (
                      <label key={i}>
                        <input
                          type="checkbox"
                          checked={!omitted.has(i)}
                          onChange={() => {
                            const next = new Set(omitted)
                            if (!next.delete(i)) next.add(i)
                            omit(next)
                          }}
                        />
                        <span>
                          <span className="row">
                            <small>{clock(preview[line]!.start)}</small>
                            <del lang="ja">{from}</del>
                            <ArrowRight />
                            <b lang="ja">{to}</b>
                          </span>
                          <span lang="ja">{preview[line]!.ja}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </section>
              )}
              <details className="proof-review" open={!proof.fixes.length}>
                <summary>断句预览</summary>
                <div>
                  {preview.map((l, i) => (
                    <p key={i} lang="ja">
                      <small>{clock(l.start)}</small>
                      {l.ja}
                    </p>
                  ))}
                </div>
              </details>
              <p>原字幕和原译文会保留。重新断句后，部分句子可能需要重新翻译。</p>
            </>
          ) : (
            <>
              <p>ChatGPT 会把跨行的半句话接起来，补上标点，并单独列出疑似错词。先预览，再决定是否应用。</p>
              <p>只分批发送本视频的 {input.length} 条日文字幕和停顿信息。校对不听原声，词语建议可能有误。</p>
              {progress && <Loader>{progress}</Loader>}
            </>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row right">
            <button className="soft" disabled={saving} onClick={close}>
              {progress ? '停止校对' : '取消'}
            </button>
            {proof ? (
              <button className="primary" disabled={saving} onClick={() => void commit(false)}>
                应用校对
              </button>
            ) : (
              !progress && (
                <button className="primary" disabled={saving} onClick={() => void start()}>
                  开始校对
                </button>
              )
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
