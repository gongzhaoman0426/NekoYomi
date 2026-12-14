import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'

const API = 'https://api.openai.com/v1'
const MAX_DURATION = 10 * 60_000

function failure(status, error = {}, requestId) {
  const actions = {
    subscription_sharing_user_not_eligible: '当前 ChatGPT 账号或工作区没有开放此应用的套餐用量。',
    subscription_sharing_usage_limit_exceeded: '已达到 ChatGPT 用量限制，请在 ChatGPT 的用量设置中查看额度。',
    subscription_sharing_usage_unavailable: '暂时无法查询 ChatGPT 用量，请稍后重试。',
    subscription_sharing_unsupported_capability:
      '当前 ChatGPT 套餐不支持所选参数或模型，请在设置中切换模型或恢复默认。',
    model_not_found: '当前账号无法使用所选模型，请在设置中重新选择 ChatGPT 模型。',
    context_length_exceeded: '材料超出了当前模型的上下文长度。',
    chatpass_v2_scope_not_authorized: '当前授权不包含此项操作，请在设置中重新授权。',
  }
  const code = /^[a-z][a-z_0-9]{0,70}$/.test(error?.code ?? '') ? error.code : ''
  const param = /^[a-z][a-z0-9_.\[\]-]{0,70}$/.test(error?.param ?? '') ? error.param : ''
  const detail = Object.hasOwn(actions, code)
    ? actions[code]
    : {
        401: 'ChatGPT 未接受当前授权，请在设置中检查账号并重新登录。',
        403: 'ChatGPT 拒绝了此请求，请检查账号、工作区权限及可用地区。',
        413: '提交的材料超出了接口的单次输入上限。',
        429: 'ChatGPT 当前用量或请求频率已达限制，请稍后重试。',
        503: 'ChatGPT 服务暂时不可用，请稍后重试。',
      }[status] || 'ChatGPT 接口未能完成此次请求。'
  const id = /^(?:req[_-])?[0-9a-f-]{8,80}$/i.test(requestId ?? '') ? requestId : ''
  const diagnostics = [status && 'HTTP ' + status, code, param, id].filter(Boolean)
  const hint =
    param === 'reasoning.effort' || param === 'reasoning'
      ? '当前模型不支持这个思考强度，请在设置中将思考强度改为「模型默认」。'
      : detail
  return new Error(hint + (diagnostics.length ? '（' + diagnostics.join('，') + '）' : ''))
}

async function checkResponse(response) {
  if (response.ok) return
  const details = await response.json().catch(() => ({}))
  // Admission errors may contain an unstructured detail or echoed input. Surface only typed diagnostics.
  throw failure(response.status, details?.error, response.headers.get('x-request-id'))
}

function responseFormatError(response, detail) {
  const media = response.headers.get('content-type')?.split(';')[0].trim()
  const type = media && /^[\w.+-]+\/[\w.+-]+$/.test(media) ? media : '未标明格式'
  return new Error(`ChatGPT ${detail}（HTTP ${response.status}，${type}）。`)
}

function parseEvent(data, response) {
  try {
    const event = JSON.parse(data)
    if (event && typeof event === 'object' && typeof event.type === 'string') return event
  } catch {
    /* The response body can contain private input. Report only the format. */
  }
  throw responseFormatError(response, '返回的响应流格式异常')
}

function completedJsonEvent(response, text) {
  let result
  try {
    result = JSON.parse(text)
  } catch {
    throw responseFormatError(response, '返回的 JSON 格式异常')
  }
  if (result.error || result.status === 'failed' || result.type === 'error') {
    throw failure(response.status, result.error ?? result, response.headers.get('x-request-id'))
  }
  if (['incomplete', 'in_progress', 'queued', 'cancelled'].includes(result.status)) {
    throw new Error('ChatGPT 返回了未完成的回答，请重试。')
  }
  if (
    result.status !== 'completed' ||
    !Array.isArray(result.output) ||
    (result.object && result.object !== 'response')
  ) {
    throw responseFormatError(response, '返回的 JSON 缺少完整回答')
  }
  return { type: 'response.completed', response: result }
}

async function* events(response) {
  if (!response.body) throw responseFormatError(response, '返回了空响应，请重试')
  const source = Readable.fromWeb(response.body)
  const lines = createInterface({ input: source, crlfDelay: Infinity })
  let format
  let data = []
  try {
    for await (let line of lines) {
      // Some authenticated Responses requests deliver valid SSE with no Content-Type.
      if (!format) {
        line = line.trimStart() // Includes a UTF-8 BOM on the first field.
        if (!line) continue
        if (line.startsWith('{')) format = 'json'
        else if (line.startsWith('<'))
          throw responseFormatError(response, '返回了网页，请检查网络或代理后重试')
        else if (
          /^(?:data|event|id|retry)(?::|$)|^:/.test(line) ||
          /^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '')
        )
          format = 'sse'
        else throw responseFormatError(response, '返回了无法识别的响应')
      }
      if (format === 'json') {
        data.push(line)
        continue
      }
      if (!line) {
        if (data.length) {
          const payload = data.join('\n')
          if (payload === '[DONE]') return
          yield parseEvent(payload, response)
        }
        data = []
      } else if (line === 'data' || line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''))
      }
    }
    if (!format) throw responseFormatError(response, '返回了空响应，请重试')
    if (format === 'json') {
      yield completedJsonEvent(response, data.join('\n'))
    } else if (data.length) {
      const payload = data.join('\n')
      if (payload !== '[DONE]') yield parseEvent(payload, response)
    }
  } finally {
    lines.close()
    source.destroy()
  }
}

