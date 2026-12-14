import { activeVideoKey, type Cue } from '../bilibili'
import { clock, type Lesson } from '../lesson'
import { checkWhisper, whisper } from '../native'
import { capturePlayback } from './capture'
import { episodeAudio } from './episode'
import { repairRanges, saveTranscript, videoCues } from './transcript'

type Job = {
  tabId: number
  lesson: Lesson
  mode: 'episode' | 'playback' | 'repair'
  signal: AbortSignal
  stop: AbortSignal
  status: (message: string) => void
}

export async function transcribeVideo({ tabId, lesson, mode, signal, stop, status }: Job) {
  async function verify() {
    signal.throwIfAborted()
    const tab = await browser.tabs.get(tabId)
    if (!tab.active || (await activeVideoKey(tabId, tab.url ?? '')) !== lesson.id)
      throw new Error('当前视频已切换，已停止转写。')
    signal.throwIfAborted()
  }

  return navigator.locks.request('nekoyomi:whisper:' + lesson.id, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error('本集正在另一个窗口转写。')
    await verify()
    await checkWhisper(mode === 'playback' ? 'pcm' : 'dash', signal)
    await verify()
    if (mode === 'playback' && stop.aborted) return
    const ranges = mode === 'repair' ? repairRanges(lesson) : undefined
    if (ranges && !ranges.length) throw new Error('当前字幕没有需要修复的重复片段。')
    const replace = mode !== 'playback' && lesson.source === 'whisper' ? (ranges ?? 'all') : undefined
    let saved: Lesson | undefined
    async function save(cues: Cue[]) {
      await verify()
      saved = await saveTranscript(lesson, cues, mode === 'playback' ? mode : 'episode', signal, replace)
    }
    if (mode !== 'playback') {
      status('正在读取本集音轨…')
      const audio = await episodeAudio(tabId, lesson.id, signal)
      await verify()
      status('正在检测人声…')
      const cues = await whisper(
        'dash',
        audio,
        signal,
        (percent) => status((ranges ? '正在修复重复 · ' : '正在转写日语 · ') + percent + '%'),
        ranges,
      )
      await save(cues)
    } else {
      await capturePlayback(
        tabId,
        signal,
        async (chunk) => {
          await verify()
          status('正在识别 ' + clock(chunk.start) + ' – ' + clock(chunk.end))
          const cues = videoCues(await whisper('pcm', chunk.pcm, signal), chunk)
          if (cues.length) await save(cues)
          else status('这段未识别到台词，请确认能听到日语原声。')
        },
        status,
        stop,
      )
    }
    if (!saved) throw new Error('没有识别到新台词，已保留原有字幕。')
    return saved
  })
}
