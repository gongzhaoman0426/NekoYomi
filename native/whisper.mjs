import { alignSpeech, speechRegions, speechWindows } from './voice.mjs'
import { repetitionRanges } from '../src/whisper/repetition.mjs'
import { spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const root = join(homedir(), 'Library', 'Application Support', 'NekoYomi', 'whisper')
const cli = join(root, 'whisper-cli')
const model = join(root, 'model.bin')
const detector = join(root, 'vad-speech-segments')
const vad = join(root, 'vad.bin')
const rate = 16000
const bytesPerSecond = rate * 2
const maxSeconds = 2 * 60 * 60
const invalid = '音频数据不完整或格式无效，请重试。'
const install = '本机 Whisper 尚未就绪，请在 NekoYomi 目录运行 pnpm whisper:install。'

async function ffmpeg() {
  // Chrome launched from Finder doesn't inherit the shell's PATH.
  for (const path of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg']) {
    if (
      await access(path, constants.X_OK).then(
        () => true,
        () => false,
      )
    )
      return path
  }
  throw new Error('整集转写需要 ffmpeg，请先运行 brew install ffmpeg 或选择「边播边转」。')
}

export async function checkWhisper(format) {
  if (!['dash', 'pcm'].includes(format)) throw new Error(invalid)
  try {
    await access(cli, constants.X_OK)
    await access(model, constants.R_OK)
    await access(detector, constants.X_OK)
    await access(vad, constants.R_OK)
  } catch {
    throw new Error(install)
  }
  if (format === 'dash') await ffmpeg()
}

export function decodeAudio(format, audio) {
  const limit = format === 'pcm' ? 60 * bytesPerSecond : 38 * 1024 * 1024
  if (
    !['pcm', 'dash'].includes(format) ||
    typeof audio !== 'string' ||
    !audio.length ||
    audio.length % 4 ||
    audio.length > Math.ceil(limit / 3) * 4
  )
    throw new Error(invalid)
  const bytes = Buffer.from(audio, 'base64')
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== audio) throw new Error(invalid)
  if (format === 'pcm' && bytes.length % 2) throw new Error(invalid)
  if (format === 'dash' && !['ftyp', 'styp'].includes(bytes.toString('ascii', 4, 8))) throw new Error(invalid)
  return bytes
}

function wavHeader(size) {
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + size, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(bytesPerSecond, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(size, 40)
  return head
}

// Fixed executable and arguments. Never pass a URL, a user-specified path or
// cookies to either child. The entire pipeline uses pipes, including the WAV.
function run(executable, args, buffers, signal, timeout, error, consume) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let failure
    const stop = (reason) => {
      failure ??= reason
      child.kill('SIGKILL')
    }
    const abort = () => stop(signal.reason)
    const timer = setTimeout(() => stop(new Error('本机处理音频超时，请尝试「边播边转」。')), timeout)
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', () => stop(new Error(error)))
    child.once('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (failure || code !== 0) reject(failure ?? new Error(error))
      else resolve()
    })
    child.stdout.on('data', (block) => {
      if (failure) return
      try {
        consume(block)
      } catch (e) {
        stop(e)
      }
    })
    child.stderr.resume()
    child.stdin.on('error', () => stop(new Error(error)))
    for (const buffer of buffers) child.stdin.write(buffer)
    child.stdin.end()
  })
}

async function decodeDash(data, signal) {
  const blocks = []
  let size = 0
  const error = '无法解码本集音轨，请选择「边播边转」。'
  await run(
    await ffmpeg(),
    [
      '-nostdin',
      '-v',
      'error',
      '-xerror',
      '-protocol_whitelist',
      'pipe',
      '-f',
      'mov',
      '-i',
      'pipe:0',
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
      '-ar',
      String(rate),
      '-ac',
      '1',
      '-f',
      's16le',
      'pipe:1',
    ],
    [data],
    signal,
    90_000,
    error,
    (block) => {
      size += block.length
      if (size > maxSeconds * bytesPerSecond) throw new Error('音轨超过两小时，请选择「边播边转」。')
      blocks.push(block)
    },
  )
  if (!size || size % 2) throw new Error(error)
  return Buffer.concat(blocks, size)
}

function seconds(stamp) {
  return stamp.split(':').reduce((total, n) => total * 60 + Number(n), 0)
}

export function whisperCue(line, duration) {
  const match = line.match(/^\s*\[(\d+:\d\d:\d\d\.\d+)\s+-->\s+(\d+:\d\d:\d\d\.\d+)\]\s*(.+)$/)
  if (!match) return
  const start = seconds(match[1])
  const end = Math.min(duration, seconds(match[2]))
  const text = match[3].trim()
  if (!(start < end) || !text || !/\p{Letter}/u.test(text) || /^\[.*\]$/.test(text)) return
  return { start, end, text }
}

