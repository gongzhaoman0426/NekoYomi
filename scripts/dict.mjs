import { copyFile, cp, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const kuromoji = dirname(require.resolve('kuromoji/package.json'))
const output = fileURLToPath(new URL('../public/dict/', import.meta.url))
await mkdir(output, { recursive: true })
await cp(join(kuromoji, 'dict'), output, { recursive: true })

// Bundle the IPADIC notice and licenses alongside the dictionaries.
await copyFile(join(kuromoji, 'NOTICE.md'), join(output, 'NOTICE.md'))
await copyFile(join(kuromoji, 'LICENSE-2.0.txt'), join(output, 'kuromoji-license.txt'))
await copyFile(require.resolve('wanakana/LICENSE'), join(output, 'wanakana-license.txt'))
await copyFile(
  require.resolve('doublearray/LICENSE.txt', { paths: [kuromoji] }),
  join(output, 'doublearray-license.txt'),
)
