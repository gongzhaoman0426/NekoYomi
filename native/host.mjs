import { execFileSync } from 'node:child_process'
import * as http from 'node:http'
import { endianness } from 'node:os'
import { listModels, requestResponse } from './responses.mjs'
import { synthesize, synthesizeSentence } from './speech.mjs'

const littleEndian = endianness() === 'LE'
const MAX_INPUT = 64 * 1024 * 1024 // Chrome -> native host
const MAX_OUTPUT = 1024 * 1024 // native host -> Chrome

function configureNetwork() {
  const env = { ...process.env }
  if (
    process.platform === 'darwin' &&
    !(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy)
  ) {
    try {
      const settings = execFileSync('/usr/sbin/scutil', ['--proxy'], { encoding: 'utf8', timeout: 1500 })
      const values = Object.fromEntries(
        [...settings.matchAll(/^\s*(\w+) : ([^\r\n]+)$/gm)].map((m) => [m[1], m[2].trim()]),
      )
      if (values.HTTPSEnable === '1' && values.HTTPSProxy && Number(values.HTTPSPort) > 0) {
        env.HTTPS_PROXY = 'http://' + values.HTTPSProxy + ':' + values.HTTPSPort
      }
    } catch {
      /* A native host can also connect directly or use explicit proxy settings. */
    }
  }
  if (
    http.setGlobalProxyFromEnv &&
    (env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy)
  ) {
    http.setGlobalProxyFromEnv(env)
  }
  if (env.HTTPS_PROXY) process.env.HTTPS_PROXY = env.HTTPS_PROXY
}

function publicAccount(state) {
  const accounts = Array.isArray(state?.accounts)
    ? state.accounts.map(({ clientId, label }) => ({ clientId, label }))
    : []
  return {
    type: 'account',
    connected: state?.connected === true,
    account: state?.account,
    notice: state?.notice,
    clientId: state?.clientId,
    accounts,
  }
}

async function handle(request, send, signal) {
  if (request.type === 'whisper' || request.type === 'whisperStatus') {
    const { transcribe, checkWhisper } = await import('./whisper.mjs')
    await checkWhisper(request.format)
    if (request.type === 'whisperStatus') return { type: 'whisperReady' }
    const cues = await transcribe(request, signal, (percent) => send({ type: 'progress', percent }))
    return { type: 'transcript', cues }
  }
  configureNetwork()
  if (request.type === 'speech') {
    const sentence = Object.hasOwn(request, 'text')
    if (sentence === Object.hasOwn(request, 'kana')) throw new Error('请传入一句原文或一个假名读音。')
    const audio = sentence
      ? await synthesizeSentence(request.text, signal)
      : await synthesize(request.kana, signal)
    return { type: 'speech', audio }
  }
  const auth = await import('./oauth.mjs')
  signal.throwIfAborted()
  switch (request.type) {
    case 'status':
      return publicAccount(await auth.getStatus())
    case 'signOut':
      return publicAccount(await auth.signOut())
    case 'signIn':
      return publicAccount(await auth.signIn({ signal, clientId: request.clientId }))
    case 'models': {
      const { accessToken } = await auth.getAuthorization({ signal })
      return { type: 'models', models: await listModels({ accessToken, signal }) }
    }
    case 'start': {
      if (
        typeof request.prompt !== 'string' ||
        !request.prompt.trim() ||
        (request.instructions !== undefined && typeof request.instructions !== 'string')
      ) {
        throw new Error('学习请求必须包含有效文本。')
      }
      const { accessToken } = await auth.getAuthorization({ signal })
      const text = await requestResponse({
        accessToken,
        prompt: request.prompt,
        instructions: request.instructions,
        model: request.model,
        reasoningEffort: request.reasoningEffort,
        signal,
        onText: (text) => send({ type: 'text', text }),
      })
      return { type: 'done', text }
    }
    default:
      throw new Error('本机连接程序收到了未知操作。')
  }
}

function safeMessage(error) {
  const message = error instanceof Error ? error.message : ''
  if (
    message.length <= 450 &&
    /[\u3400-\u9fff]/u.test(message) &&
    !/[\r\n]|bearer\s+|eyJ[\w-]+\.|(?:access|refresh|id)_token[=:]/i.test(message)
  )
    return message
  return 'NekoYomi 本机连接程序未能完成请求，请检查连接后重试。'
}

/** One Chrome native port has exactly one operation, with optional keepalive messages. */
export function serveNative(input, output, run = handle) {
  return new Promise((resolve) => {
    const controller = new AbortController()
    let pending = false,
      ended = false
    let prefix = Buffer.alloc(4),
      prefixSize = 0,
      length = 0,
      filled = 0,
      pieces = []
    function disconnect() {
      if (ended) return
      ended = true
      controller.abort()
      input.off('data', receive)
      input.off('end', disconnect)
      input.off('error', disconnect)
      input.off('close', disconnect)
      output.off('error', disconnect)
      input.pause()
      resolve()
    }
    async function send(message) {
      controller.signal.throwIfAborted()
      const payload = Buffer.from(JSON.stringify(message))
      if (payload.length > MAX_OUTPUT)
        throw new Error('ChatGPT 回答超过浏览器单条消息上限，请缩短输出后重试。')
      const header = Buffer.allocUnsafe(4)
      if (littleEndian) header.writeUInt32LE(payload.length)
      else header.writeUInt32BE(payload.length)
      await new Promise((ok, fail) =>
        output.write(Buffer.concat([header, payload]), (err) => (err ? fail(err) : ok())),
      )
    }
    async function report(error) {
      if (!ended) await send({ type: 'error', message: safeMessage(error) }).catch(() => {})
    }
    async function dispatch(request) {
      try {
        const reply = await run(request, send, controller.signal)
        if (!ended) await send(reply)
      } catch (error) {
        await report(error)
      } finally {
        disconnect()
      }
    }
    function receive(chunk) {
      try {
        let index = 0
        while (index < chunk.length && !ended) {
          if (prefixSize < 4) {
            const count = Math.min(4 - prefixSize, chunk.length - index)
            chunk.copy(prefix, prefixSize, index, index + count)
            prefixSize += count
            index += count
            if (prefixSize < 4) return
            length = littleEndian ? prefix.readUInt32LE() : prefix.readUInt32BE()
            if (!length || length > MAX_INPUT) throw new Error('本机请求大小超出了浏览器允许的范围。')
          }
          const count = Math.min(length - filled, chunk.length - index)
          pieces.push(chunk.subarray(index, index + count))
          index += count
          filled += count
          if (filled < length) return
          const payload = Buffer.concat(pieces, length).toString('utf8')
          filled = prefixSize = 0
          pieces = []
          const request = JSON.parse(payload)
          if (request?.type === 'ping') continue
          if (pending || !request || typeof request.type !== 'string')
            throw new Error('本机请求格式无效，请重试。')
          pending = true
          void dispatch(request)
        }
      } catch (error) {
        input.off('data', receive)
        void report(error).finally(disconnect)
      }
    }
    input.on('data', receive)
    input.once('end', disconnect)
    input.once('error', disconnect)
    input.once('close', disconnect)
    output.once('error', disconnect)
  })
}

if (import.meta.main) {
  await serveNative(process.stdin, process.stdout)
  process.stdin.destroy()
}
