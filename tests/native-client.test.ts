import { it } from 'node:test'
import assert from 'node:assert/strict'
import {
  chatGptAccount,
  chatGptModels,
  requestChatGpt,
  speak,
  speakSentence,
  stopSpeech,
} from '../src/native'
import { savePreferences } from '../src/model-preferences'
import { synthesize } from '../native/speech.mjs'

function listeners<T>() {
  const callbacks = new Set<(value: T) => void>()
  return {
    addListener: (callback: (value: T) => void) => callbacks.add(callback),
    removeListener: (callback: (value: T) => void) => callbacks.delete(callback),
    emit: (data: T) => callbacks.forEach((callback) => callback(data)),
  }
}
function fixture() {
  const requests: object[] = []
  let disconnects = 0
  const onMessage = listeners<object>()
  const onDisconnect = listeners<void>()
  const runtime = {
    connectNative(name: string) {
      assert.equal(name, 'com.nekoyomi.chatgpt')
      return {
        onMessage,
        onDisconnect,
        postMessage: (r: object) => requests.push(r),
        disconnect: () => disconnects++,
      }
    },
    lastError: undefined as { message: string } | undefined,
  }
  class Audio {
    onended?: () => void
    onerror?: () => void
    constructor(public src: string) {}
    play() {
      current = this
      plays.push(this.src)
      return Promise.resolve()
    }
    pause() {
      pauses++
    }
  }
  let current: Audio
  let pauses = 0
  const plays: string[] = []
  Object.assign(globalThis, { browser: { runtime }, Audio })
  return {
    requests,
    runtime,
    plays,
    reply: onMessage.emit,
    disconnect: onDisconnect.emit,
    end: () => current.onended?.(),
    fail: () => current.onerror?.(),
    pauses: () => pauses,
    disconnects: () => disconnects,
  }
}

it('uses its own host and ignores partial generations until the terminal answer', async () => {
  const f = fixture()
  const status = chatGptAccount('status')
  f.reply({ type: 'account', connected: true, account: 'test', accounts: [] })
  assert.equal((await status).email, 'test')
  const task = requestChatGpt('词义', { instructions: '仅 JSON' })
  f.reply({ type: 'text', text: '{"word":' })
  f.reply({ type: 'done', text: '{"word":"猫"}' })
  assert.equal(await task, '{"word":"猫"}')
  assert.deepEqual(f.requests.at(-1), { type: 'start', prompt: '词义', instructions: '仅 JSON' })
  assert.equal(f.disconnects(), 2)
})

