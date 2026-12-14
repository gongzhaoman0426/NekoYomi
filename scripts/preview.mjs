// Local preview of the bundled example only. Chrome APIs need the unpacked extension.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../.output/chrome-mv3/', import.meta.url))
const port = Number(process.env.PORT || 4178)
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.gz': 'application/octet-stream',
}
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    const file = resolve(root, '.' + (url.pathname === '/' ? '/study.html' : url.pathname))
    if (!file.startsWith(resolve(root) + sep)) throw Error()
    const content = await readFile(file)
    const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
    const start = Number(range?.[1] || 0),
      end = Math.min(Number(range?.[2] || content.length - 1), content.length - 1)
    if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${content.length}`)
    res.writeHead(range ? 206 : 200, {
      'Content-Type': mime[extname(file)] || 'application/octet-stream',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    })
    res.end(content.subarray(start, end + 1))
  } catch {
    res.writeHead(404)
    res.end()
  }
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/'))
