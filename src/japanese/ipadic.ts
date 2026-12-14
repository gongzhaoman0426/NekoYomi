import Tokenizer from 'kuromoji/src/Tokenizer.js'
import DynamicDictionaries from 'kuromoji/src/dict/DynamicDictionaries.js'
import { segmentLine, word, type Token } from './segments'

// kuromoji's standard dictionary loader depends on Node's path module.
// Read the packaged IPADIC files directly, without Node shims or remote URLs.
async function readFile(name: string): Promise<ArrayBuffer> {
  const response = await fetch(`/dict/${name}.dat.gz`)
  if (!response.ok || !response.body) throw new Error(`无法读取分词词典 ${name}`)
  if (response.headers.get('Content-Encoding') === 'gzip') return response.arrayBuffer()
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream).arrayBuffer()
}

export async function loadTokenizer(): Promise<Tokenizer> {
  const [base, check, tid, pos, map, costs, unk, uPos, uMap, chars, compat, invoke] = await Promise.all(
    [
      'base',
      'check',
      'tid',
      'tid_pos',
      'tid_map',
      'cc',
      'unk',
      'unk_pos',
      'unk_map',
      'unk_char',
      'unk_compat',
      'unk_invoke',
    ].map(readFile),
  )

  const dictionary = new DynamicDictionaries()
  dictionary.loadTrie(new Int32Array(base), new Int32Array(check))
  dictionary.loadTokenInfoDictionaries(new Uint8Array(tid), new Uint8Array(pos), new Uint8Array(map))
  dictionary.loadConnectionCosts(new Int16Array(costs))
  dictionary.loadUnknownDictionaries(
    new Uint8Array(unk),
    new Uint8Array(uPos),
    new Uint8Array(uMap),
    new Uint8Array(chars),
    new Uint32Array(compat),
    new Uint8Array(invoke),
  )
  return new Tokenizer(dictionary)
}

export function analyze(tokenizer: Tokenizer, line: string, surface = false): Token[] {
  // An imported subtitle can accidentally contain a whole transcript in one cue.
  // Avoid building an unbounded Viterbi lattice for such input.
  if (line.length > 1024) return segmentLine(line)
  try {
    const result = tokenizer.tokenize(line).map((entry) => {
      const { surface_form: text, basic_form: base, pos } = entry
      let reading = entry.reading
      if (pos === '助詞') reading = text === 'を' ? 'オ' : entry.pronunciation
      if (surface) {
        if (text === 'こんにちは' || text === 'こんばんは') reading = entry.pronunciation
        const suffix = 'pos_detail_1' in entry && entry.pos_detail_1 === '接尾'
        return word(text, base, reading ?? text, suffix ? '接尾' : pos)
      }
      if (base && base !== '*' && base !== text) {
        // IPADIC stores the reading of the inflected form (行っ → いっ).
        // The learner needs the dictionary form on the card (行く → いく).
        const parts = tokenizer.tokenize(base)
        reading = parts.every((part) => part.reading) ? parts.map((part) => part.reading).join('') : undefined
      }
      return word(text, base, reading, pos)
    })
    // kuromoji can mishandle supplementary Unicode code points. Never lose text.
    if (result.map((token) => token.text).join('') === line) return result
  } catch {
    // A malformed line should not break the rest of the episode.
  }
  return segmentLine(line)
}
