import { createCanvas } from '@napi-rs/canvas'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const { sceneRenderer, W, H } = await import('./visual.mjs')
const T = JSON.parse(fs.readFileSync('work/timeline.json', 'utf8'))
const preview = process.argv.includes('--preview'),
  full = process.argv.includes('--full')
const all = process.argv.includes('--all')
const ids = process.argv.filter((s) => /^\d+$/.test(s)).map(Number)
const canvas = createCanvas(W, H),
  g = canvas.getContext('2d')
const mini = createCanvas(960, 540),
  m = mini.getContext('2d')
const previous = createCanvas(W, H),
  p = previous.getContext('2d')
let f,
  frames = 0,
  time = Date.now()
if (!preview) {
  const encode =
    process.platform === 'darwin' && !process.env.USE_X264
      ? '-c:v h264_videotoolbox -q:v 63 -g 72 -profile:v high'
      : '-c:v libx264 -crf 16 -preset veryfast -g 72 -profile:v high'
  const args =
    '-v warning -y -f rawvideo -pixel_format rgba -video_size 1920x1080 -framerate ' +
    T.fps +
    ' -i pipe:0 -vf scale=out_color_matrix=bt709:out_range=tv,format=yuv420p -colorspace bt709 -color_range tv -color_primaries bt709 -color_trc bt709 ' +
    encode +
    ' -an ' +
    (ids.length ? 'work/check.mp4' : 'work/silent.mp4')
  f = spawn('ffmpeg', args.split(' '), { stdio: ['pipe', 'inherit', 'inherit'] })
} else fs.mkdirSync('work/frames', { recursive: true })
let last = null
for (let i = 0; i < T.scenes.length; i++) {
  if (ids.length && !ids.includes(i)) continue
  const draw = await sceneRenderer(T, i),
    s = T.scenes[i]
  if (preview) {
    for (const [j, at] of s.ts.entries()) {
      if (!all && j > 0) continue
      const t = at + Math.min(42, Math.floor(((s.ts[j + 1] ?? s.duration) - at) * 0.82))
      draw(g, t)
      const name = 'work/frames/' + String(i).padStart(2, '0') + '-' + j + '-' + s.shot
      m.drawImage(canvas, 0, 0, 960, 540)
      fs.writeFileSync(name + '.jpg', mini.toBuffer('image/jpeg', 95))
      if (full) fs.writeFileSync(name + '.png', canvas.toBuffer('image/png'))
    }
  } else {
    const transition = last === null ? 0 : s.new ? 10 : last === s.shot ? 0 : 6
    if (transition) p.drawImage(canvas, 0, 0)
    for (let n = 0; n < s.duration; n++) {
      draw(g, n)
      if (n < transition) {
        g.save()
        g.globalAlpha = Math.pow(1 - (n + 1) / (transition + 1), 1.5)
        g.drawImage(previous, 0, 0)
        g.restore()
      }
      const buffer = canvas.data()
      if (!f.stdin.write(buffer)) await once(f.stdin, 'drain')
      frames++
    }
    const dt = (Date.now() - time) / 1000
    console.log(
      i,
      s.shot,
      s.title.join(''),
      frames + '/' + T.frames,
      Math.round(frames / dt) + 'fps',
      Math.round(dt) + 's',
    )
    last = s.shot
  }
}
if (!preview) {
  f.stdin.end()
  const [rc] = await once(f, 'exit')
  if (rc !== 0) throw Error('ffmpeg exit ' + rc)
  if (!ids.length && frames !== T.frames) throw Error('Incomplete timeline')
}
