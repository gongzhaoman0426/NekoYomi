import assert from 'node:assert/strict'
import { it } from 'node:test'
import { playbackClips } from '../src/whisper/capture'

function playback(time = 0, playing = true, rate = 1) {
  return { time, playing, rate, duration: 1800 }
}

function fixture(initial = playback()) {
  const output: { start: number; end: number; samples: number; first: number }[] = []
  const clips = playbackClips(initial, ({ pcm, start, end }) => {
    const bytes = Buffer.from(pcm, 'base64')
    output.push({ start, end, samples: bytes.length / 2, first: bytes.readInt16LE() })
  })
  // One polling interval of mono PCM16 at 16 kHz.
  const step = (state: ReturnType<typeof playback>, value = 300) =>
    clips.step(
      state,
      Array.from({ length: 8 }, () => new Int16Array(500).fill(value)),
    )
  return { output, step, flush: clips.flush }
}

it('cuts at 15 seconds of audio, preserves 2× timestamps, and flushes the final partial clip once', () => {
  const { output, step, flush } = fixture(playback(15, true, 2))
  for (let i = 1; i <= 67; i++) step(playback(15 + i / 2, true, 2), -242)
  assert.deepEqual(output, [{ start: 15, end: 45, samples: 240000, first: -242 }])
  flush()
  flush()
  assert.deepEqual(output[1], { start: 45, end: 48.5, samples: 28000, first: -242 })
  assert.equal(output.length, 2)
})

it('skips paused and buffering intervals, flushes before jumps and keeps only the new playback interval', () => {
  const { output, step, flush } = fixture(playback(0, false))
  step(playback(0, false), 999)
  step(playback(0.25))
  step(playback(0.5, false))
  step(playback(0.5, false), 999)
  step(playback(0.5), 999)
  step(playback(0.75))
  step(playback(1))
  step(playback(30), 999)
  step(playback(30.25))
  step(playback(30.5))
  step(playback(10), 999)
  step(playback(10.25))
  flush()
  assert.deepEqual(output, [
    { start: 0, end: 0.5, samples: 8000, first: 300 },
    { start: 0.5, end: 1, samples: 8000, first: 300 },
    { start: 30, end: 30.5, samples: 8000, first: 300 },
  ])
})

it('separates playback speeds so a single linear timeline conversion remains valid', () => {
  const { output, step, flush } = fixture()
  step(playback(0.25))
  step(playback(0.5, true, 1.5))
  step(playback(0.875, true, 1.5))
  step(playback(1.25, true, 1.5))
  flush()
  assert.deepEqual(output, [
    { start: 0, end: 0.5, samples: 8000, first: 300 },
    { start: 0.5, end: 1.25, samples: 8000, first: 300 },
  ])
})
