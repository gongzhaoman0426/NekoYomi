import { romanizeLines } from '../japanese'

// ChatGPT supplies contextual readings. Only fill obvious gaps in finished
// prose, never a partial stream, a URL, code or the grammar payload.
// A quoted example already has its own reading line. Do not add inline
// readings inside a sentence or split a multi-part grammar heading.
const phrases =
  /```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+|^>[^\n]*\n>[ \t]*[\p{sc=Latin}\p{M}\p{P} 0-9]+\r?$|^### [^\n]*[（(]\p{sc=Latin}[^\n]*[）)]|「([^「」\n]+)」|『([^『』\n]+)』|\*\*([^*「」『』\n]+)\*\*|[〜～\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー々]+/gmu
const kana = /[\p{sc=Hiragana}\p{sc=Katakana}]/u
const annotated = /^(?:\*{1,2}|__)?[。！？!?]?\s*(?:[（(]\s*|[：:]\s*|\*{1,2})?\p{sc=Latin}/u

export async function annotateAnswer(text: string, inSource: (term: string) => boolean) {
  const gaps: { end: number; term: string; embedded?: boolean }[] = []
  for (const match of text.matchAll(phrases)) {
    const [raw, quoted, nested, bold] = match
    if (raw.startsWith('`') || /^(?:https?:|>|### )/.test(raw)) continue
    const term = (quoted ?? nested ?? bold ?? raw).trim().replace(/\*\*|__/g, '')
    const end = match.index + raw.length
    if (annotated.test(text.slice(end)) || /[（(]\s*\p{sc=Latin}/u.test(term)) continue
    // Chinese and Japanese share many characters. Do not transliterate
    // Chinese explanations or headings on the strength of kanji alone.
    const marked = quoted || nested || bold
    // In mixed prose like “是な形容词”, only the embedded kana is Japanese.
    // Never pass the surrounding Chinese words to the pronunciation dictionary.
    if (!quoted && !nested && kana.test(term) && /\p{sc=Han}/u.test(term) && !inSource(term)) {
      const before = gaps.length
      for (const part of raw.matchAll(/[\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu)) {
        const at = match.index + part.index
        const after = at + part[0].length
        if (annotated.test(text.slice(after))) continue
        if (
          /(?:[的用加是叫指接把与和或将以为对如读作变换成说写在]|这里|比如|省略|使用|去掉)$/u.test(
            text.slice(match.index, at),
          ) ||
          /^(?:形容词|助词|动词|语法|句型|表示|用于|用来|这个|这里|修饰|后面|前面|的意思)/u.test(
            text.slice(after),
          )
        ) {
          gaps.push({ end: after, term: part[0], embedded: true })
        }
      }
      if (gaps.length !== before) continue
    }
    if (!kana.test(term) && !(quoted || nested || (bold && inSource(term)))) continue
    if (!/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(term)) continue
    if (!marked && /\p{sc=Han}/u.test(term) && !inSource(term) && !kana.test(term.at(-1)!)) continue
    gaps.push({ end, term })
  }
  if (!gaps.length) return text
  const terms = [...new Set(gaps.map((g) => g.term))]
  const readings = await romanizeLines(terms)
  const byTerm = new Map(terms.map((term, i) => [term, readings[i]]))
  let answer = '',
    start = 0
  for (const { end, term, embedded } of gaps) {
    const reading = byTerm.get(term)
    if (!reading) continue
    answer += embedded ? text.slice(start, end - term.length) + '「' + term + '」' : text.slice(start, end)
    answer += '（' + reading + '）'
    start = end
  }
  return answer + text.slice(start)
}