async function detect(pcm, signal) {
  let text = ''
  await run(
    detector,
    [
      '-vm',
      vad,
      '-vt',
      '0.34',
      '-vp',
      '160',
      '--vad-min-speech-duration-ms',
      '120',
      '-vmsd',
      '24',
      '-np',
      '-f',
      '-',
    ],
    [wavHeader(pcm.length), pcm],
    signal,
    120_000,
    '声音检测失败，请重新运行 pnpm whisper:install。',
    (block) => {
      text += block.toString()
      if (text.length > 4 * 1024 * 1024) throw new Error('音轨过长，请尝试「边播边转」。')
    },
  )
  return speechRegions(text, pcm.length / bytesPerSecond)
}

function sliceAudio(pcm, start, end) {
  return pcm.subarray(Math.round(start * rate) * 2, Math.round(end * rate) * 2)
}

async function recognize(pcm, group, signal, retry = false) {
  const clip = sliceAudio(pcm, group.start, group.end)
  const decoder = new TextDecoder()
  let output = ''
  await run(
    cli,
    // -mc 0 stops the decoder feeding its own previous captions back as a prompt.
    // No file-writing options are enabled. A separate output name allows stdout
    // transcripts when the audio comes from stdin.
    [
      '-m',
      model,
      '-l',
      'ja',
      '-mc',
      '0',
      '-t',
      '4',
      '-bs',
      retry ? '3' : '5',
      '-sns',
      '-nf',
      '-of',
      'transcript',
      '-f',
      '-',
    ],
    [wavHeader(clip.length), clip],
    signal,
    120000,
    'Whisper 转写失败，请检查本机模型或重新运行 pnpm whisper:install。',
    (block) => {
      output += decoder.decode(block, { stream: true })
      if (output.length > 1024 * 1024) throw new Error('本段识别异常，请重试。')
    },
  )
  output += decoder.decode()
  const cues = output
    .split(/\r?\n/)
    .map((row) => whisperCue(row, clip.length / bytesPerSecond))
    .filter(Boolean)
  const lines = alignSpeech(cues, group)
  if (
    !retry &&
    (repetitionRanges(lines).length ||
      lines.some((c) => c.end - c.start > 10) ||
      (!lines.length && group.end - group.start > 3))
  ) {
    const smaller = speechWindows(group.spans, pcm.length / bytesPerSecond, 8)
    if (smaller.length > 1) {
      const second = []
      for (const part of smaller)
        second.push(
          ...(await recognize(
            pcm,
            { ...part, start: Math.max(group.start, part.start), end: Math.min(group.end, part.end) },
            signal,
            true,
          )),
        )
      if (second.length && !repetitionRanges(second).length) return second
    }
  }
  return lines
}

function selectAudio(pcm, ranges) {
  const duration = pcm.length / bytesPerSecond
  if (ranges === undefined) return [{ start: 0, end: duration }]
  if (!Array.isArray(ranges) || !ranges.length || ranges.length > 64) throw new Error('转写时间段无效。')
  let last = 0
  return ranges.map(({ start, end }) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < last || start >= duration || end <= start)
      throw new Error('转写时间段无效。')
    last = end
    return { start, end: Math.min(end, duration) }
  })
}

export async function transcribe({ format, audio, ranges = undefined }, signal, onProgress) {
  signal.throwIfAborted()
  const input = decodeAudio(format, audio)
  const pcm = format === 'dash' ? await decodeDash(input, signal) : input
  const selected = selectAudio(pcm, ranges)
  const total = selected.reduce((n, g) => n + g.end - g.start, 0)
  let last = -1
  function progress(value) {
    const next = Math.min(99, Math.floor(value))
    if (next <= last || signal.aborted) return
    last = next
    void Promise.resolve(onProgress(next)).catch(() => {})
  }
  const cues = []
  let elapsed = 0
  for (const { start, end } of selected) {
    const part = sliceAudio(pcm, start, end)
    if (
      part.length < bytesPerSecond * 0.35 ||
      !new Int16Array(part.buffer, part.byteOffset, part.length / 2).some((v) => Math.abs(v) > 60)
    )
      continue
    progress((100 * elapsed) / total)
    const spans = await detect(part, signal)
    const groups = speechWindows(spans, part.length / bytesPerSecond)
    for (const group of groups) {
      const lines = await recognize(part, group, signal)
      for (const line of lines) {
        cues.push({ start: line.start + start, end: Math.min(end, line.end + start), text: line.text })
      }
      progress((100 * (elapsed + group.end)) / total)
    }
    elapsed += end - start
  }
  if (Buffer.byteLength(JSON.stringify(cues)) > 960 * 1024)
    throw new Error('转写文本过长，请选择「边播边转」。')
  return cues
}
