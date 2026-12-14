import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') throw new Error('当前连接程序支持 macOS 版 Chrome。')
const root = fileURLToPath(new URL('../', import.meta.url))
const nativeHost = path.join(root, 'native', 'host.mjs')
await access(nativeHost)
const support = path.join(homedir(), 'Library', 'Application Support')
const launcher = path.join(support, 'NekoYomi', 'bin', 'chatgpt-host')
const name = 'com.nekoyomi.chatgpt'
const manifest = path.join(support, 'Google', 'Chrome', 'NativeMessagingHosts', name + '.json')

function unpackedOrigin(dir) {
  // Chrome derives unpacked-extension IDs from the absolute directory when the manifest has no key.
  const hash = createHash('sha256').update(dir).digest('hex').slice(0, 32)
  const id = hash.replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)))
  return 'chrome-extension://' + id + '/'
}

async function atomicWrite(file, contents, mode) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const staging = file + '.' + randomUUID()
  await writeFile(staging, contents, { flag: 'wx', mode })
  await rename(staging, file)
}
const old = await readFile(manifest, 'utf8').catch((error) => {
  if (error.code !== 'ENOENT') throw error
})
if (old && JSON.parse(old).path !== launcher)
  throw new Error('同名本机程序已指向其他路径，请先检查 ' + manifest)

const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
// Chrome's GUI environment usually lacks Homebrew and version-manager PATH entries.
let uv
try {
  uv = execFileSync('/usr/bin/which', ['uv'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim()
} catch {
  console.warn('未找到 uv。ChatGPT 可独立使用，启用微软发音前请安装 uv 并重新运行此命令。')
}
const helper = path.join(path.dirname(launcher), 'keychain')
const stagingHelper = helper + '.' + randomUUID()
await mkdir(path.dirname(helper), { recursive: true, mode: 0o700 })
try {
  execFileSync(
    '/usr/bin/clang',
    [
      '-O2',
      path.join(root, 'native', 'keychain.c'),
      '-framework',
      'Security',
      '-framework',
      'CoreFoundation',
      '-o',
      stagingHelper,
    ],
    { stdio: 'inherit' },
  )
  await rename(stagingHelper, helper)
} finally {
  await rm(stagingHelper, { force: true })
}
await atomicWrite(
  launcher,
  [
    '#!/bin/sh',
    'export NEKOYOMI_KEYCHAIN_HELPER=' + quote(helper),
    ...(uv ? ['export NEKOYOMI_UV=' + quote(path.resolve(uv))] : []),
    'exec ' + quote(process.execPath) + ' ' + quote(nativeHost) + ' "$@"',
    '',
  ].join('\n'),
  0o700,
)
const allowed = ['chrome-mv3', 'chrome-mv3-dev'].map((dir) => unpackedOrigin(path.join(root, '.output', dir)))
await atomicWrite(
  manifest,
  JSON.stringify(
    {
      name,
      description: 'NekoYomi ChatGPT, Microsoft speech and local Whisper',
      path: launcher,
      type: 'stdio',
      allowed_origins: allowed,
    },
    null,
    2,
  ) + '\n',
  0o600,
)
console.log('已为当前用户注册 NekoYomi 的 Chrome 连接程序。')
