// A Japanese acknowledgement may legitimately repeat. Only flag a sustained
// loop, even when punctuation changes or the decoder briefly breaks out of it.
export function repetitionRanges(cues) {
  const seen = new Map()
  const runs = []
  for (const cue of cues) {
    const text = cue.text.normalize('NFKC').replace(/[\p{P}\p{S}\s]/gu, '')
    if (text.length < 3) continue
    const recent = seen.get(text) ?? []
    while (recent.length && cue.start - recent[0].start > 36) recent.shift()
    recent.push(cue)
    seen.set(text, recent)
    const threshold = text.length >= 8 ? 3 : 5
    if (recent.length >= threshold) runs.push({ start: recent[0].start, end: cue.end })
  }
  const ranges = []
  for (const run of runs.sort((a, b) => a.start - b.start)) {
    const prev = ranges.at(-1)
    if (prev && run.start <= prev.end + 8) prev.end = Math.max(prev.end, run.end)
    else ranges.push({ ...run })
  }
  return ranges
}
