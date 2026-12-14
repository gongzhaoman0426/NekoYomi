import assert from 'node:assert/strict'
import { it } from 'node:test'
import { PassThrough } from 'node:stream'
import { endianness } from 'node:os'
import { serveNative } from '../native/host.mjs'
import { listModels, requestResponse } from '../native/responses.mjs'

function frame(message: object) {
  const json = Buffer.from(JSON.stringify(message))
  const header = Buffer.alloc(4)
  if (endianness() === 'LE') header.writeUInt32LE(json.length)
  else header.writeUInt32BE(json.length)
  return Buffer.concat([header, json])
}

it('reads split native messages and keepalives, and sends framed snapshots then one terminal reply', async () => {
  const input = new PassThrough(),
    output = new PassThrough(),
    frames: Buffer[] = []
  output.on('data', (chunk) => frames.push(chunk))
  const reserved = { type: 'start', prompt: '给字幕做卡片', instructions: '仅生成草稿' }
  const done = serveNative(input, output, async (request: unknown, send: Function) => {
    assert.deepEqual(request, reserved)
    await send({ type: 'text', text: '字幕' })
    return { type: 'done', text: '字幕草稿' }
  })
  const message = frame(reserved)
  for (let n = 0; n < message.length; n += 3) input.write(message.subarray(n, n + 3))
  input.write(frame({ type: 'ping' }))
  await done
  assert.deepEqual(frames, [frame({ type: 'text', text: '字幕' }), frame({ type: 'done', text: '字幕草稿' })])
})

it('cancels the operation when the browser closes its native port', async () => {
  const input = new PassThrough(),
    output = new PassThrough()
  const aborted = Promise.withResolvers<void>()
  const end = serveNative(
    input,
    output,
    (_: unknown, __: Function, signal: AbortSignal) =>
      new Promise((_, reject) =>
        signal.addEventListener('abort', () => {
          aborted.resolve()
          reject(signal.reason)
        }),
      ),
  )
  input.write(frame({ type: 'start', prompt: '任务' }))
  input.end()
  await Promise.all([end, aborted.promise])
  assert.equal(output.readableLength, 0)
})

it('rejects an overlarge output with a small terminal diagnostic and suppresses exception credentials', async () => {
  for (const run of [
    async () => ({ type: 'done', text: '字'.repeat(400000) }),
    async () => {
      throw new Error('错误 Bearer exposed-not-for-ui')
    },
  ]) {
    const input = new PassThrough(),
      output = new PassThrough()
    const end = serveNative(input, output, run)
    input.write(frame({ type: 'start', prompt: '请求' }))
    await end
    const reply = JSON.parse(output.read().subarray(4))
    assert.equal(reply.type, 'error')
    assert.doesNotMatch(reply.message, /exposed-not-for-ui/)
  }
})

const token = 'test-token'
const baseRequest = { accessToken: token, instructions: '用中文回答', prompt: '什么是函数？' }
function catalog() {
  return Response.json({
    models: [
      { visibility: 'hidden', slug: 'other' },
      {
        visibility: 'list',
        slug: 'ordered-first',
        display_name: ' First Model ',
        supported_reasoning_levels: [{ effort: 'low', description: 'internal' }, { effort: 'medium' }, 'low'],
        default_reasoning_level: 'medium',
        base_instructions: 'private-instructions',
      },
      {
        visibility: 'list',
        slug: 'second',
        display_name: 'Second Model',
        supported_reasoning_efforts: ['high', 'xhigh', null, 'not valid'],
        default_reasoning_effort: 'high',
      },
      { visibility: 'list', slug: 'plain', supports_reasoning: false },
      { visibility: 'list', slug: 'empty-levels', supported_reasoning_levels: [] },
      { visibility: 'list', slug: 'legacy' },
      { visibility: 'list', slug: 'ordered-first' },
      { visibility: 'list', slug: '   ' },
    ],
  })
}

