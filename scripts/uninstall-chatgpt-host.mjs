import { readFile, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const support = join(homedir(), 'Library', 'Application Support')
const file = join(support, 'Google', 'Chrome', 'NativeMessagingHosts', 'com.nekoyomi.chatgpt.json')
const bin = join(support, 'NekoYomi', 'bin')
const launcher = join(bin, 'chatgpt-host')
const installed = await readFile(file, 'utf8').catch((error) => {
  if (error.code !== 'ENOENT') throw error
})
if (installed) {
  const target = JSON.parse(installed)
  if (target.name !== 'com.nekoyomi.chatgpt' || target.path !== launcher)
    throw new Error('连接程序位置不匹配，已取消移除。')
  for (const path of [file, launcher, join(bin, 'keychain')])
    await unlink(path).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
}
console.log('NekoYomi Chrome 本机连接已注销。浏览器学习记录和钥匙串信息已保留。')
