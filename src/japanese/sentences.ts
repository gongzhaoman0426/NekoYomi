import type { Token } from './segments'

// A subtitle can contain several sentences, or wrap mid-sentence. Keep the
// original tokens (including their lemmas) and break only at sentence endings.
export function sentences(text: string, tokens?: Token[]) {
  const result: { text: string; tokens: Token[] }[] = []
  const row = tokens ?? [{ text }]
  let start = 0,
    at = 0,
    index = 0
  function take(end: number) {
    const words: Token[] = []
    while (at < end && index < row.length) {
      const token = row[index]!
      const next = at + token.text.length
      if (next > end && token.key) end = next
      words.push(
        at >= start && next <= end ? token : { text: text.slice(Math.max(at, start), Math.min(next, end)) },
      )
      if (next > end) break
      index++
      at = next
    }
    result.push({ text: text.slice(start, end), tokens: words })
    start = end
  }
  for (const match of text.matchAll(/[。！？!?]+[」』）】”’"]*/gu)) {
    const end = match.index + match[0].length
    if (end <= start || (/[」』]$/u.test(match[0]) && /^(?:と|って)/u.test(text.slice(end)))) continue
    if (/[\p{L}\p{N}]/u.test(text.slice(start, end))) take(end)
  }
  if (start < text.length) take(text.length)
  return result
}
