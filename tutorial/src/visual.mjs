/* All coordinates are in the 1920 × 1080 output space. Shots carry CSS-pixel
   bounding boxes. Pixel density and camera crops never change their meaning. */
import { createCanvas, loadImage, GlobalFonts, Path2D } from '@napi-rs/canvas'
import fs from 'node:fs'
export const W = 1920,
  H = 1080
const paper = '#faf8f3',
  ink = '#1e2b42',
  muted = '#53647c',
  coral = '#f3613e',
  jade = '#117975',
  white = '#ffffff'
const round = Math.round,
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  mix = (a, b, t) => a + (b - a) * t
const ease = (t) => {
  t = clamp(t)
  return t * t * (3 - 2 * t)
}
const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3)
const pad = (n) => String(n).padStart(2, '0')
const font = '"Avenir Next", "Hiragino Sans GB", "Hiragino Sans", "Noto Sans CJK SC", "Arial"'
const jp = '"Hiragino Sans", "Hiragino Sans GB", "Noto Sans CJK JP", "Arial"'
if (process.env.CJK_FONT) GlobalFonts.registerFromPath(process.env.CJK_FONT, 'Hiragino Sans GB')
const logo = await loadImage(
  Buffer.from(
    fs.readFileSync('assets/neko.svg', 'utf8').replace('viewBox=', 'width="480" height="480" viewBox='),
  ),
)
const arrow = new Path2D('M 0 0 L 2 35 L 10 27 L 18 44 L 25 40 L 17 24 L 29 23 Z')
const clips = new Map()
const rect = (g, x, y, w, h, r = 0) => {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
}
function box(g, x, y, w, h, r, color, stroke = null, width = 1) {
  rect(g, x, y, w, h, r)
  if (color) {
    g.fillStyle = color
    g.fill()
  }
  if (stroke) {
    g.strokeStyle = stroke
    g.lineWidth = width
    g.stroke()
  }
}
function circle(g, x, y, r, c) {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fillStyle = c
  g.fill()
}
function rule(g, x, y, x2, y2, c, w = 2) {
  g.beginPath()
  g.lineWidth = w
  g.strokeStyle = c
  g.moveTo(x, y)
  g.lineTo(x2, y2)
  g.stroke()
}
function size(g, text, px, max = 2000, face = font) {
  g.font = 'bold ' + px + 'px ' + face
  const n = g.measureText(text).width
  if (n > max) {
    px = (px * max) / n
    g.font = 'bold ' + px + 'px ' + face
  }
  return px
}
function text(g, str, x, y, px, col = ink, weight = 0, limit = 2000, align = 'left', face = font) {
  g.save()
  size(g, str, px, limit, face)
  g.textBaseline = 'middle'
  g.textAlign = align
  g.fillStyle = col
  g.lineJoin = 'round'
  if (weight) {
    g.lineWidth = weight
    g.strokeStyle = col
    g.strokeText(str, x, y)
  }
  g.fillText(str, x, y)
  g.restore()
}
function shadow(g, blur, y, a = 0.18) {
  g.shadowColor = 'rgba(23,44,65,' + a + ')'
  g.shadowBlur = blur
  g.shadowOffsetY = y
}
function card(g, x, y, w, h, r = 23) {
  g.save()
  shadow(g, 32, 12, 0.15)
  box(g, x - 4, y - 4, w + 8, h + 8, r + 4, white)
  g.restore()
  box(g, x - 4, y - 4, w + 8, h + 8, r + 4, null, '#d6dee4', 1.4)
}
function brand(g, x, y, k = 1) {
  g.save()
  g.translate(x, y)
  g.scale(k, k)
  g.drawImage(logo, 0, -33, 66, 66)
  text(g, 'Neko', 78, 0, 40, ink, 0, 150)
  g.font = 'bold 40px ' + font
  text(g, 'Yomi', 78 + g.measureText('Neko').width, 0, 40, coral)
  g.restore()
}
function base(clean = false) {
  const c = createCanvas(W, H),
    g = c.getContext('2d')
  const bg = g.createLinearGradient(0, 30, W, 685)
  bg.addColorStop(0, '#fffdf8')
  bg.addColorStop(0.48, '#faf7f0')
  bg.addColorStop(1, '#e8f3f2')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  // Subtle railway grid and a pair of broad coastal curves.
  for (let x = 574; x < W; x += 32) for (let y = 146; y < 947; y += 32) circle(g, x, y, 1.2, '#5f848c29')
  for (let i = 0; i < 5; i++) {
    g.beginPath()
    g.moveTo(-120, 860 + i * 17)
    g.bezierCurveTo(305, 662 + i * 17, 320, 1100 + i * 17, 752, 875 + i * 17)
    g.strokeStyle = i === 2 ? '#f2bba44e' : '#679c9b23'
    g.lineWidth = 2.5
    g.stroke()
  }
  if (!clean) {
    rule(g, 68, 107, 1852, 107, '#d3ddd8', 1.7)
    brand(g, 64, 55, 0.94)
    rule(g, 349, 40, 349, 72, '#c7d1d7', 2)
    text(g, '使用指南', 377, 56, 25, muted, 0.7)
  }
  box(g, 0, 952, W, 128, 0, ink)
  return c
}
const bg = base(),
  introBg = base(true)
