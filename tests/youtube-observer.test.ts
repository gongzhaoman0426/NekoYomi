import assert from 'node:assert/strict'
import { it, type TestContext } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { installCaptions } from '../src/youtube/observer'
import type { Track } from '../src/youtube/captions'

const id = 'jp_vlog-001'
const other = 'jp_vlog-002'
const url = 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=ja&kind=asr'
const body = (utf8: string) => JSON.stringify({ events: [{ segs: [{ utf8 }] }] })

function fixture(t: TestContext) {
  class XHR extends EventTarget {
    status = 200
    responseURL = ''
    responseType = ''
    response: unknown
    responseText = ''
    open(_method: string, address: string) {
      this.responseURL = address
    }
    finish(type: string, value: unknown) {
      this.responseType = type
      this.response = value
      if (typeof value === 'string') this.responseText = value
      this.dispatchEvent(new Event('loadend'))
    }
  }
  const requests: string[] = []
  const page = Object.assign(new EventTarget(), {
    __nekoYomiCaptions: undefined as undefined | ((id: string) => Track[]),
    fetch: async (input: string | Request) => {
      const address = typeof input === 'string' ? input : input.url
      requests.push(address)
      return new Response(body(address.includes('tlang') ? '这是译文' : 'こんにちは'))
    },
  })
  const location = new URL('https://www.youtube.com/watch?v=' + id)
  for (const [name, value] of Object.entries({ window: page, XMLHttpRequest: XHR, location })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  installCaptions()
  function navigate(next: string) {
    location.search = '?v=' + next
    page.dispatchEvent(new Event('yt-navigate-finish'))
  }
  return { page, XHR, requests, navigate, tracks: () => page.__nekoYomiCaptions!(id) }
}

it('keeps only a Japanese source URL from translated CC, never its translated body', async (t) => {
  const { page, XHR, requests, navigate, tracks } = fixture(t)
  const original = page.fetch
  installCaptions()
  assert.equal(page.fetch, original)
  const xhr = new XHR()
  xhr.open('GET', url + '&tlang=en')
  xhr.finish('json', JSON.parse(body('translation')))
  assert.deepEqual(tracks(), [{ languageCode: 'ja', kind: 'asr', baseUrl: url }])
  const translated = url + '&tlang=zh-Hans&sig=abc%20~%2B'
  const response = await page.fetch(new Request(translated))
  assert.equal(await response.text(), body('这是译文'))
  await tick()
  assert.deepEqual(requests, [translated])
  const baseUrl = url + '&sig=abc%20~%2B'
  assert.deepEqual(tracks(), [{ languageCode: 'ja', kind: 'asr', baseUrl }])
  await page.fetch(baseUrl)
  await tick()
  assert.deepEqual(tracks()[0], { languageCode: 'ja', kind: 'asr', body: body('こんにちは') })
  navigate(other)
  navigate(id)
  assert.deepEqual(tracks(), [])
})

it('observes JSON, text and binary CC responses without consuming the original XHR', async (t) => {
  const { XHR, tracks } = fixture(t)
  for (const type of ['json', 'text', 'arraybuffer', 'blob']) {
    const text = body('こんにちは ' + type)
    const data = {
      json: JSON.parse(text),
      text,
      arraybuffer: new TextEncoder().encode(text).buffer,
      blob: new Blob([text]),
    }
    const xhr = new XHR()
    xhr.open('GET', url)
    const value = data[type as keyof typeof data]
    xhr.finish(type, value)
    await tick()
    assert.equal(xhr.response, value)
    assert.deepEqual(tracks(), [{ languageCode: 'ja', kind: 'asr', body: text }])
  }
})

it('ignores unrelated tracks, redirects, and delayed responses after navigating away and back', async (t) => {
  const { XHR, page, tracks, navigate } = fixture(t)
  for (const address of [
    url.replace(id, other),
    url.replace('www.youtube.com', 'www.youtube.com.invalid'),
    url.replace('www.', 'name@www.'),
    url.replace('v=', 'other='),
    url + '&v=' + other,
    url + '&lang=en',
    url.replace('lang=ja', 'lang=en') + '&tlang=ja',
    url.replace(id, other) + '&tlang=zh-Hans',
  ]) {
    await page.fetch(address)
  }
  const redirected = new XHR()
  redirected.open('GET', url)
  redirected.responseURL = url + '&tlang=zh-Hans'
  redirected.finish('text', body('这是译文'))
  await tick()
  assert.deepEqual(tracks(), [])
  const old = new XHR()
  old.open('GET', url)
  navigate(other)
  navigate(id)
  old.finish('text', body('以前の字幕'))
  assert.deepEqual(tracks(), [])
})
