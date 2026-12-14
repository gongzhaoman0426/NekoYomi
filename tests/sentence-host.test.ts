import assert from 'node:assert/strict'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { endianness, tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { serveNative } from '../native/host.mjs'
import { synthesize, synthesizeSentence } from '../native/speech.mjs'

it('checks the Unicode length and rejects markup, control characters and empty speech before synthesis', () => {
  const signal = AbortSignal.abort()
  for (const invalid of [
    undefined,
    null,
    123,
    '',
    '　',
    '…！？',
    '\uD800猫',
    '猫\n',
    '\u0000猫',
    '\u202e猫',
    '猫\u2028犬',
    '<speak>猫</speak>',
    '𠮷'.repeat(201),
  ]) {
    assert.throws(() => synthesizeSentence(invalid, signal), /纯文本/)
  }
  assert.throws(() => synthesizeSentence('𠮷'.repeat(200), signal), { name: 'AbortError' })
  assert.throws(() => synthesize('日本語', signal), /假名/)
  assert.throws(() => synthesize('あ'.repeat(73), signal), /假名/)
  assert.throws(() => synthesize('あ'.repeat(72), signal), { name: 'AbortError' })
})

async function speak(request: object) {
  const input = new PassThrough()
  const output = new PassThrough()
  const done = serveNative(input, output)
  const data = Buffer.from(JSON.stringify({ type: 'speech', ...request }))
  const prefix = Buffer.alloc(4)
  if (endianness() === 'LE') prefix.writeUInt32LE(data.length)
  else prefix.writeUInt32BE(data.length)
  input.write(Buffer.concat([prefix, data]))
  await done
  const response = output.read()
  return JSON.parse(response.subarray(4).toString('utf8'))
}

it('dispatches one reading per native request and sends the text on stdin without changing the command', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'nekoyomi-test-speech-'))
  const stub = join(dir, 'uv')
  const old = process.env.NEKOYOMI_UV
  // Echo arguments and UTF-8 stdin in place of running Python or contacting Microsoft.
  await writeFile(stub, '#!/bin/sh\nprintf "%s\\n" "$@"\ncat\n', { mode: 0o700 })
  t.after(async () => {
    if (old == null) delete process.env.NEKOYOMI_UV
    else process.env.NEKOYOMI_UV = old
    await unlink(stub)
    await rmdir(dir)
  })
  process.env.NEKOYOMI_UV = stub
  const script = fileURLToPath(new URL('../native/speech.py', import.meta.url))
  const text = '明日は朝8時に、JRの駅で会いましょう。'
  const kana = 'とうきょう'
  for (const request of [{ text }, { kana }]) {
    const response = await speak(request)
    assert.equal(response.type, 'speech')
    assert.equal(
      Buffer.from(response.audio, 'base64').toString(),
      ['run', '--no-config', '--script', script, request.text ?? request.kana].join('\n'),
    )
  }
  for (const request of [{}, { text, kana }, { kana: text }, { text: null }]) {
    assert.equal((await speak(request)).type, 'error')
  }
})
