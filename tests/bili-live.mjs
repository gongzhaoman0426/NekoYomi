// Optional direct-network check. Build first, then run node tests/bili-live.mjs [ep779775].
// Uses a new, empty Chrome profile. No authentication, playback, proxy or API fixtures.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const id = (process.argv[2] || 'ep779775').replace(/^ep/i, '')
assert.match(id, /^[1-9]\d{0,14}$/, '请传入单集编号，例如 ep779775')
const episode = 'ep' + id
const extension = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url))
assert.ok(existsSync(join(extension, 'manifest.json')), '请先执行 pnpm build。')
const macChromium = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath =
  process.env.CHROMIUM_PATH || [chromium.executablePath(), macChromium].find((p) => existsSync(p))
assert.ok(executablePath, '请设置 CHROMIUM_PATH，指向支持扩展的 Chromium 可执行文件。')

// Keep the system and the parent shell unchanged, including their proxy settings.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/proxy|^DEBUG$/i.test(key)))
const context = await chromium.launchPersistentContext('', {
  env,
  executablePath,
  headless: true,
  channel: 'chromium',
  args: ['--no-proxy-server', '--disable-extensions-except=' + extension, '--load-extension=' + extension],
  viewport: { width: 1120, height: 760 },
})
context.setDefaultTimeout(45_000)
const seasonPath = '/pgc/view/web/season'
const playerPath = '/x/player/wbi/v2'
const listPaths = new Set([playerPath, '/x/player/v2', '/x/v2/subtitle/web/view'])
const site = [],
  probe = []
const pending = []
const external = []
let testing = false
async function inspect(request, record) {
  const response = await request.response()
  if (!response) {
    record.failed = true
    return
  }
  record.http = response.status()
  if (/octet-stream|protobuf/.test(response.headers()['content-type'])) {
    const payload = await response.body()
    record.bytes = payload.length
    record.empty = payload.length === 2 && payload[0] === 10 && payload[1] === 0
    return
  }
  const body = await response.json()
  record.code = Number(body.code)
  const data = body.data || body.result
  if (data?.need_login_subtitle != null) record.login = !!data.need_login_subtitle
  if (Array.isArray(data?.subtitle?.subtitles)) {
    record.tracks = data.subtitle.subtitles.map((s) => (/^[\w-]{1,24}$/.test(s.lan) ? s.lan : 'unknown'))
  }
}

