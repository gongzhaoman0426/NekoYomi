import { toKatakana, toRomaji as romanize } from 'wanakana'
import { segmentLine, type Token } from './japanese/segments'

export type { Token }

// WanaKana treats several loanword syllables as two full vowels ("ティ" → "tei").
const customRomajiMapping = {
  てぃ: 'ti',
  でぃ: 'di',
  とぅ: 'tu',
  どぅ: 'du',
  てゅ: 'tyu',
  でゅ: 'dyu',
  ふぁ: 'fa',
  ふぃ: 'fi',
  ふぇ: 'fe',
  ふぉ: 'fo',
  ゔぁ: 'va',
  ゔぃ: 'vi',
  ゔぇ: 've',
  ゔぉ: 'vo',
  いぇ: 'ye',
  うぃ: 'wi',
  うぇ: 'we',
  うぉ: 'wo',
  ゎ: 'wa',
  すぃ: 'si',
  ずぃ: 'zi',
  つぁ: 'tsa',
  つぃ: 'tsi',
  つぇ: 'tse',
  つぉ: 'tso',
  '・': ' ',
}

export function toRomaji(kana: string): string {
  // WanaKana expands long-vowel marks for katakana.
  const text = toKatakana(kana.normalize('NFKC'), { passRomaji: true })
    .replaceAll('ヵ', 'カ')
    .replaceAll('ヶ', 'ケ')
  if (text === 'ッ') return 'xtsu'
  return romanize(text, { customRomajiMapping })
}

let worker: Worker | undefined
let release: ReturnType<typeof setTimeout> | undefined
let pending = 0

// Reuse the worker between translation batches, then free the large dictionary.
async function analyze(lines: string[], surface = false): Promise<Token[][] | null> {
  const engine = (worker ??= new Worker('/tokenizer.js'))
  clearTimeout(release)
  pending++
  let result: Token[][] | null = null
  try {
    result = await new Promise<Token[][] | null>((resolve) => {
      const { port1, port2 } = new MessageChannel()
      const finish = (tokens: Token[][] | null) => {
        clearTimeout(timer)
        engine.removeEventListener('error', onError)
        port1.close()
        resolve(tokens)
      }
      const onError = () => finish(null)
      const timer = setTimeout(onError, 30_000)
      engine.addEventListener('error', onError)
      port1.onmessage = (event) => finish(event.data)
      port1.onmessageerror = onError
      engine.postMessage({ lines, surface }, [port2])
    })
    return result
  } finally {
    if (--pending === 0) {
      const dispose = () => {
        engine.terminate()
        worker = undefined
      }
      if (result) release = setTimeout(dispose, 30_000)
      else dispose()
    }
  }
}

export async function tokenizeLines(lines: string[]): Promise<Token[][]> {
  if (!lines.length) return []
  if (typeof Worker !== 'undefined') {
    const result = await analyze(lines).catch(() => null)
    if (result) return result
  }
  return lines.map(segmentLine)
}

// ASCII digits have no IPADIC reading. 番 uses regular number readings,
// unlike counters such as 日 and 人, so don't generalize to those here.
function rankKana(n: number) {
  const digits = ['', 'いち', 'に', 'さん', 'よん', 'ご', 'ろく', 'なな', 'はち', 'きゅう']
  const tens = Math.floor(n / 10)
  return (tens > 1 ? digits[tens] : '') + (tens ? 'じゅう' : '') + digits[n % 10]
}

// Join inflections before romanizing so the small tsu in 待っ + て becomes "matte".
function spokenKana(tokens: Token[]) {
  let kana = ''
  for (const [i, part] of tokens.entries()) {
    const previous = tokens[i - 1]
    if (!part.key) {
      if (/^[1-9]\d?$/.test(part.text) && tokens[i + 1]?.text.startsWith('番'))
        kana += (previous?.pos === '接頭詞' ? '' : ' ') + rankKana(Number(part.text))
      else kana += part.text
      continue
    }
    if (!part.kana) return ''
    // IPADIC otherwise reads the grammar suffix 形 as katachi or gata.
    if (
      part.text === '形' &&
      /^(て|た|ば|ない|ます|辞書|過去|可能|命令|意向|受身|使役|普通)$/.test(previous?.text ?? '')
    ) {
      kana += 'けい'
      continue
    }
    const attached =
      kana.endsWith('っ') ||
      part.pos === '接尾' ||
      previous?.pos === '接頭詞' ||
      (part.text === 'か' && /^(誰|何|どこ|いつ|だれ|なに)$/.test(previous?.text ?? '')) ||
      (part.text === 'ん' && previous?.text === 'な') ||
      (part.pos === '助動詞' && part.lemma !== 'だ' && part.lemma !== 'です') ||
      (/^(て|で|ば|じゃ|ちゃ|っ)$/.test(part.text) && /^(動詞|形容詞|助動詞)$/.test(previous?.pos ?? ''))
    kana += (attached ? '' : ' ') + part.kana
  }
  return kana
}

/** Local fallback for unannotated chat phrases. Never present a partial reading. */
export async function romanizeLines(lines: string[]): Promise<string[]> {
  if (!lines.length) return []
  const clean = lines.map((line) => line.normalize('NFKC').replace(/[〜~]/g, ' ').trim())
  const rows = typeof Worker === 'undefined' ? null : await analyze(clean, true).catch(() => null)
  return clean.map((line, i) => {
    const row = rows?.[i]
    const kana = row?.some((part) => part.pos)
      ? spokenKana(row)
      : line
          .replace(/^(こんにち|こんばん)?は$/, '$1わ')
          .replace(/^へ$/, 'え')
          .replaceAll('を', 'お')
          .replace(/([てで])いる/g, '$1 いる')
    if (!kana || !/^[ぁ-ゖァ-ヺー\p{P}\s]+$/u.test(kana)) return ''
    const result = toRomaji(kana).trim().replace(/\s+/g, ' ')
    return /[a-z]/.test(result) && /^[ -~‘’“”]+$/.test(result) ? result : ''
  })
}
