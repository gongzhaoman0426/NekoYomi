import { installCaptions } from '../src/youtube/observer'

export default defineContentScript({
  matches: ['https://www.youtube.com/*', 'https://youtube.com/*', 'https://m.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main: installCaptions,
})