async function check() {
  // Only allow page assets, metadata and the selected public subtitle repository.
  await context.route(/^https?:/i, (route) => {
    const request = route.request()
    const u = new URL(request.url())
    if (
      testing &&
      request.method() === 'GET' &&
      u.origin === 'https://api.github.com' &&
      /^\/repos\/Ajatt-Tools\/kitsunekko-mirror\/git\/(trees\/main:subtitles\/anime_tv\/[^/]+|blobs\/[a-f0-9]{40})$/.test(
        u.pathname,
      )
    ) {
      const entry = { type: u.pathname.includes('/trees/') ? '目录' : '文件' }
      external.push(entry)
      pending.push(
        request.response().then((r) => {
          entry.http = r?.status()
        }),
      )
      return route.continue()
    }
    const subtitleHost = /subtitle/i.test(u.hostname)
    const allowed =
      /^(?:document|stylesheet|script|xhr|fetch)$/.test(request.resourceType()) &&
      request.method() === 'GET' &&
      u.protocol === 'https:' &&
      /(^|\.)(?:bilibili\.com|hdslb\.com|bilivideo\.(?:cn|com))$/i.test(u.hostname) &&
      (!/bilivideo\./i.test(u.hostname) || subtitleHost) &&
      !/\/upgcxcode\/|\.(?:mp4|m4s|flv|m3u8|ts|mp3|m4a|aac|webm|ogg|wav|mkv|mov)(?:$|[?#])/i.test(u.href)
    if (!allowed) return route.abort()
    if (u.hostname === 'api.bilibili.com' && (u.pathname === seasonPath || listPaths.has(u.pathname))) {
      const entry = { path: u.pathname }
      for (const key of ['ep_id', 'aid', 'cid', 'oid', 'pid']) {
        const value = u.searchParams.get(key)
        if (value && /^\d+$/.test(value)) entry[key] = value
      }
      if (u.pathname === playerPath)
        entry.onlyAidCid = [...u.searchParams.keys()].sort().join(',') === 'aid,cid'
      const requests = testing ? probe : site
      requests.push(entry)
      pending.push(
        inspect(request, entry).catch(() => {
          entry.unreadable = true
        }),
      )
    }
    return route.continue()
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const panel = await context.newPage()
  const video = await context.newPage()
  // Finish the player bootstrap before polling the active tab. A restricted
  // episode may never request metadata, so do not require this first response.
  const startup = video
    .waitForResponse(
      (response) => {
        const u = new URL(response.url())
        return u.hostname === 'api.bilibili.com' && listPaths.has(u.pathname)
      },
      { timeout: 6000 },
    )
    .catch(() => null)
  const res = await video.goto('https://www.bilibili.com/bangumi/play/' + episode, { waitUntil: 'load' })
  assert.ok(res?.ok(), '番剧页 HTTP ' + res?.status())
  assert.ok(new URL(video.url()).pathname.endsWith('/' + episode), '未进入指定单集')
  await startup
  const restricted = await video.evaluate(
    () =>
      document.body.innerText.match(
        /所在的地区无法观看|所在地区不支持|因版权原因.{0,8}无法|本视频已下架|开通大会员观看|登录后观看正片/,
      )?.[0],
  )
  console.log({ episode, 页面标题: await video.title(), 限制: restricted || '未见明确限制' })
  if (restricted) {
    console.log('受限，停止该集测试。未验证扩展字幕请求。')
    process.exitCode = 2
    return
  }

  // Do not credit Bilibili's own startup calls to the extension. Additionally
  // observe the actual MAIN-world requests dispatched by the panel, without
  // changing their arguments, response or network behavior.
  await panel.addInitScript(() => {
    const api = chrome.scripting
    const execute = api.executeScript.bind(api)
    window.apiCalls = []
    api.executeScript = function (options, ...rest) {
      const endpoint = options.args?.[0]
      if (typeof endpoint === 'string' && endpoint.startsWith('https://api.bilibili.com/')) {
        const { pathname: path, searchParams } = new URL(endpoint)
        if (/^\/(x\/player\/(wbi\/)?v2|x\/v2\/subtitle\/web\/view|pgc\/view\/web\/season)$/.test(path)) {
          const call = { path }
          for (const key of ['ep_id', 'aid', 'cid']) {
            const value = searchParams.get(key)
            if (value && /^[1-9]\d*$/.test(value)) call[key] = value
          }
          if (path === '/x/player/wbi/v2')
            call.onlyAidCid = [...searchParams.keys()].sort().join(',') === 'aid,cid'
          window.apiCalls.push(call)
        }
      }
      return execute(options, ...rest)
    }
  })
  testing = true
  await panel.goto(new URL('/sidepanel.html', worker.url()).href)
  await video.bringToFront()
  const chat = panel.locator('.chat-panel[data-ready=true]:has(button[title="阅读视图"])')
  await chat.waitFor({ state: 'attached' })
  const title = await chat.locator('.chat-title h1').innerText()
  const result = await panel.evaluate(async (episode) => {
    const lesson = await new Promise((resolve, reject) => {
      const req = indexedDB.open('NekoYomi')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const db = req.result
        const read = db.transaction('lessons', 'readonly').objectStore('lessons').get(episode)
        read.onerror = () => reject(read.error)
        read.onsuccess = () => resolve(read.result)
        db.close()
      }
    })
    const lines = lesson?.lines ?? []
    return {
      calls: window.apiCalls,
      source: lesson?.source,
      language: lesson?.language,
      total: lines.length,
      ja: lines.filter((l) => l.ja).length,
      zh: lines.filter((l) => l.zh).length,
      inSample:
        episode === 'ep779775'
          ? lines.filter((l) => l.ja && l.start >= 461 && l.start < 585).length
          : undefined,
      externalTrack: !!lesson?.community?.file,
    }
  }, episode)
  const reason = result.total ? '' : await chat.locator('.chat-start p').innerText()
  await Promise.all(pending)
  console.log({
    站点请求: site,
    扩展阶段请求: probe,
    字幕库请求: external,
    扩展标题: title,
    原因: reason,
    ...result,
  })
  const [season, player] = result.calls
  assert.ok(season?.path === seasonPath && season.ep_id === id, '扩展应先用当前 ep_id 读取番剧信息')
  assert.ok(
    player?.path === playerPath && player.onlyAidCid && player.aid && player.cid,
    '扩展第二步必须请求 /x/player/wbi/v2，且只发送 aid 和 cid',
  )
  const index = probe.findIndex((r) => r.path === seasonPath && r.ep_id === id)
  assert.ok(index >= 0, '未观测到扩展的番剧信息请求')
  const requests = probe
    .slice(index + 1)
    .filter((r) =>
      result.calls.some(
        (call) => call.path === r.path && call.aid === r.aid && call.cid === r.cid && call.ep_id === r.ep_id,
      ),
    )
  assert.ok(
    requests[0]?.path === playerPath && requests[0].onlyAidCid,
    '未观测到仅含 aid 和 cid 的首个字幕列表请求',
  )
  if (result.total > 0) {
    if (result.source === 'community') {
      assert.ok(
        result.externalTrack && result.ja > 0 && external.some((r) => r.type === '文件' && r.http === 200),
      )
    } else if (result.ja > 0) assert.equal(external.length, 0)
    assert.ok(
      requests.some((r) => r.http === 200),
      '没有成功的字幕接口响应',
    )
    return
  }
  if (!reason.includes('没有可读取的独立字幕轨') && /登录|地区|版权|会员/.test(reason)) {
    assert.ok(
      requests.some((r) => r.http && !r.failed),
      '字幕请求全部失败',
    )
    console.log('受限，无法验证字幕内容。')
    return
  }
  assert.ok(/没有可读取的独立字幕轨|AJATT 也未匹配到/.test(reason), '扩展未完成字幕查询')
  assert.ok(
    requests.some((r) => r.http === 200 && ((r.code === 0 && r.tracks?.length === 0) || r.empty)),
    '没有成功返回空轨的接口，无法确认无可用字幕',
  )
}
try {
  await check()
} catch (error) {
  // Never echo Playwright's call log, signed requests or response bodies.
  console.error(
    error.code === 'ERR_ASSERTION'
      ? error.message
      : '直连测试失败 ' + (error.message?.match(/net::ERR_[A-Z_]+/)?.[0] || error.name),
  )
  process.exitCode = 1
} finally {
  await context.close()
}
