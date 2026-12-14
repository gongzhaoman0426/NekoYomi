/** Offline macOS installation diagrams, rendered as vector HTML in Chromium. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { shot } from './shot.mjs'

const mac = join(
  homedir(),
  'Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
)
const executablePath = process.env.CHROMIUM_PATH || [chromium.executablePath(), mac].find(existsSync)
assert.ok(executablePath, 'Set CHROMIUM_PATH to a Chromium executable')
const neko = readFileSync(new URL('../../public/neko.svg', import.meta.url), 'utf8')
const svg = (path) =>
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  path +
  '</svg>'
const icons = {
  folder: svg('<path d="M2 6a2 2 0 0 1 2-2h5l2.5 2.8H20a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/>'),
  grid: svg(
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  ),
  settings: svg(
    '<path d="M3 7h2m6 0h10M3 17h10m6 0h2"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  ),
  puzzle: svg(
    '<path d="M4 5h5V4a2.5 2.5 0 0 1 5 0v1h5v5h1a2.5 2.5 0 0 1 0 5h-1v5h-6a2.5 2.5 0 1 0-5 0H4v-5a2.5 2.5 0 1 0 0-5Z"/>',
  ),
  reload: svg('<path d="M20 4v6h-6m6 0a8 8 0 1 0-.3 5.5"/>'),
  more: svg('<path stroke-width="3.4" d="M12 5v.01M12 12v.01M12 19v.01"/>'),
}
const dots = '<div class="dots"><i></i><i></i><i></i></div>'
const styles = `
* { box-sizing:border-box; margin:0 }
body { background:#f5f7fa; color:#232e44; font:21px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif; -webkit-font-smoothing:antialiased }
header, .brand, .title, .tools, .bar, #deps, .term .row, .dots, .titlebar, .tabs, .tab, .browserbar, #url, #dev, .toggle, .chooser, #folder, footer, .hint, .current, .terminal-label { display:flex; align-items:center }
header { height:80px; padding:0 53px; background:white; border-bottom:1px solid #e1e6ec; justify-content:space-between; color:#68758b; font-weight:500; font-size:19px }
.brand {font-size:26px; letter-spacing:-1.1px; font-weight:800; color:#232e44}
.brand svg { width:44px;height:44px;margin-right:6px }
.brand b, .title b {color:#ef6848}
main { width:962px; margin:0 auto }
.title { height:123px; gap:18px }
.title b { font-size:31px; font-weight:750; letter-spacing:-.8px }
.title h1 { font-size:36px; letter-spacing:-.7px; font-weight:700 }
#deps { border-radius:16px; border:1px solid #dfe5ec; background:white; height:91px; padding:0 30px; justify-content:space-between; font-size:24px; font-weight:600 }
#deps .tools { color:#62718a; gap:12px; font-size:21px; font-weight:500 }
.tools svg { color:#ef6848 }
#deps i { height:24px; border-left:1px solid #dce2ec }
.term,.browser {border-radius:19px; box-shadow:0 13px 29px -14px #24335234,0 2px 6px #26385808; overflow:hidden }
.term { margin-top:26px; background:#232e44; color:white }
.titlebar {height:61px;background:#303c53; padding:0 25px; position:relative;justify-content:center; color:#cdd7ea; gap:11px; font-size:19px; font-weight:500}
.dots {position:absolute; left:25px; gap:9px}
.dots i {width:14px; height:14px; border-radius:50%;background:#ff675b}
.dots i:nth-child(2) {background:#ffbf49}
.dots i:nth-child(3) {background:#39c968}
.terminal-label {gap:12px}
.commands { padding:17px 30px 24px }
.term .row {height:76px; justify-content:space-between; padding:0 13px 0 8px}
code,.prompt {font:600 30px Menlo,monospace;letter-spacing:-1px}
code .prompt {color:#ffa287;margin-right:26px}
.row span.desc {color:#c9d4e7; font-size:21px}
#host {border-top:1px solid #ffffff24; margin-top:5px; padding-top:2px }
.browser {border:1px solid #d7e0eb;background:white}
.tabs {height:53px; background:#e2e8f0; padding:9px 0 0 117px; position:relative}
.tabs .dots {top:19px}
.tab {height:44px; padding:0 20px; gap:13px; min-width:249px; border-radius:15px 15px 0 0; background:white; font-weight:500; font-size:17px}
.tab span {margin-left:auto;color:#677384;font-size:22px}
.tab svg {height:21px;width:21px}
.browserbar {height:73px; padding:0 23px; gap:23px; color:#45526b; border-bottom:1px solid #dce2eb}
#url {height:47px; background:#eff3f9; border-radius:30px; padding:0 19px; gap:16px; font-size:24px;color:#273449; flex:1; font-weight:500}
#url svg {color:#61738d;width:22px;height:22px}
.bar {height:97px; padding:0 33px; justify-content:space-between; border-bottom:1px solid #dce2eb}
.current {font-weight:600; font-size:25px; gap:13px}
.current svg {width:29px;height:29px;color:#627189}
#dev { gap:32px; padding:4px 0; font-weight:500;font-size:21px }
.load {color:#1458b7;border-radius:26px; padding:10px 21px; border:1.4px solid #90b0de; font-weight:600}
.toggle {gap:13px}
.switch {height:27px; width:50px; border-radius:22px; background:#1a65c7; padding:4px;}
.switch:after {content:"";display:block;height:19px;width:19px;border-radius:50%;background:white;margin-left:auto}
.chooser { background:#f1f4f8; padding:24px 43px 27px }
.sheet { width:100%;background:#fff; border:1px solid #d8dfe9; border-radius:15px; box-shadow:0 7px 19px -12px #142f5a50; padding:19px 25px }
.sheet h2 {font-size:21px; font-weight:600 }
#folder {height:61px; margin:13px 0 16px; padding:0 17px; border:1px solid #e2e8f1; background:#f6f8fb;border-radius:10px;gap:14px}
#folder svg {height:32px;width:32px; color:#268bdc; fill:#94d7ff; stroke-width:1.25}
#folder code {font-size:27px;letter-spacing:-.85px}
#folder span {color:#64738a; font-weight:400}
footer {justify-content:space-between}
.hint {gap:8px;color:#64728a; font-size:18px}
kbd {font:500 18px -apple-system,BlinkMacSystemFont,sans-serif; border:1px solid #d8dfe9; border-bottom-width:2px; border-radius:6px; padding:2px 7px; color:#46546b}
.open {background:#2274db;color:white; font-weight:500; font-size:18px; padding:6px 25px; border-radius:8px}
`
const rows = [
  ['install', '安装依赖'],
  ['build', '构建扩展'],
  ['chatgpt:install', '安装本机连接程序'],
].map(
  ([action, description], i) =>
    `<div class="row"${i === 2 ? ' id="host"' : ''}><code><span class="prompt">%</span>pnpm ${action}</code><span class="desc">${description}</span></div>`,
)
const setup = `
  <div class="title"><b>01</b><h1>在 NekoYomi 项目目录打开终端</h1></div>
  <section id="deps">
    <span class="tools">${icons.grid}准备工具</span>
    <span>Node.js 24</span><i></i><span>pnpm</span><i></i><span>Xcode 命令行工具</span><i></i><span>uv</span>
  </section>
  <section class="term">
    <div class="titlebar">${dots}<span class="terminal-label">${icons.folder}NekoYomi &nbsp;·&nbsp; zsh</span></div>
    <div class="commands"><div id="cmd">${rows[0]}${rows[1]}</div>${rows[2]}</div>
  </section>`
const load = `
  <div class="title"><b>02</b><h1>在 Google Chrome 中加载扩展</h1></div>
  <section class="browser">
    <div class="tabs">${dots}<div class="tab">${icons.puzzle}扩展程序<span>×</span></div></div>
    <div class="browserbar">${icons.reload}<div id="url">${icons.settings}chrome://extensions/</div>${icons.puzzle}${icons.more}</div>
    <div class="bar">
      <div class="current">${icons.puzzle}扩展程序</div>
      <div id="dev"><div class="load">加载已解压的扩展程序</div><div class="toggle">开发者模式<span class="switch"></span></div></div>
    </div>
    <div class="chooser"><div class="sheet">
      <h2>选择扩展程序文件夹</h2>
      <div id="folder">${icons.folder}<code><span>NekoYomi/</span>.output/chrome-mv3</code></div>
      <footer><div class="hint"><kbd>⌘ ⇧ G</kbd>可输入文件夹的完整路径</div><span class="open">选择</span></footer>
    </div></div>
  </section>`
const browser = await chromium.launch({
  headless: true,
  executablePath,
  args: ['--no-proxy-server', '--disable-background-networking'],
})
try {
  const page = await browser.newPage({
    offline: true,
    locale: 'zh-CN',
    viewport: { width: 1120, height: 720 },
    deviceScaleFactor: 2,
  })
  for (const [id, body, targets] of [
    ['setup', setup, ['deps', 'cmd', 'host']],
    ['load', load, ['url', 'dev', 'folder']],
  ]) {
    await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${styles}</style>
      <header><div class="brand">${neko}Neko<b>Yomi</b></div><span>macOS &nbsp;·&nbsp; 安装示意图</span></header>
      <main>${body}</main></html>`)
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollHeight === 720 && document.documentElement.scrollWidth === 1120,
      ),
      'Unexpected layout overflow',
    )
    await shot(id, page, Object.fromEntries(targets.map((name) => [name, page.locator('#' + name)])))
  }
} finally {
  await browser.close()
}