function webStream(data: string) {
  const bytes = new TextEncoder().encode(data)
  const stream = new ReadableStream({
    start(controller) {
      for (let n = 0; n < bytes.length; n += 3) controller.enqueue(bytes.subarray(n, n + 3))
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
}

it('uses the account catalog then the public streaming API, with separate instructions and complete UTF-8 output', async () => {
  const seen: string[] = [],
    snapshots: string[] = []
  const response = await requestResponse({
    ...baseRequest,
    onText: (s: string) => snapshots.push(s),
    fetchImpl: async (input, options = {}) => {
      const uri = String(input)
      seen.push(uri)
      assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token)
      assert.equal(options.redirect, 'error')
      if (uri.endsWith('/models')) return catalog()
      assert.deepEqual(JSON.parse(options.body as string), {
        model: 'ordered-first',
        store: false,
        stream: true,
        input: [{ role: 'user', content: baseRequest.prompt }],
        instructions: baseRequest.instructions,
      })
      return webStream(
        ':ping\r\n\r\nevent: response.output_text.delta\r\ndata: {"type":"response.output_text.delta",\r\ndata: "delta":"函"}\r\n\r\ndata: {"type":"response.output_text.delta","delta":"数"}\n\ndata: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"函数。"}]}]}}\n\n',
      )
    },
  })
  assert.equal(response, '函数。')
  assert.equal(snapshots[0], '函')
  assert.deepEqual(seen, ['https://api.openai.com/v1/models', 'https://api.openai.com/v1/responses'])
})

function fixtureRequest(reply: Response) {
  const paths: string[] = []
  const fetchImpl: typeof fetch = async (url) => {
    const path = new URL(String(url)).pathname
    paths.push(path)
    return path === '/v1/models' ? catalog() : reply
  }
  return { fetchImpl, paths }
}

const completed = {
  object: 'response',
  status: 'completed',
  output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '完整回答' }] }],
}

it('lists only displayable model choices, retaining account order and explicit effort limits', async () => {
  const { fetchImpl, paths } = fixtureRequest(Response.json(completed))
  const models = await listModels({ accessToken: token, fetchImpl })
  assert.deepEqual(paths, ['/v1/models'])
  assert.deepEqual(models, [
    { slug: 'ordered-first', name: 'First Model', efforts: ['low', 'medium'], defaultEffort: 'medium' },
    { slug: 'second', name: 'Second Model', efforts: ['high', 'xhigh'], defaultEffort: 'high' },
    { slug: 'plain', name: 'plain', efforts: [] },
    { slug: 'empty-levels', name: 'empty-levels', efforts: [] },
    { slug: 'legacy', name: 'legacy', efforts: ['low', 'medium', 'high'], inferred: true },
  ])
  await assert.rejects(
    listModels({
      accessToken: token,
      fetchImpl: async () => Response.json({ models: [{ visibility: 'hidden', slug: 'only' }] }),
    }),
    /没有提供可用的文本模型/,
  )
})

it('sends the selected slug and optional reasoning effort, leaving model defaults to the service', async () => {
  for (const choice of [
    { model: 'second', reasoningEffort: 'xhigh' },
    { model: 'second' },
    { reasoningEffort: 'low' },
    { model: 'plain' },
    { model: 'legacy', reasoningEffort: 'medium' },
  ]) {
    const text = await requestResponse({
      ...baseRequest,
      ...choice,
      fetchImpl: async (input, options = {}) => {
        if (String(input).endsWith('/models')) return catalog()
        assert.equal(String(input), 'https://api.openai.com/v1/responses')
        assert.equal(options.method, 'POST')
        assert.deepEqual(JSON.parse(options.body as string), {
          model: choice.model ?? 'ordered-first',
          ...(choice.reasoningEffort && { reasoning: { effort: choice.reasoningEffort } }),
          input: [{ role: 'user', content: baseRequest.prompt }],
          instructions: baseRequest.instructions,
          store: false,
          stream: true,
        })
        return Response.json(completed)
      },
    })
    assert.equal(text, '完整回答')
  }
})

it('rejects hidden, removed or incompatible choices before submitting study material', async () => {
  for (const choice of [
    { model: 'other' },
    { model: 'gone' },
    { model: 'second', reasoningEffort: 'low' },
    { model: 'plain', reasoningEffort: 'medium' },
    { model: 'empty-levels', reasoningEffort: 'low' },
    { reasoningEffort: 'high' },
  ]) {
    const { fetchImpl, paths } = fixtureRequest(Response.json(completed))
    await assert.rejects(
      requestResponse({ ...baseRequest, ...choice, fetchImpl }),
      choice.reasoningEffort ? /思考强度/ : /模型/,
    )
    assert.deepEqual(paths, ['/v1/models'])
  }
})

it('reports server effort rejection without exposing credentials or retrying with a different effort', async () => {
  const { fetchImpl, paths } = fixtureRequest(
    Response.json(
      {
        error: { code: 'unsupported_value', param: 'reasoning.effort', message: token + baseRequest.prompt },
      },
      { status: 400 },
    ),
  )
  await assert.rejects(
    requestResponse({ ...baseRequest, model: 'legacy', reasoningEffort: 'high', fetchImpl }),
    (error: Error) => {
      assert.match(error.message, /思考强度.*模型默认.*400/)
      assert.ok(!error.message.includes(token) && !error.message.includes(baseRequest.prompt))
      return true
    },
  )
  assert.deepEqual(paths, ['/v1/models', '/v1/responses'])
})

