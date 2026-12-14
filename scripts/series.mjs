import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { get } from 'node:https'
import { buffer } from 'node:stream/consumers'

// Derived from bangumi-data (CC BY 4.0). See docs/series-source.md.
const source = 'https://unpkg.com/bangumi-data@0.3.240/dist/data.json'
const sha256 = '9ef8475160005bff56011d514a86b7eee3729976857560a69cb9a030197ba242'
const request = get(source, { agent: false, signal: AbortSignal.timeout(60_000) })
const [response] = await once(request, 'response')
if (response.statusCode !== 200) throw Error('bangumi-data HTTP ' + response.statusCode)
const bytes = await buffer(response)
if (createHash('sha256').update(bytes).digest('hex') !== sha256)
  throw Error('bangumi-data SHA-256 校验失败，保留已有索引。')

const { items } = JSON.parse(bytes.toString('utf8'))
const decimal = /^[1-9]\d*$/
const byMedia = new Map()
// Check all associations before filtering by language or AniList coverage.
for (const item of items) {
  for (const { site, id } of item.sites ?? []) {
    if (site !== 'bilibili' || !decimal.test(id)) continue
    byMedia.set(id, byMedia.has(id) ? null : item)
  }
}

const series = {}
for (const [mediaId, item] of byMedia) {
  if (item?.lang !== 'ja' || !item.title?.trim()) continue
  const ids = item.sites.filter(({ site }) => site === 'aniList')
  if (ids.length !== 1 || !decimal.test(ids[0].id)) continue
  const anilist = Number(ids[0].id)
  if (Number.isSafeInteger(anilist)) series[mediaId] = { title: item.title.trim(), anilist }
}

const output = new URL('../public/series.json', import.meta.url)
await writeFile(output, JSON.stringify(series) + '\n')
console.log('已生成 public/series.json，共 ' + Object.keys(series).length + ' 条番剧记录。')
