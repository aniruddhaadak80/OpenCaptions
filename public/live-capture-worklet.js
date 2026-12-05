// OpenCaptions live captions: audio capture worklet. Downmixes the input to mono and posts
// 2048-sample blocks (about 43 ms at 48 kHz) to the page, which resamples them to 16 kHz.
// Loaded with audioWorklet.addModule() from live/ (same origin, allowed by script-src 'self').
class OcLiveCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.block = new Float32Array(2048)
    this.n = 0
  }

  process(inputs) {
    const channels = inputs[0]
    if (channels && channels.length) {
      const frames = channels[0].length
      const k = 1 / channels.length
      for (let i = 0; i < frames; i++) {
        let s = 0
        for (let c = 0; c < channels.length; c++) s += channels[c][i]
        this.block[this.n++] = s * k
        if (this.n === this.block.length) {
          this.port.postMessage(this.block, [this.block.buffer])
          this.block = new Float32Array(2048)
          this.n = 0
        }
      }
    }
    return true
  }
}

registerProcessor('oc-live-capture', OcLiveCapture)
