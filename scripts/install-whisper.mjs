import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'

if (process.platform !== 'darwin') throw new Error('NekoYomi 的本机转写程序目前支持 macOS。')

const home = join(homedir(), 'Library', 'Application Support', 'NekoYomi', 'whisper')
const version = '1.8.2'
const archiveHash = 'bcee25589bb8052d9e155369f6759a05729a2022d2a8085c1aa4345108523077'
const model = 'ggml-large-v3-turbo-q5_0.bin'
// Pin the upstream Hugging Face LFS object, including when using a mirror or local copy.
const modelHash = '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
const vadModel = 'ggml-silero-v6.2.0.bin'
const vadHash = '2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987'

async function digest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

function download(url, file) {
  // -q must be the first option to ignore user curl configs and proxy defaults.
  execFileSync(
    '/usr/bin/curl',
    [
      '-q',
      '--proxy',
      '',
      '--noproxy',
      '*',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--connect-timeout',
      '12',
      '--max-time',
      '900',
      '--speed-limit',
      '8192',
      '--speed-time',
      '45',
      '--fail',
      '--location',
      '--show-error',
      '--silent',
      '--output',
      file,
      url,
    ],
    { stdio: 'inherit' },
  )
}

async function check(file, expected) {
  if ((await digest(file)) !== expected) throw new Error('文件 SHA-256 校验失败，已中止安装。')
}

async function build(dir) {
  const archive = join(dir, 'whisper.tar.gz')
  const source = join(dir, 'whisper.cpp-' + version)
  const out = join(dir, 'build')
  try {
    execFileSync('cmake', ['--version'])
  } catch {
    throw new Error('请先安装 CMake 和 Xcode 命令行工具，再运行 pnpm whisper:install。')
  }
  console.log('正在直连下载并编译 whisper.cpp ' + version + '（Metal）…')
  download('https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/refs/tags/v' + version, archive)
  await check(archive, archiveHash)
  execFileSync('/usr/bin/tar', ['-xzf', archive, '-C', dir])
  // A release tarball has no .git metadata. Show CMake diagnostics only on failure.
  execFileSync(
    'cmake',
    [
      '-S',
      source,
      '-B',
      out,
      '-DCMAKE_BUILD_TYPE=Release',
      '-DWHISPER_BUILD_TESTS=OFF',
      '-DWHISPER_BUILD_SERVER=OFF',
      '-DBUILD_SHARED_LIBS=OFF',
      '-DGGML_METAL=ON',
      '-DGGML_METAL_EMBED_LIBRARY=ON',
    ],
    { stdio: 'pipe' },
  )
  const jobs = String(Math.min(6, availableParallelism()))
  execFileSync(
    'cmake',
    ['--build', out, '--config', 'Release', '--target', 'whisper-cli', 'vad-speech-segments', '-j', jobs],
    {
      stdio: 'pipe',
    },
  )
  const cli = join(out, 'bin', 'whisper-cli')
  await rename(join(out, 'bin', 'vad-speech-segments'), join(dir, 'vad-speech-segments'))
  await rename(cli, join(dir, 'whisper-cli'))
  await rename(join(source, 'LICENSE'), join(dir, 'LICENSE.whisper.cpp'))
  await writeFile(join(dir, 'build-id'), await buildId(dir))
}

async function buildId(dir) {
  return [
    version,
    await digest(join(dir, 'whisper-cli')),
    await digest(join(dir, 'vad-speech-segments')),
  ].join(':')
}

async function getModel(file, repo, name, hash, local) {
  if (local) {
    await copyFile(local, file)
    await check(file, hash)
    return
  }
  for (const host of ['huggingface.co', 'hf-mirror.com']) {
    console.log('正在从 ' + host + ' 直连下载 ' + name + '…')
    try {
      download('https://' + host + '/' + repo + '/resolve/main/' + name, file)
      await check(file, hash)
      return
    } catch (error) {
      if (host === 'hf-mirror.com') throw error
      console.warn('主站下载或校验失败，尝试镜像。')
    }
  }
}

await mkdir(home, { recursive: true, mode: 0o700 })
const dir = await mkdtemp(join(home, '.install-'))
try {
  const installed = await readFile(join(home, 'build-id'), 'utf8').catch(() => '')
  const rebuild = !installed || installed !== (await buildId(home).catch(() => ''))
  const needModel = (await digest(join(home, 'model.bin')).catch(() => '')) !== modelHash
  if (rebuild) await build(dir)
  if (needModel) {
    await getModel(
      join(dir, 'model.bin'),
      'ggerganov/whisper.cpp',
      model,
      modelHash,
      process.env.NEKOYOMI_WHISPER_MODEL_FILE,
    )
    await chmod(join(dir, 'model.bin'), 0o600)
    await rename(join(dir, 'model.bin'), join(home, 'model.bin'))
  }
  if ((await digest(join(home, 'vad.bin')).catch(() => '')) !== vadHash) {
    await getModel(
      join(dir, 'vad.bin'),
      'ggml-org/whisper-vad',
      vadModel,
      vadHash,
      process.env.NEKOYOMI_VAD_MODEL_FILE,
    )
    await chmod(join(dir, 'vad.bin'), 0o600)
    await rename(join(dir, 'vad.bin'), join(home, 'vad.bin'))
  }
  if (rebuild) {
    for (const file of ['LICENSE.whisper.cpp', 'whisper-cli', 'vad-speech-segments', 'build-id'])
      await rename(join(dir, file), join(home, file))
  }
  await chmod(join(home, 'whisper-cli'), 0o700)
  await chmod(join(home, 'vad-speech-segments'), 0o700)
  console.log('本机 Whisper 已就绪（large-v3-turbo Q5 + Silero VAD）。安装目录为 ' + home)
} finally {
  await rm(dir, { recursive: true, force: true })
}
