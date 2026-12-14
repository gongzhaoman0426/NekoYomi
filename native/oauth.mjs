// OpenAI's dynamic public-client flow for locally hosted apps:
// https://developers.openai.com/siwc/token-sharing-open-source/sign-in
import { spawn, execFile } from 'node:child_process'
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const issuer = 'https://auth.openai.com'
const resource = 'https://api.openai.com/v1'
const dynamicClient = 'dynamic_agent_client'
const directPermission = 'chatgpt.tokens.use.direct'
const scopes = 'openid profile email offline_access resource.invoke ' + directPermission
const helper = process.env.NEKOYOMI_KEYCHAIN_HELPER ?? fileURLToPath(new URL('./keychain', import.meta.url))
const storageDir = join(homedir(), 'Library', 'Application Support', 'NekoYomi')
const nonceValue = () => randomBytes(32).toString('base64url')

function keychain(command, data) {
  return new Promise((resolve, reject) => {
    const child = execFile(helper, [command], { maxBuffer: 8 * 1024 * 1024 }, (error, contents) => {
      if (error)
        reject(new Error('无法访问 NekoYomi 的 macOS 钥匙串，请确认钥匙串已解锁、本机连接器安装正确。'))
      else resolve(contents)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(data)
  })
}

async function locked(run) {
  await mkdir(storageDir, { mode: 0o700, recursive: true })
  const child = spawn(helper, ['lock', join(storageDir, 'oauth.lock')], { stdio: ['pipe', 'pipe', 'ignore'] })
  const ended = new Promise((resolve) => {
    child.once('error', resolve)
    child.once('close', resolve)
  })
  try {
    const acquired = await Promise.race([
      new Promise((resolve) => child.stdout.once('data', (data) => resolve(data.toString() === 'locked\n'))),
      ended.then(() => false),
    ])
    if (!acquired) throw new Error('无法启动 NekoYomi 钥匙串助手，请重新安装本机连接器。')
    return await run()
  } finally {
    child.stdin.end()
    await ended
  }
}

const localStorage = {
  async read() {
    const text = await keychain('read')
    return text ? JSON.parse(text) : { registrations: [] }
  },
  async write(record) {
    await keychain('write', JSON.stringify(record))
  },
  lock: locked,
}

function launch(url) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/open', [url], (error) =>
      error ? reject(new Error('无法打开默认浏览器完成 ChatGPT 授权。')) : resolve(),
    )
  })
}

function publicStatus(store, notice) {
  const selected = store.registrations.find((r) => r.clientId === store.active)
  const accounts = store.registrations.map((r) => ({ clientId: r.clientId, label: r.label }))
  const connected = !!selected?.tokens?.scopes.includes(directPermission)
  if (selected?.tokens && !connected && !notice) notice = '当前账号尚未授权使用 ChatGPT 套餐，请重新授权。'
  return {
    connected,
    accounts,
    ...(selected && { account: selected.label, clientId: selected.clientId }),
    ...(notice && { notice }),
  }
}

async function httpJson(fetchImpl, url, options = {}) {
  const signal = AbortSignal.timeout(20_000)
  const response = await fetchImpl(url, {
    ...options,
    redirect: 'error',
    signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const code = typeof data.error === 'string' ? data.error : data.error?.code
    const error = new Error(
      'ChatGPT 授权服务请求失败（HTTP ' +
        response.status +
        (typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code) ? '，' + code : '') +
        '）。',
    )
    error.code = code
    throw error
  }
  return data
}

