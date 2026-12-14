import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { request } from 'node:http'
import { it } from 'node:test'
import { createOAuth } from '../native/oauth.mjs'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256' }
const directScope = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'

function fixture() {
  let stored = { registrations: [] } as any
  let queue = Promise.resolve()
  let authorize: URL
  const config = {
    refreshes: 0,
    revoked: 0,
    challengeSeen: false,
    consent: true,
    audience: 'oaiapp_fixture',
    rejectNonce: false,
    tamperSignature: false,
    revokeOk: true,
    omitRotation: false,
    omitInitialScope: false,
  }
  const uid = 'oaiapp_fixture'
  const auth = createOAuth({
    storage: {
      read: async () => structuredClone(stored),
      write: async (s: unknown) => {
        stored = structuredClone(s)
      },
      lock: (run: () => Promise<any>) => {
        const done = queue.then(run)
        queue = done.catch(() => {})
        return done
      },
    },
    openBrowser: async (launch: string) => {
      const page = await fetch(launch, { redirect: 'manual' })
      assert.equal(page.status, 302)
      authorize = new URL(page.headers.get('location')!)
      assert.equal(authorize.origin, 'https://auth.openai.com')
      const callback = new URL(authorize.searchParams.get('redirect_uri')!)
      assert.equal(callback.hostname, '127.0.0.1')
      const badTarget = await new Promise((resolve, reject) => {
        const req = request(callback, { path: 'http://[broken' }, (res) => {
          res.resume()
          resolve(res.statusCode)
        })
        req.on('error', reject)
        req.end()
      })
      assert.equal(badTarget, 400)
      callback.search = new URLSearchParams({ state: 'bad', code: 'bogus' }).toString()
      assert.equal((await fetch(callback)).status, 400)
      callback.search = new URLSearchParams({
        state: authorize.searchParams.get('state')!,
        code: 'code-ok',
        client_id: uid,
      }).toString()
      await fetch(callback)
    },
    fetchImpl: async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/.well-known/jwks.json') return Response.json({ keys: [jwk] })
      if (path === '/.well-known/openid-configuration')
        return Response.json({
          issuer: 'https://auth.openai.com',
          revocation_endpoint: 'https://auth.openai.com/revoke',
        })
      const body = init?.body
      assert.ok(body instanceof URLSearchParams)
      if (path === '/revoke') {
        ++config.revoked
        assert.equal(body.get('client_id'), uid)
        assert.equal(body.get('token_type_hint'), 'refresh_token')
        assert.match(body.get('token')!, /^refresh-/)
        return new Response('', { status: config.revokeOk ? 200 : 503 })
      }
      assert.equal(path, '/api/accounts/oauth/token')
      assert.equal(body.get('client_id'), uid)
      assert.equal(body.get('resource'), 'https://api.openai.com/v1')
      if (body.get('grant_type') === 'refresh_token') {
        assert.equal(body.get('refresh_token'), 'refresh-first')
        ++config.refreshes
        return Response.json({
          token_type: 'Bearer',
          access_token: 'access-next',
          refresh_token: config.omitRotation ? undefined : 'refresh-next',
          expires_in: 3600,
        })
      }
      assert.equal(body.get('code'), 'code-ok')
      assert.equal(body.get('redirect_uri'), authorize.searchParams.get('redirect_uri'))
      assert.equal(
        createHash('sha256').update(body.get('code_verifier')!).digest('base64url'),
        authorize.searchParams.get('code_challenge'),
      )
      config.challengeSeen = true
      const now = Math.floor(Date.now() / 1000)
      const raw = [
        { alg: 'RS256', kid: jwk.kid },
        {
          iss: 'https://auth.openai.com',
          sub: 'test',
          aud: config.audience,
          nonce: config.rejectNonce ? 'wrong' : authorize.searchParams.get('nonce'),
          exp: now + 3600,
          iat: now,
          email: 'test@example.test',
        },
      ]
        .map((item) => Buffer.from(JSON.stringify(item)).toString('base64url'))
        .join('.')
      return Response.json({
        token_type: 'Bearer',
        access_token: 'access-first',
        refresh_token: 'refresh-first',
        expires_in: 3600,
        id_token:
          raw +
          '.' +
          (config.tamperSignature
            ? 'AAAA'
            : sign('RSA-SHA256', Buffer.from(raw), privateKey).toString('base64url')),
        scope: config.omitInitialScope
          ? undefined
          : config.consent
            ? directScope
            : 'openid profile email offline_access',
      })
    },
  })
  return { auth, config, state: () => stored, authorize: () => authorize }
}

