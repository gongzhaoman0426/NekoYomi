import { useEffect, useRef, useState } from 'react'
import { Play, Pause, SkipBack, SkipForward, Repeat1, Volume2, VolumeX, ExternalLink } from 'lucide-react'
import type { Playback } from './bilibili'
import { controlVideo, platform } from './video'
import { clock, currentLine, type Lesson } from './lesson'
import { message, openVideo } from './useSource'
import { stopSpeech } from './native'
import { JapaneseText } from './JapaneseText'

export function usePlayer(lesson: Lesson, tabId?: number) {
  const demo = lesson.source === 'demo'
  const audio = useRef<HTMLAudioElement>(null)
  const [state, setState] = useState<Playback>({ time: 0, duration: 0, playing: false })
  const [error, setError] = useState('')
  const [loop, setLoop] = useState<number>()
  const [mute, setMute] = useState(false)
  const live = tabId != null
  const duration = state.duration || lesson.lines.at(-1)?.end || 0
  const active = currentLine(lesson.lines, state.time)
  useEffect(() => {
    if (state.playing) stopSpeech()
  }, [state.playing])
  // The same index can point at a different sentence after resegmentation.
  useEffect(() => setLoop(undefined), [lesson.proofread?.active])
  useEffect(() => {
    if (tabId == null) return
    let stopped = false,
      running = false
    async function sync() {
      if (stopped || running || document.hidden) return
      running = true
      try {
        const next = await controlVideo(tabId!, lesson.id, 'state')
        if (!stopped) setState(next)
      } catch {
        /* The site may still be mounting its player. */
      } finally {
        running = false
      }
    }
    void sync()
    const timer = setInterval(sync, 300)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [tabId, lesson.id])
  function syncAudio() {
    const el = audio.current
    if (el) setState({ time: el.currentTime, duration: el.duration, playing: !el.paused })
  }
  async function command(action: 'toggle' | 'pause' | 'play' | 'seek', seconds = 0) {
    if (action !== 'pause') stopSpeech()
    setError('')
    try {
      if (tabId != null) {
        setState(await controlVideo(tabId, lesson.id, action, seconds))
        return
      }
      const el = audio.current
      if (!el) {
        if (action === 'seek') setState((s) => ({ ...s, time: seconds }))
        return
      }
      if (action === 'seek') el.currentTime = seconds
      else if (action === 'pause' || (action === 'toggle' && !el.paused)) el.pause()
      else await el.play()
      syncAudio()
    } catch (e) {
      setError(message(e))
    }
  }
  async function seek(t: number, play = false) {
    const time = Math.max(0, Math.min(t, duration))
    if (loop != null) setLoop(currentLine(lesson.lines, time))
    await command('seek', time)
    if (play) await command('play')
  }
  useEffect(() => {
    if (loop == null || !state.playing) return
    const line = lesson.lines[loop]
    if (line && state.time >= line.end - 0.08) void command('seek', line.start)
  }, [loop, state.time, state.playing])
  const toggleLoop = () => {
    if (loop != null) {
      setLoop(undefined)
      return
    }
    setLoop(active)
    void seek(lesson.lines[active]?.start ?? 0, true)
  }
  return {
    demo,
    live,
    active,
    command,
    seek,
    state,
    duration,
    error,
    loop,
    toggleLoop,
    mute,
    setMute,
    audio: demo ? (
      <audio
        ref={audio}
        src="/station.mp3"
        muted={mute}
        preload="metadata"
        onTimeUpdate={syncAudio}
        onLoadedMetadata={syncAudio}
        onPlay={syncAudio}
        onPause={syncAudio}
        onEnded={() => {
          if (loop != null) void seek(lesson.lines[loop]?.start ?? 0, true)
        }}
      />
    ) : null,
  }
}
export function Player({
  player: p,
  lesson,
  reading,
}: {
  player: ReturnType<typeof usePlayer>
  lesson: Lesson
  reading: boolean
}) {
  const {
    state: { time, playing },
    active,
    duration,
  } = p
  const article = lesson.id.startsWith('article:')
  const move = (offset: number) => void p.seek(lesson.lines[active + offset]!.start, true)
  if (!p.demo && !p.live)
    return (
      <div className="local box">
        <div className="row spread">
          <span>
            第 {active + 1} {article ? '段' : '句'}
          </span>
          <span>{article ? '共 ' + lesson.lines.length + ' 段' : clock(time)}</span>
        </div>
        <p lang={reading ? 'zh' : 'ja'}>
          {reading ? (
            lesson.lines[active]?.zh || '等待中文译文'
          ) : lesson.lines[active]?.ja ? (
            <JapaneseText text={lesson.lines[active]!.ja} />
          ) : (
            lesson.lines[active]?.zh || lesson.lines[active]?.other
          )}
        </p>
        {lesson.url && (
          <button className="soft" onClick={() => openVideo(lesson.url)}>
            <ExternalLink />
            回到 {platform(lesson.id)} 播放
          </button>
        )}
      </div>
    )
  return (
    <>
      <div className={p.demo ? 'player demo' : 'player'}>
        {p.audio}
        {p.demo && (
          <button
            className="art"
            onClick={() => void p.command('toggle')}
            aria-label={playing ? '暂停示例' : '播放示例'}
          >
            <img alt="站台旁的橘白猫和海边列车" src="/station.png" />
          </button>
        )}
        <div className="controls">
          <input
            aria-label="播放进度"
            type="range"
            step="0.01"
            min="0"
            max={duration || 1}
            value={time}
            style={{
              background:
                'linear-gradient(to right,var(--accent) ' +
                (duration ? (time * 100) / duration : 0) +
                '%,var(--track) 0)',
            }}
            onChange={(e) => void p.seek(e.currentTarget.valueAsNumber)}
          />
          <div className="row">
            <button className="icon" title="上一句" disabled={!active} onClick={() => move(-1)}>
              <SkipBack fill="currentColor" />
            </button>
            <button
              className="icon toggle"
              aria-label={playing ? '暂停' : '播放'}
              onClick={() => void p.command('toggle')}
            >
              {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <button
              className="icon"
              title="下一句"
              disabled={active >= lesson.lines.length - 1}
              onClick={() => move(1)}
            >
              <SkipForward fill="currentColor" />
            </button>
            <span className="clock">
              {clock(time)} <span>/ {clock(duration)}</span>
            </span>
            <button
              className="icon right"
              title="单句循环"
              aria-pressed={p.loop != null}
              disabled={!lesson.lines.length}
              onClick={p.toggleLoop}
            >
              <Repeat1 />
            </button>
            {p.demo && (
              <button
                className="icon"
                title={p.mute ? '取消静音' : '静音'}
                onClick={() => p.setMute(!p.mute)}
              >
                {p.mute ? <VolumeX /> : <Volume2 />}
              </button>
            )}
          </div>
        </div>
      </div>
      {p.error && <p className="error">{p.error}</p>}
    </>
  )
}
