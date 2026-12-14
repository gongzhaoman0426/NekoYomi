import { defineConfig } from 'wxt'

const videoPages = [
  'https://*.bilibili.com/*',
  'https://www.youtube.com/*',
  'https://youtube.com/*',
  'https://m.youtube.com/*',
  'https://youtu.be/*',
]

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'NekoYomi · 看番学日语',
    description: '在 B 站和 YouTube 阅读日语字幕，向 ChatGPT 提问、查词和制作语法卡，用独立牌组复习。',
    host_permissions: [...videoPages, 'https://api.github.com/*'],
    permissions: ['nativeMessaging', 'sidePanel', 'scripting', 'storage', 'activeTab'],
    web_accessible_resources: [{ resources: ['study.html'], matches: videoPages }],
    action: { default_title: '打开 NekoYomi 学习侧栏' },
    side_panel: { default_path: 'sidepanel.html' },
  },
})