async function validateId(token, clientId, nonce, subject, fetchImpl, signal) {
  const fail = () => new Error('ChatGPT 返回的身份令牌未通过验证，请重新登录。')
  if (typeof token !== 'string') throw fail()
  const parts = token.split('.')
  if (parts.length !== 3 || parts.some((s) => !/^[A-Za-z0-9_-]+$/.test(s))) throw fail()
  let header, claims
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url'))
    claims = JSON.parse(Buffer.from(parts[1], 'base64url'))
  } catch {
    throw fail()
  }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.crit !== undefined)
    throw fail()
  const jwks = await httpJson(fetchImpl, issuer + '/.well-known/jwks.json', { signal })
  const matches = (jwks.keys ?? []).filter(
    (key) =>
      key.kid === header.kid &&
      key.kty === 'RSA' &&
      (!key.use || key.use === 'sig') &&
      (!key.alg || key.alg === 'RS256'),
  )
  if (matches.length !== 1) throw fail()
  const key = createPublicKey({ key: matches[0], format: 'jwk' })
  if (
    !verify('RSA-SHA256', Buffer.from(parts.slice(0, 2).join('.')), key, Buffer.from(parts[2], 'base64url'))
  )
    throw fail()
  const now = Date.now() / 1000
  const aud = Array.isArray(claims?.aud) ? claims.aud : [claims?.aud]
  if (
    claims?.iss !== issuer ||
    !aud.includes(clientId) ||
    ((claims.azp != null || aud.length > 1) && claims.azp !== clientId) ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= now ||
    !Number.isFinite(claims.iat) ||
    claims.iat > now + 60 ||
    (claims.nbf != null && (!Number.isFinite(claims.nbf) || claims.nbf > now + 60)) ||
    typeof claims.sub !== 'string' ||
    !claims.sub ||
    (subject && claims.sub !== subject) ||
    (nonce && claims.nonce !== nonce)
  )
    throw fail()
  return claims
}

function tokenSet(data, previous, isRefresh = false) {
  if (
    typeof data.access_token !== 'string' ||
    !data.access_token ||
    typeof data.token_type !== 'string' ||
    data.token_type.toLowerCase() !== 'bearer' ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 0
  )
    throw new Error('ChatGPT 授权服务返回的凭据不完整。')
  const granted =
    typeof data.scope === 'string'
      ? data.scope.split(/\s+/).filter(Boolean)
      : isRefresh
        ? (previous?.scopes ?? [])
        : []
  if (
    !isRefresh &&
    granted.includes('offline_access') &&
    (typeof data.refresh_token !== 'string' || !data.refresh_token)
  ) {
    throw new Error('ChatGPT 未返回用于续期的凭据，请重新登录。')
  }
  // SIWC rotates on every refresh. If a server returns only an access token, use
  // its remaining lifetime without replaying the old, possibly consumed refresh token.
  const refreshToken =
    typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : undefined
  return {
    accessToken: data.access_token,
    refreshToken,
    idToken: data.id_token ?? previous?.idToken,
    scopes: granted,
    expires: Date.now() + data.expires_in * 1000,
  }
}