it('cancels native prompts and reports missing installation on disconnect', async () => {
  const f = fixture()
  const controller = new AbortController()
  const task = requestChatGpt('词义', { signal: controller.signal })
  controller.abort()
  await assert.rejects(task, { name: 'AbortError' })
  await assert.rejects(requestChatGpt('已取消', { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(f.requests.length, 1)
  assert.equal(f.disconnects(), 1)
  const status = chatGptAccount('status')
  f.runtime.lastError = { message: 'Specified native messaging host not found.' }
  f.disconnect()
  await assert.rejects(status, /pnpm chatgpt:install/)
})

it('plays normalized readings, caches audio and silently cancels pending playback', async () => {
  const f = fixture()
  const audio = speak(' ﾈｺ ')
  assert.deepEqual(f.requests, [{ type: 'speech', kana: 'ネコ' }])
  f.reply({ type: 'speech', audio: 'T1M=' })
  await audio
  await speak('ネコ')
  assert.equal(f.requests.length, 1)
  assert.deepEqual(f.plays, ['data:audio/mpeg;base64,T1M=', 'data:audio/mpeg;base64,T1M='])
  const cancelled = speak('きょう')
  stopSpeech()
  f.reply({ type: 'speech', audio: 'QUJD' })
  await cancelled
  assert.equal(f.plays.length, 2)
  assert.equal(f.pauses(), 2)
  const failed = speak('いぬ')
  f.reply({ type: 'error', message: '无法获取微软发音' })
  await assert.rejects(failed, /微软发音/)
})

it('validates the reading before starting any external process', () => {
  for (const reading of [undefined, '', '漢字', 'あ'.repeat(73), 'こんにちは\n', 'a-b', '<speak/>']) {
    assert.throws(() => synthesize(reading, new AbortController().signal), /假名/)
  }
  assert.throws(() => synthesize('こんにちは', AbortSignal.abort()), { name: 'AbortError' })
})

const tick = () => new Promise<void>((done) => setImmediate(done))

it('loads model metadata through the native bridge without submitting any material', async () => {
  const f = fixture()
  const controller = new AbortController()
  const catalog = chatGptModels(controller.signal)
  assert.deepEqual(f.requests, [{ type: 'models' }])
  const models = [{ slug: 'example', name: 'Example', efforts: ['low', 'medium', 'high'] }]
  f.reply({ type: 'models', models })
  assert.deepEqual(await catalog, models)
  const invalid = chatGptModels(controller.signal)
  f.reply({ type: 'models', models: [{ slug: 'bad', name: 'Broken' }] })
  await assert.rejects(invalid, /模型列表/)
  const aborted = chatGptModels(controller.signal)
  controller.abort()
  await assert.rejects(aborted, { name: 'AbortError' })
  assert.equal(f.disconnects(), 3)
})

it('reads the saved model and effort for each new request, excludes display labels, and honors reset', async () => {
  const f = fixture()
  let settings = {}
  Object.assign(browser, {
    storage: {
      local: {
        get: async () => settings,
        set: async (next: object) => {
          settings = next
        },
      },
    },
  })
  await savePreferences({ model: 'selected', modelName: 'Visible title', reasoningEffort: 'high' })
  const first = requestChatGpt('解释')
  await tick()
  assert.deepEqual(f.requests.at(-1), {
    type: 'start',
    prompt: '解释',
    instructions: undefined,
    model: 'selected',
    reasoningEffort: 'high',
  })
  f.reply({ type: 'done', text: '回答' })
  assert.equal(await first, '回答')
  await savePreferences({})
  const second = requestChatGpt('翻译')
  await tick()
  assert.deepEqual(f.requests.at(-1), { type: 'start', prompt: '翻译', instructions: undefined })
  f.reply({ type: 'done', text: '译文' })
  assert.equal(await second, '译文')
  const controller = new AbortController()
  const stopped = requestChatGpt('已取消', { signal: controller.signal })
  controller.abort()
  await assert.rejects(stopped, { name: 'AbortError' })
  assert.equal(f.requests.length, 2)
})

it('reads kanji with punctuation, waits for each part and splits long sentences at a pause', async () => {
  const f = fixture()
  let playing = 0
  const start = '今日は 8時に' + '𠮷'.repeat(170) + '、'
  const end = '東京へ'.repeat(13) + '行こう。'
  const task = speakSentence(start.replace(' ', '\n') + end, new AbortController(), () => playing++)
  assert.deepEqual(f.requests, [{ type: 'speech', text: start }])
  f.reply({ type: 'speech', audio: 'T1M=' })
  await tick()
  assert.equal(playing, 1)
  assert.equal(f.requests.length, 1)
  f.end()
  await tick()
  assert.deepEqual(f.requests.at(-1), { type: 'speech', text: end })
  f.reply({ type: 'speech', audio: 'QUJD' })
  await tick()
  assert.equal(playing, 2)
  f.end()
  await task
  stopSpeech()
  assert.equal(f.pauses(), 0)
})

it('switching from a pending sentence to a word cancels only the old playback', async () => {
  const f = fixture()
  const owner = new AbortController()
  const first = speakSentence('行きましょう。', owner, () => assert.fail('cancelled'))
  const word = speak('いく')
  await first
  assert.ok(owner.signal.aborted)
  assert.equal(f.disconnects(), 1)
  stopSpeech(owner)
  f.reply({ type: 'speech', audio: 'QUJD' })
  await word
  assert.equal(f.plays.length, 1)
  const sentence = speakSentence('今行く。', new AbortController(), () => {})
  assert.equal(f.pauses(), 1)
  f.reply({ type: 'speech', audio: 'T1M=' })
  await tick()
  stopSpeech()
  await sentence
  assert.equal(f.pauses(), 2)
})

it('evicts undecodable sentence audio so a retry makes a fresh request', async () => {
  const f = fixture()
  const read = () => speakSentence('また明日。', new AbortController(), () => {})
  const broken = read()
  f.reply({ type: 'speech', audio: 'T1M=' })
  await tick()
  f.fail()
  await assert.rejects(broken, /微软发音/)
  const retry = read()
  assert.equal(f.requests.length, 2)
  f.reply({ type: 'error', message: '无法获取微软发音' })
  await assert.rejects(retry, /无法获取微软发音/)
})

it('streams partial text to the chat view and removes listeners after completion', async () => {
  const f = fixture()
  const parts: string[] = []
  const task = requestChatGpt('你好', { onText: (s) => parts.push(s) })
  f.reply({ type: 'text', text: '猫' })
  f.reply({ type: 'text', text: '猫は' })
  f.reply({ type: 'done', text: '猫はいる。' })
  f.reply({ type: 'text', text: '多余' })
  assert.equal(await task, '猫はいる。')
  assert.deepEqual(parts, ['猫', '猫は'])
  assert.equal(f.disconnects(), 1)
})

it('keeps the Whisper port open for progress, cancels work, and validates time-coded replies', async () => {
  const { checkWhisper, whisper } = await import('../src/native')
  const f = fixture()
  const controller = new AbortController()
  const ready = checkWhisper('dash', controller.signal)
  f.reply({ type: 'whisperReady' })
  await ready
  const progress: number[] = []
  const job = whisper('dash', 'audio', controller.signal, (n) => progress.push(n))
  f.reply({ type: 'progress', percent: 31 })
  assert.equal(f.disconnects(), 1)
  const cues = [{ start: 0, end: 3, text: '君の名前は？' }]
  f.reply({ type: 'transcript', cues })
  assert.deepEqual(await job, cues)
  assert.deepEqual(progress, [31])
  assert.deepEqual(f.requests, [
    { type: 'whisperStatus', format: 'dash' },
    { type: 'whisper', format: 'dash', audio: 'audio' },
  ])
  const aborted = whisper('pcm', 'test', controller.signal)
  controller.abort()
  await assert.rejects(aborted, { name: 'AbortError' })
  assert.equal(f.disconnects(), 3)
  const bad = whisper('pcm', 'test', new AbortController().signal)
  f.reply({ type: 'transcript', cues: [{ start: 2, end: 1, text: '猫' }] })
  await assert.rejects(bad, /时间轴/)
})
