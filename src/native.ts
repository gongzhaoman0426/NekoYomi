import type { Cue } from './bilibili'
import { readPreferences } from './model-preferences'

const HOST = 'com.nekoyomi.chatgpt'
const installMessage = '未连接到 NekoYomi 本机程序。请在项目目录运行 pnpm chatgpt:install，随后重新加载扩展。'

export type ChatGptAccountState = {
  connected: boolean
  clientId?: string
  email?: string
  notice?: string
  accounts: { clientId: string; label: string }[]
}

export type ChatGptModel = {
  slug: string
  name: string
  efforts: string[]
  defaultEffort?: string
  inferred?: boolean
}

type AccountAction = 'status' | 'signIn' | 'signOut'
type AudioFormat = 'dash' | 'pcm'
export type AudioRange = { start: number; end: number }
type SpeechRequest = { type: 'speech'; kana: string } | { type: 'speech'; text: string }
type Request =
  | { type: 'whisperStatus'; format: AudioFormat }
  | { type: 'whisper'; format: AudioFormat; audio: string; ranges?: AudioRange[] }
  | { type: AccountAction; clientId?: string }
  | { type: 'models' }
  | { type: 'start'; prompt: string; instructions?: string; model?: string; reasoningEffort?: string }
  | SpeechRequest
type Reply =
  | { type: 'whisperReady' }
  | { type: 'transcript'; cues: Cue[] }
  | ({ type: 'account'; account?: string } & Omit<ChatGptAccountState, 'email'>)
  | { type: 'models'; models: ChatGptModel[] }
  | { type: 'done'; text: string }
  | { type: 'speech'; audio: string }
type Message =
  | Reply
  | { type: 'error'; message: string }
  | { type: 'text'; text: string }
  | { type: 'progress'; percent: number }

/** One port per operation. A disconnected port cancels work in the native host. */
function request(
  data: Request,
  signal?: AbortSignal,
  onText?: (snapshot: string) => void,
  onProgress?: (percent: number) => void,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    let port: Browser.runtime.Port
    try {
      port = browser.runtime.connectNative(HOST)
    } catch {
      reject(new Error(installMessage))
      return
    }
    function cleanup() {
      signal?.removeEventListener('abort', abort)
      port.onMessage.removeListener(receive)
      port.onDisconnect.removeListener(disconnected)
      port.disconnect()
    }
    function abort() {
      cleanup()
      reject(signal?.reason)
    }
    function disconnected() {
      const message = browser.runtime.lastError?.message
      cleanup()
      reject(
        new Error(
          /native messaging host|native host|access to the specified/i.test(message ?? '')
            ? installMessage
            : '与 NekoYomi 本机程序的连接中断，请重试。',
        ),
      )
    }
    function receive(reply: Message) {
      if (reply.type === 'progress') return onProgress?.(reply.percent)
      if (reply.type === 'text') return onText?.(reply.text)
      cleanup()
      if (reply.type === 'error') reject(new Error(reply.message))
      else resolve(reply)
    }

    signal?.addEventListener('abort', abort, { once: true })
    port.onMessage.addListener(receive)
    port.onDisconnect.addListener(disconnected)
    try {
      port.postMessage(data)
    } catch {
      disconnected()
    }
  })
}

export async function checkWhisper(format: AudioFormat, signal: AbortSignal) {
  const reply = await request({ type: 'whisperStatus', format }, signal)
  if (reply.type !== 'whisperReady') throw new Error(installMessage)
}

export async function whisper(
  format: AudioFormat,
  audio: string,
  signal: AbortSignal,
  onProgress?: (percent: number) => void,
  ranges?: AudioRange[],
): Promise<Cue[]> {
  const reply = await request(
    { type: 'whisper', format, audio, ...(ranges && { ranges }) },
    signal,
    undefined,
    onProgress,
  )
  if (
    reply.type !== 'transcript' ||
    !Array.isArray(reply.cues) ||
    !reply.cues.every(
      (cue) =>
        cue &&
        Number.isFinite(cue.start) &&
        cue.start >= 0 &&
        Number.isFinite(cue.end) &&
        cue.end > cue.start &&
        typeof cue.text === 'string' &&
        cue.text.trim(),
    )
  )
    throw new Error('无法读取 Whisper 时间轴，请检查本机程序版本。')
  return reply.cues
}

export async function chatGptAccount(action: AccountAction, clientId?: string): Promise<ChatGptAccountState> {
  const reply = await request({ type: action, clientId })
  if (reply.type !== 'account' || typeof reply.connected !== 'boolean' || !Array.isArray(reply.accounts)) {
    throw new Error('无法读取 ChatGPT 账号信息，请检查本机程序版本。')
  }
  return {
    connected: reply.connected,
    clientId: reply.clientId,
    email: reply.account,
    accounts: reply.accounts,
    notice: reply.notice,
  }
}