// Only the short-lived local launch link appears in the child process argv.
// Login hints are sent by HTTP redirect directly to the OpenAI authorize endpoint.
async function browserGrant(reg, hostId, openBrowser, signal) {
  const verifier = nonceValue(),
    state = nonceValue(),
    nonce = nonceValue(),
    launchPath = '/start/' + nonceValue()
  const server = createServer()
  const timeout = AbortSignal.timeout(5 * 60_000)
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout
  let settle, fail
  const result = new Promise((resolve, reject) => {
    settle = resolve
    fail = reject
  })
  const abort = () => fail(new Error('ChatGPT 登录已取消或超时。'))
  let callback, authorize
  let launched = false
  server.on('request', (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    if (req.method !== 'GET' || req.headers.host !== callback?.host) {
      res.writeHead(400)
      res.end()
      return
    }
    const target = req.url
    if (!target?.startsWith('/') || target.startsWith('//') || target.includes('\\')) {
      res.writeHead(400)
      res.end()
      return
    }
    let url
    try {
      url = new URL(target, callback)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    if (url.pathname === launchPath && !launched) {
      launched = true
      res.writeHead(302, { Location: authorize.href })
      res.end()
      return
    }
    if (url.pathname !== callback.pathname) {
      res.writeHead(404)
      res.end()
      return
    }
    if (url.searchParams.getAll('state').length !== 1 || url.searchParams.get('state') !== state) {
      res.writeHead(400)
      res.end('授权请求不匹配。')
      return
    }
    const error = url.searchParams.get('error')
    const code = url.searchParams.get('code'),
      issued = url.searchParams.get('client_id')
    const clientId = issued || reg?.clientId
    if (
      error ||
      !code ||
      !clientId ||
      clientId === dynamicClient ||
      !/^[\w.~-]{1,256}$/.test(clientId) ||
      (reg && reg.clientId !== clientId)
    ) {
      res.writeHead(400)
      res.end('授权未完成，可返回 NekoYomi。')
      fail(
        new Error(
          error === 'access_denied'
            ? '你已取消 ChatGPT 授权。'
            : 'ChatGPT 登录回调不完整，或与当前账号不匹配。',
        ),
      )
      return
    }
    res.end('ChatGPT 已返回授权结果。请回到 NekoYomi 查看连接状态。')
    settle({ code, clientId, verifier, nonce, redirectUri: callback.href })
  })
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    active.throwIfAborted()
    callback = new URL('http://127.0.0.1:' + server.address().port + '/auth/callback')
    authorize = new URL('/api/accounts/authorize', issuer)
    authorize.search = new URLSearchParams({
      client_id: reg?.clientId ?? dynamicClient,
      ext_agent_host_id: hostId,
      response_type: 'code',
      redirect_uri: callback.href,
      scope: scopes,
      resource,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString()
    if (!reg) authorize.searchParams.set('agent_name_hint', 'NekoYomi')
    if (reg?.tokens?.idToken) authorize.searchParams.set('id_token_hint', reg.tokens.idToken)
    if (reg?.email) authorize.searchParams.set('login_hint', reg.email)
    if (reg?.tokens && !reg.tokens.scopes.includes(directPermission))
      authorize.searchParams.set('prompt', 'consent')
    active.addEventListener('abort', abort, { once: true })
    void Promise.resolve()
      .then(() => openBrowser(new URL(launchPath, callback).href))
      .catch(fail)
    return await result
  } finally {
    active.removeEventListener('abort', abort)
    server.close()
    server.closeIdleConnections()
  }
}

export function createOAuth({ storage = localStorage, fetchImpl = fetch, openBrowser = launch } = {}) {
  const postGrant = (form, signal) =>
    httpJson(fetchImpl, issuer + '/api/accounts/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ ...form, resource }),
      signal,
    })
  async function getStatus() {
    return publicStatus(await storage.read())
  }

  async function signIn({ signal, clientId } = {}) {
    const attempt = nonceValue()
    const { hostId, reg } = await storage.lock(async () => {
      const store = await storage.read()
      const id = clientId ?? store.active
      const reg = id === 'new' || !id ? undefined : store.registrations.find((r) => r.clientId === id)
      if (id && id !== 'new' && !reg) throw new Error('找不到选择的 ChatGPT 账号。')
      store.hostId ??= 'urn:uuid:' + randomUUID()
      store.attempt = attempt
      await storage.write(store)
      return { hostId: store.hostId, reg }
    })
    const grant = await browserGrant(reg, hostId, openBrowser, signal)
    signal?.throwIfAborted()
    const data = await postGrant(
      {
        grant_type: 'authorization_code',
        client_id: grant.clientId,
        code: grant.code,
        code_verifier: grant.verifier,
        redirect_uri: grant.redirectUri,
      },
      signal,
    )
    const claims = await validateId(
      data.id_token,
      grant.clientId,
      grant.nonce,
      reg?.subject,
      fetchImpl,
      signal,
    )
    const tokens = tokenSet(data)
    return storage.lock(async () => {
      const store = await storage.read()
      signal?.throwIfAborted()
      if (store.attempt !== attempt) throw new Error('登录状态已变更，请返回设置查看当前账号。')
      const known = store.registrations.find((r) => r.clientId === grant.clientId)
      if (known && known.subject !== claims.sub) throw new Error('当前授权与保存的账号不匹配。')
      const email = typeof claims.email === 'string' ? claims.email : undefined
      const idx = store.registrations.findIndex((r) => r.clientId === grant.clientId)
      const record = {
        clientId: grant.clientId,
        subject: claims.sub,
        email,
        label: (email || 'ChatGPT 账号') + ' · ' + (idx < 0 ? store.registrations.length + 1 : idx + 1),
        tokens,
      }
      if (idx >= 0) store.registrations[idx] = record
      else store.registrations.push(record)
      store.active = record.clientId
      delete store.attempt
      await storage.write(store)
      return publicStatus(store)
    })
  }

  async function signOut() {
    return storage.lock(async () => {
      const store = await storage.read()
      const reg = store.registrations.find((r) => r.clientId === store.active)
      const refresh = reg?.tokens?.refreshToken
      let notice
      if (refresh) {
        for (let i = 0; i < 2; i++) {
          try {
            const discovery = await httpJson(fetchImpl, issuer + '/.well-known/openid-configuration')
            const endpoint = new URL(discovery.revocation_endpoint)
            if (discovery.issuer !== issuer || endpoint.origin !== issuer) throw new Error()
            const reply = await fetchImpl(endpoint.href, {
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.timeout(10_000),
              body: new URLSearchParams({
                token: refresh,
                token_type_hint: 'refresh_token',
                client_id: reg.clientId,
              }),
            })
            if (reply.ok) {
              notice = undefined
              break
            }
            if (reply.status < 500) {
              notice = '已在本机退出。请在 ChatGPT 设置中确认此应用的授权状态。'
              break
            }
          } catch {
            /* A second bounded attempt covers a transient failure. */
          }
          notice = '已在本机退出。请在 ChatGPT 设置中确认此应用的授权状态。'
          if (!i) await new Promise((resolve) => setTimeout(resolve, 300))
        }
      }
      if (reg) delete reg.tokens
      delete store.attempt
      await storage.write(store)
      return publicStatus(store, notice)
    })
  }

  async function getAuthorization({ signal } = {}) {
    return storage.lock(async () => {
      signal?.throwIfAborted()
      const store = await storage.read()
      const reg = store.registrations.find((r) => r.clientId === store.active)
      if (!reg?.tokens) throw new Error('请先在 NekoYomi 设置中使用 ChatGPT 登录。')
      if (!reg.tokens.scopes.includes(directPermission))
        throw new Error('请在设置中授权 NekoYomi 使用 ChatGPT 套餐。')
      if (reg.tokens.expires > Date.now() + (reg.tokens.refreshToken ? 60_000 : 0))
        return { accessToken: reg.tokens.accessToken }
      if (!reg.tokens.refreshToken) throw new Error('ChatGPT 授权已过期，请重新登录。')
      let data
      try {
        // Finish the rotation and commit its replacement even if the caller cancels meanwhile.
        data = await postGrant({
          grant_type: 'refresh_token',
          client_id: reg.clientId,
          refresh_token: reg.tokens.refreshToken,
        })
      } catch (error) {
        if (
          ![
            'invalid_grant',
            'invalid_refresh_token',
            'token_expired',
            'refresh_token_expired',
            'refresh_token_invalidated',
            'refresh_token_reused',
          ].includes(error.code)
        )
          throw error
        delete reg.tokens
        await storage.write(store)
        throw new Error('ChatGPT 授权已失效，请重新登录。')
      }
      if (data.id_token) await validateId(data.id_token, reg.clientId, undefined, reg.subject, fetchImpl)
      reg.tokens = tokenSet(data, reg.tokens, true)
      await storage.write(store)
      signal?.throwIfAborted()
      if (!reg.tokens.scopes.includes(directPermission))
        throw new Error('ChatGPT 套餐授权已变更，请在设置中重新授权。')
      return { accessToken: reg.tokens.accessToken }
    })
  }
  return { signIn, signOut, getStatus, getAuthorization }
}
export const { signIn, signOut, getStatus, getAuthorization } = createOAuth()
