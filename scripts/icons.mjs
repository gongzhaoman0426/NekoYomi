import { chromium } from 'playwright-core'
import { readFile, writeFile } from 'node:fs/promises'
const b = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await b.newPage()
  const src = 'data:image/svg+xml;base64,' + (await readFile('public/neko.svg')).toString('base64')
  for (const size of [16, 32, 48, 128]) {
    const png = await page.evaluate(
      async ({ src, size }) => {
        const canvas = document.createElement('canvas')
        const img = new Image()
        img.src = src
        await img.decode()
        canvas.width = canvas.height = size
        canvas.getContext('2d').drawImage(img, 0, 0, size, size)
        return canvas.toDataURL('image/png').split(',')[1]
      },
      { size, src },
    )
    await writeFile('public/icon/' + size + '.png', Buffer.from(png, 'base64'))
  }
} finally {
  await b.close()
}
