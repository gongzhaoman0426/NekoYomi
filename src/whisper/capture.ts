import { controlVideo, type Playback } from '../bilibili'

const hz = 16_000
type Clip = { pcm: string; start: number; end: number }

function encode(parts: Int16Array[]) {
  let raw = ''
  for (const part of parts) {
    const bytes = new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
    raw += String.fromCharCode(...bytes)
  }
  return btoa(raw)
}

// Keep video timestamps separate from audio duration, e.g. 2× playback.
// A seek's ambiguous audio interval belongs to neither side of the jump.
export function playbackClips(initial: Playback, emit: (clip: Clip) => void) {
  let prev = initial
  let start = prev.time
  let parts: Int16Array[] = []
  let samples = 0
  function flush() {
    if (samples >= hz / 2 && prev.time > start) emit({ pcm: encode(parts), start, end: prev.time })
    parts = []
    samples = 0
  }
  function step(next: Playback, blocks: Int16Array[]) {
    const count = blocks.reduce((n, block) => n + block.length, 0)
    const elapsed = count / hz
    const delta = next.time - prev.time
    const expected = elapsed * (prev.rate || 1)
    const jumped =
      delta <= 0 ||
      delta > (prev.rate ? expected : elapsed * 3) + 0.25 ||
      (!prev.playing && !next.playing) ||
      elapsed > 2
    if (jumped || count === 0) {
      flush()
    } else {
      if (!samples) start = prev.time
      // Discard idle audio in the polling interval at pause / resume.
      if ((!prev.playing || !next.playing) && delta < expected) {
        const keep = Math.ceil((delta / expected) * blocks.length)
        blocks = next.playing ? blocks.slice(-keep) : blocks.slice(0, keep)
      }
      parts.push(...blocks)
      samples += blocks.reduce((n, block) => n + block.length, 0)
    }
    const rateChanged = prev.rate !== next.rate
    prev = next
    if (!next.playing || rateChanged || samples >= 15 * hz) flush()
  }
  return { step, flush }
}

async function tabAudio(tabId: number, signal: AbortSignal) {
  const invoke = '请在当前视频页点击 Chrome 工具栏的 NekoYomi 图标，再选择「边播边转」。'
  try {
    const id = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId })
    if (!id) throw new Error(invoke)
    signal.throwIfAborted()
    // Never retry without these constraints: an unconstrained input would
    // request the microphone rather than audio from this tab.
    return await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } } as MediaTrackConstraints,
      video: false,
    })
  } catch {
    signal.throwIfAborted()
    throw new Error(invoke)
  }
}

function tick(signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, 240)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

/** Keep capture in the side panel that obtained the tab stream ID. */
export async function capturePlayback(
  tabId: number,
  signal: AbortSignal,
  onChunk: (chunk: Clip) => Promise<void>,
  onStatus: (message: string) => void,
  stop?: AbortSignal,
): Promise<void> {
  signal.throwIfAborted()
  if (stop?.aborted) return
  const failed = new AbortController()
  const cancel = AbortSignal.any([signal, failed.signal])
  const finish = stop ? AbortSignal.any([cancel, stop]) : cancel
  let pending = Promise.resolve()
  let queued = 0
  let playing = false
  let restoreStatus = Infinity
  function notify() {
    if (queued || finish.aborted) return
    restoreStatus = Infinity
    onStatus(playing ? '边播边转 · 约每 15 秒识别一次' : '等待视频播放，继续播放后自动转写。')
  }
  function enqueue(clip: Clip) {
    if (++queued > 3) throw new Error('Whisper 处理速度跟不上播放，请降低播放倍速后重试。')
    pending = pending
      .then(async () => {
        cancel.throwIfAborted()
        await onChunk(clip)
        queued--
        // Leave a short window for the recognizer's no-speech notice.
        restoreStatus = performance.now() + 1600
      })
      .catch((error) => failed.abort(error))
  }

  const stream = await tabAudio(tabId, signal)
  let monitor: AudioContext | undefined
  let recorder: AudioContext | undefined
  let node: AudioWorkletNode | undefined
  function release() {
    for (const track of stream.getTracks()) {
      track.onended = null
      track.stop()
    }
    if (node) {
      node.port.onmessage = null
      node.onprocessorerror = null
      node.port.close()
    }
    if (monitor) void monitor.close()
    if (recorder) void recorder.close()
    monitor = recorder = undefined
    node = undefined
  }
  cancel.addEventListener('abort', release, { once: true })
  try {
    cancel.throwIfAborted()
    if (finish.aborted) return
    const track = stream.getAudioTracks()[0]
    if (!track || track.readyState === 'ended') throw new Error('当前标签页没有可用的音轨。')
    track.onended = () => failed.abort(new Error('当前标签页已停止共享声音。'))
    // Chrome mutes the tab during capture. Restore stereo at device sample
    // rate, independently of the mono stream sent to the recognizer.
    monitor = new AudioContext()
    monitor.createMediaStreamSource(stream).connect(monitor.destination)
    await monitor.resume()
    cancel.throwIfAborted()
    recorder = new AudioContext({ sampleRate: hz })
    await recorder.audioWorklet.addModule(new URL('./whisper-processor.js', import.meta.url).href)
    cancel.throwIfAborted()
    node = new AudioWorkletNode(recorder, 'nekoyomi-whisper', {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfOutputs: 0,
    })
    node.onprocessorerror = () => failed.abort(new Error('无法处理标签页声音，请重新开始转写。'))
    let blocks: Int16Array[] = []
    node.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
      if (blocks.length >= 100) failed.abort(new Error('读取播放进度超时，请重新开始转写。'))
      else blocks.push(data)
    }
    recorder.createMediaStreamSource(stream).connect(node)
    await recorder.resume()
    const initial = await controlVideo(tabId, 'state')
    blocks = []
    const clips = playbackClips(initial, enqueue)
    playing = initial.playing
    notify()
    while (!finish.aborted) {
      await tick(finish)
      cancel.throwIfAborted()
      const next = await controlVideo(tabId, 'state')
      cancel.throwIfAborted()
      clips.step(next, blocks)
      blocks = []
      if (next.ended || (!next.playing && next.duration && next.time >= next.duration - 0.05)) break
      if (next.playing !== playing || performance.now() >= restoreStatus) {
        playing = next.playing
        notify()
      }
    }
    cancel.throwIfAborted()
    clips.flush()
  } catch (error) {
    failed.abort(error)
  } finally {
    cancel.removeEventListener('abort', release)
    release()
  }
  await pending
  cancel.throwIfAborted()
}
