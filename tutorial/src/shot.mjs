import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const dir = fileURLToPath(new URL('../work/shots/', import.meta.url))
export async function shot(id, page, targets = {}, clip) {
  await mkdir(dir, { recursive: true })
  await Promise.all(
    page.frames().map((frame) => frame.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {})),
  )
  await page.waitForTimeout(280)
  const { x = 0, y = 0, width, height } = clip || page.viewportSize()
  const boxes = {}
  for (const [key, o] of Object.entries(targets)) {
    let box = o
    if (o?.boundingBox)
      box = await o.boundingBox({ timeout: 1400 }).catch((e) => {
        console.warn(id, key, e.message.substring(0, 120))
      })
    if (!box) {
      console.warn('missing', id, key)
      continue
    }
    const a = Math.max(0, box.x - x),
      b = Math.max(0, box.y - y),
      w = Math.min(width, box.x + box.width - x) - a,
      h = Math.min(height, box.y + box.height - y) - b
    if (!(w > 0 && h > 0)) {
      console.warn('outside', id, key)
      continue
    }
    boxes[key] = [a, b, w, h].map((v) => +v.toFixed(2))
  }
  await page.screenshot({
    path: dir + id + '.png',
    ...(clip ? { clip } : {}),
    scale: 'device',
    animations: 'disabled',
    caret: 'hide',
  })
  await writeFile(dir + id + '.json', JSON.stringify({ width, height, boxes }))
  console.log(id, width, height, Object.keys(boxes).join(' '))
}
