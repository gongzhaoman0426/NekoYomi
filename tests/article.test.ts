import { it } from 'node:test'
import assert from 'node:assert/strict'
import { articleInput, articleKey, existingParagraphs, writeArticle, type Article } from '../src/article'
import type { Lesson } from '../src/lesson'

const lesson: Lesson = {
  id: 'yt:jp_video_01',
  title: '京都の町',
  source: 'auto',
  updated: 0,
  lines: [
    { start: 1, end: 3, ja: '京都に', zh: '去京都的路上' },
    { start: 3, end: 4, ja: '行く途中です。', zh: '途经一家书店。' },
    { start: 14, end: 18, ja: 'ここは駅です。', zh: '这里是车站。' },
  ],
}
it('groups existing Chinese by scene and keeps independent native Chinese cues', () => {
  assert.deepEqual(existingParagraphs(lesson), ['去京都的路上，途经一家书店。', '这里是车站。'])
  const original = { ...lesson, chinese: [{ start: 0, end: 1, text: '原生的中文轨。' }] }
  assert.deepEqual(existingParagraphs(original), ['原生的中文轨。'])
  assert.deepEqual(
    existingParagraphs({ ...lesson, id: 'article:1' }),
    lesson.lines.map((l) => l.zh),
  )
})
it('does not mix an article based on a correction with the original or duplicate it after translating', async () => {
  const key = (value: Lesson) => articleKey(value.id, articleInput(value))
  assert.notEqual(await key(lesson), await key({ ...lesson, lines: lesson.lines.slice(1) }))
  assert.notEqual(await key(lesson), await key({ ...lesson, id: 'ep1' }))
  assert.equal(
    await key(lesson),
    await key({ ...lesson, lines: lesson.lines.map((l) => ({ ...l, zh: '新的译文' })) }),
  )
})
it('resumes a long article at the last completed batch, carrying the preceding paragraph for context', async () => {
  const input = Array.from({ length: 82 }, (_, i) => '第' + i + '話。')
  let saved: Article = { id: 'article', done: 0, paragraphs: [] }
  const job = new AbortController()
  await assert.rejects(
    writeArticle(
      async () => JSON.stringify({ paragraphs: ['第一部分。'.repeat(24)] }),
      input,
      saved,
      job.signal,
      async (article) => {
        saved = article
        job.abort()
      },
    ),
    /abort/i,
  )
  assert.equal(saved.done, 80)
  const result = await writeArticle(
    async (p) => {
      assert.ok(p.includes('第一部分。') && p.includes('第80話。') && !p.includes('第79話。'))
      assert.ok(p.includes('书面文章') && p.includes('间接引语'))
      return JSON.stringify({ paragraphs: ['后来，他们回到了京都。', '事情终于告一段落。'] })
    },
    input,
    saved,
    new AbortController().signal,
    async () => {},
  )
  assert.equal(result.done, input.length)
  assert.equal(result.paragraphs.length, 3)
  await writeArticle(
    async () => {
      throw Error('should use cache')
    },
    input,
    result,
    new AbortController().signal,
    async () => {},
  )
})
it('rejects empty, timestamped or malformed articles before saving', async () => {
  for (const raw of ['{}', '{"paragraphs":["00:08 你好"]}', '{"paragraphs":[false]}', '{"paragraphs":[]}']) {
    await assert.rejects(
      writeArticle(
        async () => raw,
        ['こんにちは'],
        { id: 'test', done: 0, paragraphs: [] },
        new AbortController().signal,
        async () => assert.fail(),
      ),
      /不完整/,
    )
  }
})
