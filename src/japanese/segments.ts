import { toHiragana } from 'wanakana'

export type Token = {
  text: string
  key?: string
  lemma?: string
  kana?: string
  pos?: string
}

const segmenter = new Intl.Segmenter('ja', { granularity: 'word' })
const letters = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Latin}]/u
const phonetic = /^[ぁ-ゖァ-ヺー]+$/u

// Keep the displayed text untouched. Only the persistent word key is normalized.
export function word(text: string, base?: string, reading?: string, pos?: string): Token {
  if (!letters.test(text)) return { text }
  const lemma = (base && base !== '*' ? base : text).normalize('NFKC')
  const sound = reading || lemma
  const kana = phonetic.test(sound) ? toHiragana(sound, { convertLongVowelMark: false }) : undefined
  return { text, key: lemma, lemma, kana, pos }
}

export function segmentLine(text: string): Token[] {
  return Array.from(segmenter.segment(text), ({ segment, isWordLike }) =>
    isWordLike ? word(segment) : { text: segment },
  )
}