it('streams live deltas and waits for response.completed when SSE has a missing or incorrect media type', async () => {
  for (const media of [undefined, 'application/octet-stream']) {
    const encoder = new TextEncoder()
    let writer!: ReadableStreamDefaultController<Uint8Array>
    const reply = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          writer = controller
          // A streaming response may begin with a UTF-8 BOM, keepalive and named event.
          const initial = encoder.encode(
            '\uFEFF: keepalive\r\n\r\nevent: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"部分回答"}\r\n\r\n',
          )
          for (let i = 0; i < initial.length; i += 2) controller.enqueue(initial.subarray(i, i + 2))
        },
      }),
      { headers: media ? { 'Content-Type': media } : {} },
    )
    const { fetchImpl, paths } = fixtureRequest(reply)
    let sentTerminal = false
    function finish() {
      if (sentTerminal) return
      sentTerminal = true
      const event = JSON.stringify({ type: 'response.completed', response: completed })
      writer.enqueue(encoder.encode('event: response.completed\ndata: ' + event + '\n\n'))
      writer.close()
    }
    // If a reader buffers to EOF, still finish the request and fail the streaming assertion.
    const timer = setTimeout(finish, 2000)
    const live: string[] = []
    try {
      const answer = await requestResponse({
        ...baseRequest,
        fetchImpl,
        onText: (text: string) => {
          if (!sentTerminal) live.push(text)
          finish()
        },
      })
      assert.deepEqual(live, ['部分回答'])
      assert.equal(answer, '完整回答')
      assert.deepEqual(paths, ['/v1/models', '/v1/responses'])
    } finally {
      clearTimeout(timer)
    }
  }
})

it('reads a complete responses object returned as JSON and rejects a partial JSON answer', async () => {
  const { fetchImpl, paths } = fixtureRequest(Response.json(completed))
  assert.equal(await requestResponse({ ...baseRequest, fetchImpl }), '完整回答')
  assert.deepEqual(paths, ['/v1/models', '/v1/responses'])
  const partial = fixtureRequest(Response.json({ ...completed, status: 'incomplete' }))
  await assert.rejects(requestResponse({ ...baseRequest, fetchImpl: partial.fetchImpl }), /未完成/)
  assert.deepEqual(partial.paths, ['/v1/models', '/v1/responses'])
})

it('diagnoses a 200 error object, HTML page and empty body without leaking payloads or repeating the request', async () => {
  const sensitive = 'private-fixture-material'
  const cases: [Response, RegExp][] = [
    [Response.json({ error: { code: 'context_length_exceeded', message: sensitive } }), /上下文长度/],
    [
      new Response('<!doctype html><title>' + sensitive + '</title>', {
        headers: { 'Content-Type': 'text/html' },
      }),
      /网页/,
    ],
    [new Response(null), /空/],
  ]
  for (const [reply, detail] of cases) {
    const { fetchImpl, paths } = fixtureRequest(reply)
    await assert.rejects(requestResponse({ ...baseRequest, fetchImpl }), (error: Error) => {
      assert.match(error.message, detail)
      assert.match(error.message, /HTTP 200/)
      assert.ok(!error.message.includes(sensitive))
      return true
    })
    assert.deepEqual(paths, ['/v1/models', '/v1/responses'])
  }
})

it('discards an incomplete generation, including an apparently normal EOF without completion', async () => {
  for (const [last, reason] of [
    ['{"type":"response.incomplete"}', /未完成/],
    ['[DONE]', /提前结束/],
    ['{"type":"response.failed","response":{"error":{"code":"context_length_exceeded"}}}', /上下文长度/],
  ] as const) {
    await assert.rejects(
      requestResponse({
        ...baseRequest,
        fetchImpl: async (url) =>
          String(url).endsWith('/models')
            ? catalog()
            : webStream(
                'data: {"type":"response.output_text.delta","delta":"partial"}\n\ndata: ' + last + '\n\n',
              ),
      }),
      reason,
    )
  }
  const headerless = new Response(
    new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"partial"}\n\n'),
  )
  const { fetchImpl } = fixtureRequest(headerless)
  await assert.rejects(requestResponse({ ...baseRequest, fetchImpl }), /提前结束/)
})

it('blocks inference on catalog denial and reports structured errors without echoing arbitrary server text', async () => {
  let calls = 0
  await assert.rejects(
    requestResponse({
      ...baseRequest,
      fetchImpl: async () => {
        calls++
        return Response.json(
          { detail: 'Bearer ' + token },
          { status: 401, headers: { 'x-request-id': 'req_31abcdef' } },
        )
      },
    }),
    (error: Error) => {
      assert.match(error.message, /401.*req_31abcdef/)
      assert.ok(!error.message.includes(token))
      return true
    },
  )
  assert.equal(calls, 1)
  await assert.rejects(
    requestResponse({
      ...baseRequest,
      fetchImpl: async (url) =>
        String(url).endsWith('/models')
          ? catalog()
          : Response.json({ error: { code: 'subscription_sharing_usage_limit_exceeded' } }, { status: 429 }),
    }),
    /用量限制.*429/,
  )
})
