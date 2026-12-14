// Test the installed host and model, using only our original Japanese sample.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const manifest = JSON.parse(
  readFileSync(
    join(
      homedir(),
      'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.nekoyomi.chatgpt.json',
    ),
    'utf8',
  ),
)

async function native(request) {
  const host = spawn(manifest.path, [manifest.allowed_origins[0]], {
    env: { HOME: homedir(), PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    timeout: 120000,
  })
  const data = Buffer.from(JSON.stringify(request))
  const prefix = Buffer.alloc(4)
  prefix.writeUInt32LE(data.length)
  host.stdin.write(Buffer.concat([prefix, data]))
  let buffer = Buffer.alloc(0)
  let result
  const progress = []
  for await (const block of host.stdout) {
    buffer = Buffer.concat([buffer, block])
    while (buffer.length >= 4) {
      const end = buffer.readUInt32LE(0) + 4
      if (end > buffer.length) break
      const message = JSON.parse(buffer.subarray(4, end))
      buffer = buffer.subarray(end)
      if (message.type === 'progress') progress.push(message.percent)
      else {
        result = message
        host.stdin.end()
      }
    }
  }
  assert.ok(result, '未收到本机程序回复')
  assert.notEqual(result.type, 'error', result.message)
  if (request.type === 'whisper') {
    if (result.cues?.length) assert.ok(progress.length > 1)
    assert.ok(progress.every((p, i) => p >= 0 && p <= 100 && (!i || p > progress[i - 1])))
  }
  return result
}

for (const format of ['pcm', 'dash']) {
  assert.equal((await native({ type: 'whisperStatus', format })).type, 'whisperReady')
  const args =
    format === 'pcm'
      ? ['-t', '17', '-ar', '16000', '-ac', '1', '-f', 's16le']
      : ['-c:a', 'aac', '-b:a', '64k', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4']
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', 'public/station.mp3', ...args, 'pipe:1'])
  const result = await native({ type: 'whisper', format, audio: bytes.toString('base64') })
  assert.equal(result.type, 'transcript')
  assert.ok(result.cues.length >= 2, '没有返回带时间的台词')
  assert.match(result.cues.map((c) => c.text).join(''), /駅|海辺|電車|猫/)
  assert.ok(
    result.cues.every(
      (c, i) =>
        c.start >= 0 &&
        c.end > c.start &&
        (!i || c.start >= result.cues[i - 1].start) &&
        c.end <= (format === 'pcm' ? 17 : 47),
    ),
  )
  console.log(format, result.cues.length, '句', result.cues[0])
}

// A non-silent tone passes the volume threshold. It should never generate dialogue.
const tone = Buffer.alloc(12 * 16000 * 2)
for (let i = 0; i < tone.length / 2; i++) {
  tone.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / 16000)), i * 2)
}
const music = await native({ type: 'whisper', format: 'pcm', audio: tone.toString('base64') })
assert.deepEqual(music.cues, [])
console.log('✓ 12 秒纯音没有生成虚假字幕')
