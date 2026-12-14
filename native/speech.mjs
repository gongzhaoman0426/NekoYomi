import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./speech.py', import.meta.url))

export function synthesize(kana, signal) {
  if (typeof kana !== 'string' || !/^[ぁ-ゖゝゞァ-ヺヽヾー・]{1,72}$/u.test(kana)) {
    throw new Error('发音需要 1 到 72 个日语假名。')
  }
  return synthesizeText(kana, signal)
}

// Keep the original kanji, numbers and punctuation for contextual pronunciation.
// The Unicode flag counts code points, including supplementary-plane kanji.
export function synthesizeSentence(text, signal) {
  if (
    typeof text !== 'string' ||
    !/^[^<>\p{C}\p{Zl}\p{Zp}]{1,200}$/u.test(text) ||
    !/[\p{L}\p{N}]/u.test(text)
  ) {
    throw new Error('整句朗读需要 1 到 200 个字符的纯文本。')
  }
  return synthesizeText(text, signal)
}

/** Send a single reading over stdin. Only its MP3 comes back. */
function synthesizeText(text, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.env.NEKOYOMI_UV || 'uv',
      ['run', '--no-config', '--script', script],
      {
        encoding: 'buffer',
        timeout: 25_000,
        signal,
        maxBuffer: 720 * 1024,
      },
      (error, audio) => {
        if (signal.aborted) reject(signal.reason)
        else if (error?.code === 'ENOENT')
          reject(new Error('微软发音需要 uv，请安装 uv 后重新运行 pnpm chatgpt:install。'))
        else if (error?.killed) reject(new Error('微软发音请求超时，请稍后重试。'))
        else if (error || audio.length === 0)
          reject(new Error('无法获取微软发音，请检查网络和 edge-tts 依赖后重试。'))
        else resolve(audio.toString('base64'))
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(text)
  })
}
