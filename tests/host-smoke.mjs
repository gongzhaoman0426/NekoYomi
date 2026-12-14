import { readFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
const manifest = JSON.parse(
  readFileSync(
    join(
      process.env.HOME,
      'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.nekoyomi.chatgpt.json',
    ),
  ),
)
assert.deepEqual(
  manifest.allowed_origins,
  ['chrome-mv3', 'chrome-mv3-dev'].map(
    (dir) =>
      'chrome-extension://' +
      createHash('sha256')
        .update(join(process.cwd(), '.output', dir))
        .digest('hex')
        .slice(0, 32)
        .replace(/[0-9a-f]/g, (s) => String.fromCharCode(97 + parseInt(s, 16))) +
      '/',
  ),
)
async function send(req) {
  const payload = Buffer.from(JSON.stringify(req))
  const len = Buffer.alloc(4)
  len.writeUInt32LE(payload.length)
  const child = spawn(manifest.path, [manifest.allowed_origins[0]], {
    env: { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    timeout: 35000,
  })
  child.stdin.write(Buffer.concat([len, payload]))
  child.stderr.pipe(process.stderr)
  let response = Buffer.alloc(0)
  for await (const chunk of child.stdout) {
    response = Buffer.concat([response, chunk])
    if (response.length >= 4 && response.length >= response.readUInt32LE(0) + 4) {
      child.stdin.end()
      break
    }
  }
  assert.equal(response.readUInt32LE(0), response.length - 4)
  return JSON.parse(response.subarray(4))
}
const account = await send({ type: 'status' })
console.log('account type:', account.type, account.connected)
assert.equal(account.type, 'account')
const result = await send({ type: 'speech', kana: 'うみべ' })
assert.equal(result.type, 'speech', result.message)
const mp3 = Buffer.from(result.audio, 'base64')
execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'null', '-'], { input: mp3 })
console.log('Microsoft MP3 verified', mp3.length)
