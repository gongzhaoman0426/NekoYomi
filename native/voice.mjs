// whisper.cpp 1.8.2's standalone vad-speech-segments reports centiseconds.
// Preserve the original audio clock instead of joining speech across silence.
export function speechRegions(output, duration) {
  const count = output.match(/Detected (\d+) speech segments:/)
  const rows = [...output.matchAll(/Speech segment \d+: start = ([\d.]+), end = ([\d.]+)/g)]
  if (!count || Number(count[1]) !== rows.length)
    throw new Error('无法读取声音检测结果，请重新运行 pnpm whisper:install。')
  const spans = []
  for (const row of rows) {
    const start = Number(row[1]) / 100
    const end = Math.min(Number(row[2]) / 100, duration)
    if (!(start >= 0 && start < end)) continue
    const prev = spans.at(-1)
    if (prev && start < prev.end + 0.22 && end - prev.start <= 25) prev.end = Math.max(prev.end, end)
    else spans.push({ start, end })
  }
  return spans
}

// Decode each group independently. Otherwise the previous line can become
// Whisper's prompt throughout a quiet scene, and then through the next scene.
export function speechWindows(spans, duration, maxLength = 25) {
  const groups = []
  for (const span of spans) {
    const prev = groups.at(-1)
    if (prev && span.start - prev.end < 3 && span.end - prev.start <= maxLength) {
      prev.end = span.end
      prev.spans.push(span)
    } else {
      groups.push({ start: span.start, end: span.end, spans: [span] })
    }
  }
  return groups.map((group, i) => ({
    ...group,
    start: Math.max(0, group.start - 0.24, ((groups[i - 1]?.end ?? -1) + group.start) / 2),
    end: Math.min(duration, group.end + 0.3, ((groups[i + 1]?.start ?? duration + 1) + group.end) / 2),
  }))
}

const stamp = (x) => Math.round(1000 * x) / 1000
export function alignSpeech(cues, window) {
  const result = []
  for (const cue of cues) {
    const start = window.start + cue.start
    const end = Math.min(window.end, window.start + cue.end)
    const speech = window.spans.filter((s) => s.end > start + 0.12 && s.start < end - 0.1)
    if (!speech.length) continue
    // Ignore a small tail of the previous utterance if the decoder set the
    // next caption's start at the previous voice's last syllable.
    if (speech.length > 1 && speech[0].end - start < 0.48 && speech[1].start - start > 0.65) speech.shift()
    const from = stamp(Math.max(start, speech[0].start - 0.1))
    const to = stamp(Math.min(end, speech.at(-1).end + 0.12))
    if (to <= from) continue
    // Only split a written sentence when it lines up with a real pause.
    // This also avoids cutting Japanese words at an arbitrary byte limit.
    const phrases = cue.text
      .split(/\s+|(?<=[。！？?!])/u)
      .map((s) => s.trim())
      .filter(Boolean)
    if (
      phrases.length === speech.length &&
      speech.length > 1 &&
      speech.every((s, i) => !i || s.start - speech[i - 1].end > 0.38)
    ) {
      speech.forEach((s, i) =>
        result.push({
          start: stamp(Math.max(from, s.start - 0.1)),
          end: stamp(Math.min(to, s.end + 0.12)),
          text: phrases[i],
        }),
      )
    } else result.push({ start: from, end: to, text: cue.text })
  }
  return result
}
