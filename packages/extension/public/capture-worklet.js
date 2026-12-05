// AudioWorklet that taps the captured tab audio: downmixes to mono and posts ~100 ms blocks
// to the offscreen document. Runs on the audio thread; it never touches the network or the page.
class OcCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.max(128, Math.round(sampleRate / 10))
    this.buf = new Float32Array(this.size)
    this.len = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const n = input[0].length
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let c = 0; c < input.length; c++) s += input[c][i]
      this.buf[this.len++] = s / input.length
      if (this.len === this.size) {
        this.port.postMessage(this.buf.slice())
        this.len = 0
      }
    }
    return true
  }
}

registerProcessor('oc-capture', OcCapture)