export async function chatGptModels(signal: AbortSignal): Promise<ChatGptModel[]> {
  const reply = await request({ type: 'models' }, signal)
  if (
    reply.type !== 'models' ||
    !Array.isArray(reply.models) ||
    !reply.models.length ||
    !reply.models.every(
      (m) =>
        m &&
        typeof m.slug === 'string' &&
        m.slug &&
        typeof m.name === 'string' &&
        Array.isArray(m.efforts) &&
        m.efforts.every((level) => typeof level === 'string'),
    )
  ) {
    throw new Error('无法读取 ChatGPT 模型列表，请检查本机程序版本。')
  }
  return reply.models
}

export async function requestChatGpt(
  prompt: string,
  options: {
    signal?: AbortSignal
    instructions?: string
    onText?: (snapshot: string) => void
  } = {},
): Promise<string> {
  options.signal?.throwIfAborted()
  // The reader, side panel and review tab can all have different lifetimes.
  // Read the latest choice at dispatch, never send its display label.
  const { model, reasoningEffort } =
    typeof browser !== 'undefined' && browser.storage?.local ? await readPreferences() : {}
  const reply = await request(
    {
      type: 'start',
      prompt,
      instructions: options.instructions,
      ...(model && { model }),
      ...(reasoningEffort && { reasoningEffort }),
    },
    options.signal,
    options.onText,
  )
  if (reply.type !== 'done' || !reply.text?.trim()) throw new Error('ChatGPT 未能返回完整回答。')
  return reply.text
}

const recordings = new Map<string, string>()
const sentenceRecordings = new Map<string, string>()
let playback: { controller: AbortController; audio?: HTMLAudioElement } | undefined

export function stopSpeech(owner?: AbortController) {
  if (owner && owner !== playback?.controller) return
  playback?.controller.abort()
  playback?.audio?.pause()
  playback = undefined
}

async function playPart(data: SpeechRequest, controller: AbortController, onPlaying?: () => void) {
  const { signal } = controller
  const isWord = 'kana' in data
  const key = isWord ? data.kana : data.text
  const cache = isWord ? recordings : sentenceRecordings
  try {
    let source = cache.get(key)
    if (!source) {
      const reply = await request(data, signal)
      if (signal.aborted) return
      if (reply.type !== 'speech' || !reply.audio) throw new Error('微软发音未返回音频，请重试。')
      source = 'data:audio/mpeg;base64,' + reply.audio
      if (cache.size >= (isWord ? 128 : 16)) cache.delete(cache.keys().next().value!)
      cache.set(key, source)
    }
    const audio = new Audio(source)
    playback = { controller, audio }
    if (isWord) {
      await audio.play()
      return
    }
    // The sentence button remains a stop control until the last part finishes.
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        signal.removeEventListener('abort', finish)
        audio.onended = audio.onerror = null
        resolve()
      }
      audio.onended = finish
      audio.onerror = () => reject(new DOMException('音频解码失败'))
      signal.addEventListener('abort', finish, { once: true })
      void audio.play().then(() => {
        if (!signal.aborted) onPlaying?.()
      }, reject)
    })
  } catch (error) {
    if (signal.aborted) return
    playback = undefined
    if (error instanceof DOMException) {
      cache.delete(key)
      throw new Error('无法自动播放微软发音，请点击发音按钮重试。')
    }
    throw error
  }
}

export function speak(kana: string, controller = new AbortController()) {
  stopSpeech()
  playback = { controller }
  return playPart({ type: 'speech', kana: kana.normalize('NFKC').trim() }, controller)
}

// Match the native host's 200-code-point limit, preferring a pause in long passages.
function* sentenceParts(text: string) {
  const chars = Array.from(text.replace(/[<>\p{C}\s]+/gu, ' ').trim())
  for (let start = 0; start < chars.length;) {
    let end = Math.min(start + 200, chars.length)
    if (end < chars.length) {
      for (let i = end; i > start + 100; --i) {
        if (/[、。！？,!? ]/u.test(chars[i - 1]!)) {
          end = i
          break
        }
      }
    }
    const part = chars.slice(start, end).join('').trim()
    if (/[\p{L}\p{N}]/u.test(part)) yield part
    start = end
  }
}

export async function speakSentence(
  text: string,
  controller: AbortController,
  onPlaying: () => void,
  pause?: () => Promise<void>,
) {
  stopSpeech()
  globalThis.speechSynthesis?.cancel()
  playback = { controller }
  try {
    if (pause) await pause()
    for (const part of sentenceParts(text)) {
      if (controller.signal.aborted) break
      await playPart({ type: 'speech', text: part }, controller, onPlaying)
    }
  } finally {
    if (playback?.controller === controller) playback = undefined
  }
}
