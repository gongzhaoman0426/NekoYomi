// The recording context resamples to 16 kHz. With explicit mono input the
// browser downmixes both stereo channels; playback uses a separate graph.
class WhisperProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Int16Array(512)
    this.cursor = 0
  }

  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    for (let i = 0; i < samples.length; i++) {
      this.block[this.cursor++] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768)))
      if (this.cursor === this.block.length) {
        this.port.postMessage(this.block, [this.block.buffer])
        this.block = new Int16Array(512)
        this.cursor = 0
      }
    }
    return true
  }
}

registerProcessor('nekoyomi-whisper', WhisperProcessor)
