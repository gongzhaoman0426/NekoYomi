import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { romanizeLines, tokenizeLines } from '../src/japanese'
import { analyze, loadTokenizer } from '../src/japanese/ipadic'

test('missing chat annotations use the spoken form without changing the study lemma', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.match(url, /^\/dict\/[a-z_]+\.dat\.gz$/)
    return new Response(await readFile(new URL(`../public${url}`, import.meta.url)))
  })
  const engine = await loadTokenizer()
  const worker = globalThis.Worker
  t.mock.timers.enable({ apis: ['setTimeout'] })
  class LocalWorker extends EventTarget {
    postMessage({ lines, surface }: { lines: string[]; surface: boolean }, [port]: [MessagePort]) {
      port.postMessage(lines.map((line) => analyze(engine, line, surface)))
      port.close()
    }
    terminate() {}
  }
  Object.assign(globalThis, { Worker: LocalWorker })
  try {
    const [words] = await tokenizeLines(['待っている'])
    assert.equal(words?.[0]?.kana, 'まつ')
    const cases = {
      待っている: 'matte iru',
      '〜ている': 'te iru',
      て形: 'tekei',
      食べた: 'tabeta',
      食べられる: 'taberareru',
      '学校へ行った。': 'gakkou e itta.',
      '誰かを待っているの？': 'dareka o matte iru no?',
      'ま、大阪の中であの、1番好きなカフェに来ています。':
        'ma, oosaka no naka de ano, ichiban suki na kafe ni kite imasu.',
      '２番目': 'nibanme',
      '12番': 'juuniban',
      '31番': 'sanjuuichiban',
      '今日はコーヒーを飲む。': 'kyou wa koohii o nomu.',
      '昨日、駅へ行きました。': 'kinou, eki e ikimashita.',
      こんにちは: 'konnichiwa',
      は: 'wa',
      を: 'o',
      へ: 'e',
      '𠮷野家へ': '',
      '': '',
    }
    assert.deepEqual(await romanizeLines(Object.keys(cases)), Object.values(cases))
  } finally {
    t.mock.timers.tick(30_000)
    Object.assign(globalThis, { Worker: worker })
  }
})

test('without the dictionary only complete kana readings are emitted', async () => {
  assert.deepEqual(await romanizeLines([]), [])
  assert.deepEqual(await romanizeLines(['いっしょ', '〜ている', 'は', 'コーヒー', '猫を見る', '…']), [
    'issho',
    'te iru',
    'wa',
    'koohii',
    '',
    '',
  ])
})
