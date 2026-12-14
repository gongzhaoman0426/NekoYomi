import { analyze, loadTokenizer } from '../src/japanese/ipadic'

export default defineUnlistedScript(() => {
  let tokenizer: ReturnType<typeof loadTokenizer> | undefined
  self.onmessage = async (event: MessageEvent<{ lines: string[]; surface: boolean }>) => {
    const reply = event.ports[0]
    try {
      const engine = await (tokenizer ??= loadTokenizer())
      const { lines, surface } = event.data
      reply.postMessage(lines.map((line) => analyze(engine, line, surface)))
    } catch (error) {
      console.warn('日语词典加载失败，改用浏览器分词。', error)
      reply.postMessage(null)
    } finally {
      reply.close()
    }
  }
})