it('registers a local agent with PKCE, refreshes once, signs out and reuses the same host and registration', async () => {
  const { auth, config, state, authorize } = fixture()
  assert.equal((await auth.getStatus()).connected, false)
  const signedIn = await auth.signIn()
  assert.equal(config.challengeSeen, true)
  assert.equal(authorize().searchParams.get('client_id'), 'dynamic_agent_client')
  assert.equal(authorize().searchParams.get('agent_name_hint'), 'NekoYomi')
  const host = authorize().searchParams.get('ext_agent_host_id')
  assert.match(host!, /^urn:uuid:/)
  assert.doesNotMatch(JSON.stringify(signedIn), /access-first|refresh-first|idToken/)
  assert.equal(signedIn.connected, true)
  assert.equal((await auth.getAuthorization()).accessToken, 'access-first')
  state().registrations[0].tokens.expires = Date.now() - 100
  const renewals = await Promise.all([auth.getAuthorization(), auth.getAuthorization()])
  assert.deepEqual(
    renewals.map((r) => r.accessToken),
    ['access-next', 'access-next'],
  )
  assert.equal(config.refreshes, 1)
  await auth.signOut()
  assert.equal(config.revoked, 1)
  assert.equal(state().registrations[0].tokens, undefined)
  await assert.rejects(auth.getAuthorization(), /登录/)
  await auth.signIn()
  assert.equal(authorize().searchParams.get('client_id'), 'oaiapp_fixture')
  assert.equal(authorize().searchParams.has('id_token_hint'), false)
  assert.equal(authorize().searchParams.get('ext_agent_host_id'), host)
})

it('does not use identity-only grants and obtains consent with the saved client ID', async () => {
  const { auth, config, authorize } = fixture()
  config.consent = false
  const status = await auth.signIn()
  assert.equal(status.connected, false)
  assert.match(status.notice, /授权/)
  await assert.rejects(auth.getAuthorization(), /授权/)
  config.consent = true
  assert.equal((await auth.signIn()).connected, true)
  assert.equal(authorize().searchParams.get('prompt'), 'consent')
})

it('rejects tampered identity, nonce or audience before saving a registration', async () => {
  for (const patch of [{ tamperSignature: true }, { rejectNonce: true }, { audience: 'some-other-app' }]) {
    const { auth, config, state } = fixture()
    Object.assign(config, patch)
    await assert.rejects(auth.signIn(), /身份令牌/)
    assert.equal(state().registrations.length, 0)
  }
})

it('clears local credentials when revocation is unavailable and reports remote uncertainty', async () => {
  const { auth, config } = fixture()
  await auth.signIn()
  config.revokeOk = false
  const out = await auth.signOut()
  assert.equal(config.revoked, 2)
  assert.equal(out.connected, false)
  assert.match(out.notice, /确认/)
})

it('requires an explicit initial inference grant and never replays a consumed refresh token', async () => {
  const { auth, config, state } = fixture()
  config.omitInitialScope = true
  assert.equal((await auth.signIn()).connected, false)
  await assert.rejects(auth.getAuthorization(), /授权/)
  config.omitInitialScope = false
  await auth.signIn()
  config.omitRotation = true
  state().registrations[0].tokens.expires = 0
  assert.equal((await auth.getAuthorization()).accessToken, 'access-next')
  assert.equal(state().registrations[0].tokens.refreshToken, undefined)
  state().registrations[0].tokens.expires = 0
  await assert.rejects(auth.getAuthorization(), /过期/)
  assert.equal(config.refreshes, 1)
})
