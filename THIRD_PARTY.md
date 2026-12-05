# Third-party models and assets

OpenCaptions' own code is MIT-licensed (see [LICENSE](LICENSE)). npm dependencies are listed in
`package.json` with their own licences. This file lists machine-learning models the app downloads
at run time (never bundled) when a feature needs them.

| Feature | Model | Licence | Source | Size | When it downloads |
| --- | --- | --- | --- | --- | --- |
| AI word fix (voice clone) | Chatterbox by Resemble AI, ONNX export | MIT | [ResembleAI/chatterbox](https://huggingface.co/ResembleAI/chatterbox), [onnx-community/chatterbox-ONNX](https://huggingface.co/onnx-community/chatterbox-ONNX) | ~1.5 GB | Only after **Download voice model** in Text edit → Fix word with AI voice |

Other run-time models (Whisper, Opus-MT / NLLB, Qwen2.5, Kokoro, MMS-TTS, IndicXlit, MediaPipe
BlazeFace) and their licences are listed in [README.md](README.md#-languages-and-models) and [docs/AI.md](docs/AI.md).

Chatterbox outputs from Resemble AI's own Python package carry an optional Perth watermark; the
ONNX export run here does not apply it, so OpenCaptions labels every AI-voiced fix itself (transcript
mark and C2PA Content Credentials).
