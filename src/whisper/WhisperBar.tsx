import { useEffect, useMemo, useRef, useState } from 'react'
import { AudioLines, BookOpen, LoaderCircle, Square, X } from 'lucide-react'
import { clock, type Lesson } from '../lesson'
import { Modal } from '../ui'
import { message } from '../useSource'
import { canTranscribe, repairRanges } from './transcript'
import { transcribeVideo } from './job'
import './whisper.css'

type Job = {
  mode: 'episode' | 'playback' | 'repair'
  controller: AbortController
  stop: AbortController
}

type Props = {
  lesson: Lesson
  tabId: number
  reading: boolean
  read: () => void
}

export function WhisperBar({ lesson, tabId, reading, read }: Props) {
  const active = useRef<Job | undefined>(undefined)
  const [status, report] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState<Job['mode']>()
  const [finishing, finish] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [notice, setNotice] = useState('')
  const recognized = lesson.source === 'whisper'
  const episode = /^ep[1-9]\d*$/.test(lesson.id)
  const eligible = canTranscribe(lesson)
  const ranges = useMemo(() => (episode ? repairRanges(lesson) : []), [lesson, episode])

  useEffect(() => {
    const cancel = () => {
      active.current?.controller.abort()
      active.current = undefined
    }
    window.addEventListener('pagehide', cancel)
    return () => {
      window.removeEventListener('pagehide', cancel)
      cancel()
    }
  }, [])

  useEffect(() => {
    if (!eligible && !recognized) active.current?.controller.abort()
  }, [eligible, recognized])

  async function start(mode: Job['mode']) {
    if (active.current) return
    setConfirm(false)
    setNotice('')
    const job = { mode, controller: new AbortController(), stop: new AbortController() }
    const { signal } = job.controller
    active.current = job
    setBusy(mode)
    finish(false)
    fail('')
    report('正在检查本机 Whisper…')
    try {
      const result = await transcribeVideo({
        mode,
        lesson,
        tabId,
        signal,
        stop: job.stop.signal,
        status: (value) => {
          if (!signal.aborted && active.current === job) report(value)
        },
      })
      if (mode === 'repair' && result && !signal.aborted) setNotice('已重新识别重复片段，其余台词已保留。')
    } catch (e) {
      if (!signal.aborted) fail(message(e))
    } finally {
      if (active.current === job) {
        active.current = undefined
        setBusy(undefined)
        finish(false)
        report('')
      }
    }
  }

  function stop() {
    const task = active.current
    if (task?.mode === 'playback' && !task.stop.signal.aborted) {
      finish(true)
      task.stop.abort()
    } else task?.controller.abort()
  }

  if (!eligible && !recognized) return null
  return (
    <section className="whisper" aria-label="Whisper 日语转写">
      <div className="whisper-row">
        <div className="whisper-title" role="status">
          {busy ? <LoaderCircle className="spin" /> : <AudioLines />}
          <span>
            {busy
              ? finishing
                ? '正在处理最后一段…'
                : status
              : recognized
                ? 'Whisper · ' + lesson.lines.length + ' 句'
                : '本机 Whisper'}
          </span>
        </div>
        {busy ? (
          <button type="button" className="whisper-stop" onClick={stop}>
            <Square />
            {busy === 'playback' && !finishing ? '结束并保存' : '取消'}
          </button>
        ) : (
          <div className="whisper-actions">
            {episode && (
              <button
                type="button"
                className={recognized ? '' : 'whisper-main'}
                onClick={() => (recognized ? setConfirm(true) : void start('episode'))}
              >
                {recognized ? '重新转写' : '整集转写'}
              </button>
            )}
            {eligible && (
              <button type="button" onClick={() => void start('playback')}>
                {recognized ? '继续转写' : '边播边转'}
              </button>
            )}
            {recognized && !eligible && !reading && (
              <button type="button" onClick={read}>
                <BookOpen />
                阅读字幕
              </button>
            )}
          </div>
        )}
      </div>
      {!busy && ranges.length > 0 && (
        <div className="whisper-row whisper-warning">
          <span>
            检测到重复台词 · {clock(ranges[0]!.start)} – {clock(ranges[0]!.end)}
            {ranges.length > 1 && ' 等 ' + ranges.length + ' 处'}
          </span>
          <button type="button" className="whisper-main" onClick={() => void start('repair')}>
            修复重复
          </button>
        </div>
      )}
      {!!notice && !busy && <small role="status">{notice}</small>}
      {error ? (
        <div role="alert" className="whisper-error">
          <span>{error}</span>
          <button type="button" onClick={() => fail('')} aria-label="关闭转写提示">
            <X />
          </button>
        </div>
      ) : busy === 'playback' ? (
        <small>
          {recognized
            ? '已保存 ' + lesson.lines.length + ' 句，点顶部书本查看。'
            : '仅采集当前标签页声音，按播放位置分段保存。'}
        </small>
      ) : busy ? (
        <small>可暂停播放。请保持侧栏打开，切换视频将取消转写。</small>
      ) : (
        eligible && (
          <small>
            {recognized
              ? '已按播放时间保存片段，可继续补录。'
              : '识别日语原声。边播边转会采集此标签页的声音。'}
          </small>
        )
      )}
      {confirm && (
        <Modal title="重新转写整集？" onClose={() => setConfirm(false)}>
          <p>
            识别成功后会替换本集的日语转写和手动修改。保留原始中文轨、学习卡和对话。取消或失败会保留旧字幕。
          </p>
          <div className="row right">
            <button type="button" className="soft" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button type="button" className="primary" onClick={() => void start('episode')}>
              开始重新转写
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