const nav = ['安装连接', '视频字幕', '字幕校对', '查词跟读', '语法制卡', '复习管理']
function header(g, s, t, T) {
  g.drawImage(bg, 0, 0)
  for (let i = 0; i < nav.length; i++) {
    const x = 645 + i * 202,
      active = i + 1 === s.ch,
      done = i + 1 < s.ch
    const c = active ? coral : done ? jade : '#7b8793'
    if (i > 0) rule(g, x - 43, 56, x - 28, 56, done || active ? '#87b6af' : '#becdce', 2)
    circle(g, x, 56, 15, active ? coral : done ? jade : '#dde4e6')
    text(g, '' + (i + 1), x, 56, 17, active || done ? white : '#516174', 0, 24, 'center')
    text(g, nav[i], x + 27, 56, 25, active ? ink : done ? '#385e63' : muted, active ? 1.4 : 0.35)
  }
}
function note(g, s, t, num, total, T) {
  const left = 70
  g.save()
  g.globalAlpha = 0.2 + 0.8 * easeOut(t / 0.4)
  g.translate(0, 18 * (1 - easeOut(t / 0.55)))
  const tag = T.chapters[s.ch]
  const y = s.title.length === 1 ? 335 : 287
  box(g, left, y - 20, 8, 38, 4, coral)
  text(g, tag, left + 24, y, 30, '#c84b2d', 1.05, 330)
  if (s.ch > 0 && s.ch < 7) text(g, pad(num) + ' / ' + pad(total), left + 420, y, 22, muted, 0, 105, 'right')
  const px = 74
  for (let i = 0; i < s.title.length; i++)
    text(g, s.title[i], left - 2, y + 105 + i * 94, px, i === 1 ? jade : ink, 1.65, 441)
  const tipY = y + (s.title.length === 1 ? 196 : 286)
  rule(g, left, tipY - 28, left + 410, tipY - 28, '#cbd5d4', 2)
  let lines = s.tip.slice()
  if (lines.length === 1 && lines[0].length > 14 && !/[a-z]{4}/i.test(lines[0])) {
    const str = lines[0],
      q = str.indexOf('，') > 2 ? str.indexOf('，') + 1 : Math.ceil(str.length / 2)
    if (q > 0 && q <= 13) lines = [str.slice(0, q), str.slice(q)]
  }
  for (let i = 0; i < lines.length; i++) {
    const isJP = /[ぁ-ヾ]/.test(lines[i])
    text(
      g,
      lines[i],
      left,
      tipY + 18 + 48 * i,
      lines[i].length > 16 ? 27 : 30,
      isJP ? ink : muted,
      isJP ? 0 : 0.65,
      447,
      'left',
      isJP ? jp : font,
    )
  }
  g.restore()
}
function seconds(n) {
  return pad(Math.floor(n / 60)) + ':' + pad(Math.floor(n % 60))
}
function caption(g, s, frame, T, j) {
  const t = frame / T.fps
  const phrase = s.lines[j]
  const count = 5
  for (let a = 0; a < count; a++) {
    const h =
      12 + Math.round((0.5 + Math.sin((a / 4) * Math.PI) * 0.5) * (20 + 16 * Math.sin(t * 11 + a * 2)))
    box(g, 72 + a * 10, 1012 - h / 2, 5, h, 2.5, '#ff916e')
  }
  const a = (s.first + frame) / T.fps
  text(g, phrase, 953, 1012, 40, white, 0.34, 1490, 'center')
  text(g, seconds(a), 1848, 1014, 26, '#d4e4e8', 0, 124, 'right')
  const stop = (s.first + frame + 1) / T.frames
  g.fillStyle = '#425066'
  g.fillRect(0, 1070, W, 10)
  g.fillStyle = '#ff7957'
  g.fillRect(0, 1070, W * stop, 10)
  for (let [at] of T.marks.slice(1)) {
    g.fillStyle = ink
    g.fillRect(round((at / T.frames) * W) - 2, 1068, 5, 12)
  }
}
function pointer(g, x, y, t, dir = 1, action = false) {
  const pulse = ease((t - 0.34) / 0.72)
  const scale = 1 - 0.18 * Math.sin(Math.PI * ease((t - 0.31) / 0.29))
  g.save()
  g.translate(x + dir * 32 * (1 - easeOut(t / 0.5)), y + 40 * (1 - easeOut(t / 0.5)))
  if (pulse > 0 && pulse < 1) {
    g.save()
    g.globalAlpha *= 0.78 * (1 - pulse)
    circle(g, 0, 0, 10 + 32 * pulse, '#f964394d')
    g.strokeStyle = coral
    g.lineWidth = 3
    g.stroke()
    g.restore()
  }
  g.scale(dir * scale, scale)
  g.lineJoin = 'round'
  shadow(g, 6, 3, 0.25)
  g.lineWidth = 5
  g.strokeStyle = 'white'
  g.stroke(arrow)
  g.fillStyle = ink
  g.fill(arrow)
  g.restore()
}
function spotlight(g, region, b, t, options = {}) {
  const [X, Y, W, H] = region
  let [x, y, w, h] = b
  const p = options.mini ? 4 : Math.min(13, Math.max(7, Math.min(w, h) * 0.15))
  let right = Math.min(X + W - 3, x + w + p),
    bottom = Math.min(Y + H - 3, y + h + p)
  x = Math.max(X + 3, x - p)
  y = Math.max(Y + 3, y - p)
  w = right - x
  h = bottom - y
  if (w < 4 || h < 4) return
  const r = Math.min(17, h * 0.27, w * 0.27)
  const a = options.alpha ?? 1
  g.save()
  g.globalAlpha *= a
  g.beginPath()
  g.rect(X - 2, Y - 2, W + 4, H + 4)
  g.roundRect(x, y, w, h, r)
  g.fillStyle = options.mini ? '#16264037' : options.light ? '#14223831' : '#10223c57'
  g.fill('evenodd')
  const line = options.mini ? 2.7 : 4.5
  box(g, x, y, w, h, r, null, '#ffffff', line + 3.7)
  box(g, x, y, w, h, r, null, '#ff633e', line)
  const pulse = clamp((t - 0.3) / 1.2)
  if (!options.mini && pulse < 1 && pulse > 0) {
    const q = 18 * easeOut(pulse)
    g.save()
    g.globalAlpha *= 0.72 * (1 - pulse)
    box(g, x - q, y - q, w + 2 * q, h + 2 * q, r + q, null, '#ff7657', 3)
    g.restore()
  }
  if (!options.mini && !options.still) {
    const nearRight = x + w > X + W - 50,
      nearBottom = y + h > Y + H - 50
    const cx = x + w - Math.min(w * 0.09, 26),
      cy = y + h - 6
    if (nearBottom) {
      g.save()
      g.translate(cx, y + 6)
      g.scale(nearRight ? -1 : 1, -1)
      pointer(g, 0, 0, t)
      g.restore()
    } else pointer(g, cx, cy, t, nearRight ? -1 : 1)
  }
  g.restore()
}
function blend(a, b, t) {
  return a.map((x, i) => mix(x, b[i], t))
}
function mutate(box, cs) {
  const [x, y, w, h] = box,
    [left, top, k] = cs
  return [left + k * x, top + k * y, k * w, k * h]
}
function slideBox(g, A, src, img, W, H, cam, b, t, opt = {}) {
  const [x, y, w, h] = A
  g.save()
  rect(g, x, y, w, h, 18)
  g.clip()
  const [left, top, k] = cam
  g.fillStyle = '#f6f8fc'
  g.fillRect(...A)
  // Only sample the visible part of the 2x screenshot.
  g.imageSmoothingEnabled = true
  g.imageSmoothingQuality = 'low'
  g.drawImage(
    img,
    (((x - left) / k) * img.width) / W,
    (((y - top) / k) * img.height) / H,
    ((w / k) * img.width) / W,
    ((h / k) * img.height) / H,
    x,
    y,
    w,
    h,
  )
  if (b) spotlight(g, A, mutate(b, cam), t, opt)
  g.restore()
}
function camera(A, info, b, amount = 1, extra = 1) {
  const [x, y, w, h] = A,
    W = info.width,
    H = info.height
  const [u, v, bw, bh] = b
  const start = Math.max(w / W, h / H)
  let k = clamp(
    Math.min((w - 88) / (bw + 14), (h - 98) / (bh + 14), (bw < 180 ? 2.38 : 2.04) * extra),
    start,
    2.46,
  )
  k = mix(start, k, amount)
  let L = clamp(w / 2 - (u + bw / 2) * k, w - W * k, 0),
    T = clamp(h * 0.48 - (v + bh / 2) * k, h - H * k, 0)
  return [x + L, y + T, k]
}
function fullCam(A, info) {
  const [x, y, w, h] = A,
    k = Math.max(w / info.width, h / info.height)
  return [x + (w - k * info.width) / 2, y + (h - k * info.height) / 2, k]
}
function wide(g, s, src, t, step, sec, old, prevCam) {
  const { width, height } = src
  const guide = s.shot === 'load' || s.shot === 'setup'
  const A = guide ? [610.66, 144, 1194.67, 768] : [565, 144, 1286, 768]
  const n = Math.min(step, s.focus.length - 1),
    now = src.boxes[s.focus[n]]
  const last = n > 0 ? src.boxes[s.focus[n - 1]] : old || now
  const startWide = ['s01', 'm02', 'm06', 's09', 'c14', 'm13', 's04'].includes(s.shot)
  const lead = n || prevCam ? 0 : startWide ? 0.53 : 0.1
  const anim = ease((sec + 0.06 - lead) / (n ? 0.63 : 0.79))
  const b = blend(last, now, anim)
  const pre = n > 0 ? camera(A, src, last) : prevCam || fullCam(A, src)
  const cam = blend(pre, camera(A, src, now), anim)
  if (guide) cam.splice(0, 3, ...fullCam(A, src))
  card(g, ...A, 18)
  const strength = !n && !prevCam ? ease((t - 0.08) / 0.51) : 1
  slideBox(g, A, src, src.image, width, height, cam, b, sec - lead, {
    alpha: strength,
    light: s.shot === 'setup' || s.shot === 'load',
  })
}
function portrait(g, s, src, t, step, sec, old) {
  const { width, height } = src,
    miniH = 765,
    miniW = (miniH * width) / height
  const A = [568, 146, miniW, miniH],
    k = miniH / height
  const n = Math.min(step, s.focus.length - 1),
    now = src.boxes[s.focus[n]],
    last = n ? src.boxes[s.focus[n - 1]] : old || now
  const anim = ease((sec + 0.04) / 0.62),
    b = blend(last, now, anim)
  const mCam = [A[0], A[1], k]
  const mBox = mutate(b, mCam)
  const a = old ? 1 : easeOut(t / 0.46)
  const zoomX = 1092,
    zoomW = 756,
    zoomH = 538,
    zoomY = 278
  const B = [zoomX, zoomY, zoomW, zoomH]
  const K = zoomW / width
  function crop(bb) {
    const cy = bb[1] + bb[3] / 2
    return [B[0], B[1] + clamp(zoomH / 2 - cy * K, zoomH - height * K, 0), K]
  }
  const cam = blend(crop(last), crop(now), anim)
  const my = clamp(mBox[1] + mBox[3] / 2, A[1] + 20, A[1] + miniH - 20)
  const z = mutate(b, cam)
  const zy = clamp(z[1] + z[3] / 2, B[1] + 22, B[1] + zoomH - 22)
  const mx = A[0] + A[2] + 5
  g.save()
  g.beginPath()
  g.moveTo(mx, my)
  g.bezierCurveTo(mx + 55, my, zoomX - 60, zy, zoomX - 4, zy)
  g.strokeStyle = '#eb8569'
  g.lineWidth = 3
  g.setLineDash([7, 6])
  g.stroke()
  g.restore()
  card(g, ...A, 18)
  slideBox(g, A, src, src.image, width, height, mCam, b, sec, { mini: true, alpha: a })
  circle(g, mx, my, 7, coral)
  circle(g, mx, my, 3, white)
  g.save()
  g.globalAlpha = a
  g.beginPath()
  g.arc(zoomX + 14, zoomY - 51, 11, 0, Math.PI * 2)
  g.lineWidth = 3
  g.strokeStyle = jade
  g.stroke()
  rule(g, zoomX + 22, zoomY - 43, zoomX + 32, zoomY - 33, jade, 3.6)
  rule(g, zoomX + 8, zoomY - 51, zoomX + 20, zoomY - 51, jade, 2)
  rule(g, zoomX + 14, zoomY - 57, zoomX + 14, zoomY - 45, jade, 2)
  text(g, '侧栏放大', zoomX + 52, zoomY - 49, 26, jade, 1.2)
  rule(g, zoomX + 183, zoomY - 50, zoomX + zoomW, zoomY - 50, '#bdcecc', 1.6)
  card(g, ...B, 18)
  slideBox(g, B, src, src.image, width, height, cam, b, sec, { light: true })
  g.restore()
}
function hero(g, src, t, T, closing) {
  const f = easeOut(t / 0.9)
  g.drawImage(introBg, 0, 0)
  g.save()
  g.globalAlpha = 0.26 + 0.74 * f
  g.translate(-38 * (1 - f), 0)
  brand(g, 91, 160, 1.48)
  text(g, closing ? '课后练习' : '日语学习扩展  /  完整使用指南', 97, 276, 31, jade, 1)
  text(g, closing ? '今天就' : '看视频，', 85, 405, 110, ink, 1.8)
  text(g, closing ? '练一句' : '学日语', 85, 549, 123, coral, 2.2)
  if (closing) {
    text(g, '听一遍，查一个词。', 97, 712, 39, ink, 1.6)
    text(g, '再把整句话说出来。', 97, 773, 39, ink, 1.6)
  } else {
    rule(g, 98, 673, 524, 673, '#c9d8d6', 2.4)
    text(g, 'YouTube  ·  哔哩哔哩  ·  文章', 98, 737, 32, ink, 1.0, 490)
    text(g, '跟读   /   查词   /   问语法   /   复习', 98, 800, 26, muted, 0.3)
  }
  g.restore()
  const A = [688 + 44 * (1 - f), 148, 1160, 685]
  g.save()
  g.globalAlpha = 0.36 + 0.64 * f
  const rise = 18 * (1 - easeOut((t - 0.6) / 0.8))
  card(g, ...A, 24)
  const cam = fullCam(A, src)
  cam[1] = A[1]
  slideBox(g, A, src, src.image, src.width, src.height, cam, null, t)
  const line = mutate(src.boxes.line, cam)
  g.save()
  rect(g, ...A, 18)
  g.clip()
  spotlight(g, A, line, t - 1, { alpha: ease((t - 0.72) / 0.56), light: true, still: true })
  g.restore()
  const z = easeOut((t - 0.67) / 0.72)
  g.globalAlpha *= z
  const x = 844,
    y = 718 + rise
  card(g, x, y, 870, 162, 23)
  box(g, x, y, 870, 162, 23, white)
  const tokens = ['海辺', 'の', '駅', 'で、', '君', 'に', '出会っ', 'た。']
  let cursor = x + 50
  const selected = 2
  for (let n = 0; n < tokens.length; n++) {
    const tok = tokens[n]
    size(g, tok, 45, 500, jp)
    const w = g.measureText(tok).width + 12
    box(g, cursor, y + 23, w, 64, 10, n === selected && t > 2.4 ? '#ffea9d' : '#e7f1ff')
    text(g, tok, cursor + 6, y + 54, 45, n === selected && t > 2.4 ? '#60451a' : '#2655a4', 0, w, 'left', jp)
    cursor += w + 5
  }
  text(g, 'Umibe no eki de, kimi ni deatta.', x + 55, y + 121, 27, muted)
  if (t > 2.4) {
    g.save()
    g.globalAlpha = easeOut((t - 2.4) / 0.44)
    box(g, x + 645, y + 101, 185, 42, 14, '#fff2cd')
    text(g, '駅  ·  车站', x + 738, y + 122, 25, '#765019', 0.35, 150, 'center')
    g.restore()
  }
  const prog = ease((t - 1.6) / 1.0)
  pointer(g, mix(x + 540, x + 263, prog), mix(y + 75, y + 73, prog), t - 1.92)
  g.restore()
}
async function fetchShot(name) {
  if (clips.has(name)) return clips.get(name)
  const meta = JSON.parse(fs.readFileSync('work/shots/' + name + '.json', 'utf8'))
  meta.image = await loadImage('work/shots/' + name + '.png')
  if (meta.image.width !== meta.width * 2 || meta.image.height !== meta.height * 2)
    throw Error('Unexpected density ' + name)
  if (name === 'm02') meta.boxes.line = [645.2, 222.19, 457, 54.5]
  clips.set(name, meta)
  if (clips.size > 4) clips.delete(clips.keys().next().value)
  return meta
}
export async function sceneRenderer(T, i) {
  const s = T.scenes[i],
    prev = T.scenes[i - 1]
  const opening = s.shot === 'intro' || s.shot === 'outro',
    src = await fetchShot(opening ? 's01' : s.shot)
  if (!opening) for (const k of s.focus) if (!src.boxes[k]) throw Error(s.shot + ' lacks ' + k)
  const continued = !opening && prev && prev.ch === s.ch && prev.shot !== 'intro'
  const from = continued ? await fetchShot(prev.shot) : null
  const sameSurface = from?.width === src.width && from?.height === src.height && prev.shot[0] === s.shot[0]
  const keep =
    sameSurface && (prev.shot === s.shot || !['m02', 'm06', 'm13', 's01', 's09', 'c14'].includes(s.shot))
  const old = keep ? from.boxes[prev.focus.at(-1)] : null
  const prevCam = old ? camera([565, 144, 1286, 768], src, old) : null
  const num = T.scenes.slice(0, i + 1).filter((z) => z.ch === s.ch).length
  const total = T.scenes.filter((z) => z.ch === s.ch).length
  let lastFrame = -10
  return (g, frame) => {
    const t = frame / T.fps
    const j = s.ts.findLastIndex((k) => k <= frame)
    const n = Math.min(j, s.focus.length - 1)
    const sec = (frame - s.ts[n]) / T.fps
    const settled = sec > 2.13 && frame === lastFrame + 1 && !opening
    lastFrame = frame
    if (settled) box(g, 0, 952, W, 128, 0, ink)
    else if (opening) hero(g, src, t, T, s.shot === 'outro')
    else {
      header(g, s, t, T)
      note(g, s, t, num, total, T)
      if (src.width < src.height) portrait(g, s, src, t, j, sec, old)
      else wide(g, s, src, t, j, sec, old, prevCam)
    }
    caption(g, s, frame, T, j)
    if (i === T.scenes.length - 1 && frame > s.duration - 13) {
      g.save()
      g.globalAlpha = ease((frame - s.duration + 13) / 13)
      g.fillStyle = ink
      g.fillRect(0, 0, W, H)
      g.restore()
    }
  }
}