function completedText(response, fallback) {
  if (response?.status && response.status !== 'completed') throw failure(undefined, response.error)
  const messages = (response?.output ?? []).filter((item) => item?.type === 'message')
  const final = messages
    .flatMap((item) => item.content ?? [])
    .map((part) => {
      if (part?.type === 'output_text' && typeof part.text === 'string') return part.text
      if (part?.type === 'refusal' && typeof part.refusal === 'string') return part.refusal
      return ''
    })
    .join('')
  if (!(final || fallback).trim()) throw new Error('ChatGPT 返回了空回答，请重试。')
  return final || fallback
}

function effortName(value) {
  const name = typeof value === 'string' ? value : value?.effort
  return typeof name === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(name) ? name : undefined
}

// Only expose fields used by the picker. The account catalog can also contain
// hidden models, instructions and other metadata not intended for the UI.
function modelChoices(catalog) {
  const choices = new Map()
  for (const item of Array.isArray(catalog?.models) ? catalog.models : []) {
    const slug = typeof item?.slug === 'string' ? item.slug.trim() : ''
    if (item?.visibility !== 'list' || !slug || choices.has(slug)) continue
    const name = (typeof item.display_name === 'string' && item.display_name.trim()) || slug
    const levels = item.supported_reasoning_levels ?? item.supported_reasoning_efforts
    const defaultEffort = effortName(item.default_reasoning_level ?? item.default_reasoning_effort)
    const inferred = !Array.isArray(levels) && item.supports_reasoning !== false
    const efforts =
      item.supports_reasoning === false
        ? []
        : [
            ...new Set(
              (inferred ? ['low', 'medium', 'high', defaultEffort] : levels).map(effortName).filter(Boolean),
            ),
          ]
    choices.set(slug, {
      slug,
      name,
      efforts,
      ...(efforts.includes(defaultEffort) && { defaultEffort }),
      ...(inferred && { inferred: true }),
    })
  }
  if (!choices.size) throw new Error('此 ChatGPT 账号没有提供可用的文本模型。')
  return [...choices.values()]
}

/** @param {{accessToken:string, signal?:AbortSignal, fetchImpl?:typeof fetch}} options */
export async function listModels({ accessToken, signal, fetchImpl = fetch }) {
  const timeout = AbortSignal.timeout(20_000)
  try {
    const result = await fetchImpl(API + '/models', {
      headers: { Authorization: 'Bearer ' + accessToken },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error',
    })
    await checkResponse(result)
    return modelChoices(await result.json())
  } catch (error) {
    signal?.throwIfAborted()
    if (timeout.aborted) throw new Error('读取 ChatGPT 模型列表超时，请重试。')
    if (error instanceof TypeError || error instanceof SyntaxError || error.code === 'ECONNRESET')
      throw new Error('无法读取 ChatGPT 模型列表，请检查网络后重试。')
    throw error
  }
}

/**
 * @param {{accessToken:string, prompt:string, instructions?:string, signal?:AbortSignal,
 *          model?:string, reasoningEffort?:string, onText?:(text:string) => unknown, fetchImpl?:typeof fetch}} options
 */
export async function requestResponse({
  accessToken,
  prompt,
  instructions,
  model,
  reasoningEffort,
  signal,
  onText,
  fetchImpl = fetch,
}) {
  const timeout = AbortSignal.timeout(MAX_DURATION)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const headers = { Authorization: 'Bearer ' + accessToken }
  const options = { signal: requestSignal, redirect: 'error' }
  try {
    const models = await listModels({ accessToken, signal: requestSignal, fetchImpl })
    const selected = model === undefined ? models[0] : models.find((item) => item.slug === model)
    if (!selected) throw new Error('当前账号无法使用所选模型，请在设置中重新选择 ChatGPT 模型。')
    if (reasoningEffort !== undefined && !selected.efforts.includes(reasoningEffort))
      throw new Error('当前模型不支持所选思考强度，请在设置中重新选择。')
    const result = await fetchImpl(API + '/responses', {
      ...options,
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({
        model: selected.slug,
        ...(reasoningEffort && { reasoning: { effort: reasoningEffort } }),
        input: [{ role: 'user', content: prompt }],
        instructions,
        store: false,
        stream: true,
      }),
    })
    await checkResponse(result)
    let text = '',
      lastPublished = 0
    for await (const event of events(result)) {
      requestSignal.throwIfAborted()
      if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
        if (typeof event.delta !== 'string') throw new Error('ChatGPT 返回的文本片段无效。')
        text += event.delta
        // Native messaging sends whole snapshots. Coalesce bursts and respect pipe backpressure.
        if (Date.now() - lastPublished >= 80) {
          await onText?.(text)
          lastPublished = Date.now()
        }
      } else if (event.type === 'response.completed') {
        return completedText(event.response, text)
      } else if (event.type === 'error' || event.type === 'response.failed') {
        throw failure(
          undefined,
          event.response?.error ?? event.error ?? event,
          result.headers.get('x-request-id'),
        )
      } else if (event.type === 'response.incomplete') {
        throw new Error('ChatGPT 返回了未完成的回答，请重试。')
      }
    }
    throw new Error('ChatGPT 的响应流提前结束，请重试。')
  } catch (error) {
    signal?.throwIfAborted()
    if (timeout.aborted) throw new Error('等待 ChatGPT 接口响应超时，请重试。')
    if (error instanceof TypeError || error instanceof SyntaxError || error.code === 'ECONNRESET') {
      throw new Error('无法读取 OpenAI 接口的响应，请检查网络或代理后重试。')
    }
    throw error
  }
}
